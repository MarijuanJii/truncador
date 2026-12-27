/**
 * Truncador — Ed25519 ZK peer handshake (runner/zk-peer-auth.mjs)
 * v0.4.0-dev Pass 2A: peers prove possession of a private key without sending it,
 * via native OpenSSL Ed25519 (node:crypto generateKeyPairSync / sign / verify);
 * the bespoke BigInt Schnorr math from v0.3.0 Pass 4 is gone. Zero runtime npm deps.
 *   POST /nodes/zk-challenge { id }                                 → { nonce, timestamp }
 *   POST /nodes/zk-verify    { id, publicKey, nonce, R, s, ts }     → { ok, token, expiresAt }
 * Keys are DER hex: publicKey = SPKI (44 B), secretKey = PKCS8 (48 B); a proof splits
 * the 64-byte signature into R (first 32 B) + s (last 32 B) so the wire shape holds.
 * Challenges expire after 60s; nonces are single-use (replay set pruned on demand);
 * verified peers receive a short-lived session token (5 min) for role-lock calls.
 */

import { randomBytes, generateKeyPairSync, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

const PUB_HEX_RE = /^[0-9a-f]{88}$/i; // Ed25519 SPKI DER is exactly 44 bytes
const HALF_HEX_RE = /^[0-9a-f]{64}$/i; // each signature half (R or s) is exactly 32 bytes
const CHALLENGE_TTL_MS = 60_000;
const TOKEN_TTL_MS = 300_000;

/** Domain-separated message bound to the claimed public key, nonce and challenge timestamp. */
function challengeMessage(publicKeyHex, nonce, timestamp) {
  return Buffer.from(`truncador-zk-v1.${publicKeyHex}.${nonce}.${timestamp}`, "utf8");
}

/** Generate a peer keypair: { publicKey, secretKey } as DER hex strings (SPKI / PKCS8). */
export function generatePeerKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKey: publicKey.export({ format: "der", type: "spki" }).toString("hex"),
    secretKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("hex"),
  };
}

/** Sign a challenge with the PKCS8 private key: { R, s } = the 64-byte signature split in half. */
export function signChallenge(secretKeyHex, publicKeyHex, nonce, timestamp) {
  const key = createPrivateKey({ key: Buffer.from(String(secretKeyHex), "hex"), format: "der", type: "pkcs8" });
  const sig = sign(null, challengeMessage(publicKeyHex, nonce, timestamp), key);
  return { R: sig.subarray(0, 32).toString("hex"), s: sig.subarray(32).toString("hex") };
}

/** Verify the Ed25519 signature over the domain-separated message; false on any malformed input. */
export function verifyChallengeProof(publicKeyHex, nonce, timestamp, RHex, sHex) {
  try {
    if (!PUB_HEX_RE.test(String(publicKeyHex)) || !HALF_HEX_RE.test(String(RHex)) || !HALF_HEX_RE.test(String(sHex))) return false;
    const key = createPublicKey({ key: Buffer.from(String(publicKeyHex), "hex"), format: "der", type: "spki" });
    const sig = Buffer.concat([Buffer.from(String(RHex), "hex"), Buffer.from(String(sHex), "hex")]);
    return verify(null, challengeMessage(publicKeyHex, nonce, timestamp), key, sig);
  } catch (err) { return false; } // malformed DER / hex → reject
}

/**
 * Factory: challenge store + single-use nonce set + session tokens.
 * `now` is injectable so tests can drive TTL/replay with a fake clock.
 */
export function createZkPeerAuth({ now = () => Date.now() } = {}) {
  const challenges = new Map(); // nonce → { id, timestamp }
  const usedNonces = new Map(); // nonce → consumedAt (replay guard, pruned like challenges)
  const tokens = new Map(); // token → { id, expiresAt }

  function prune(t) {
    for (const [nonce, ch] of challenges) if (t - ch.timestamp > CHALLENGE_TTL_MS) challenges.delete(nonce);
    for (const [nonce, at] of usedNonces) if (t - at > CHALLENGE_TTL_MS) usedNonces.delete(nonce);
    for (const [tok, entry] of tokens) if (t >= entry.expiresAt) tokens.delete(tok);
  }

  function issueChallenge(id) {
    const t = now();
    prune(t);
    const nonce = randomBytes(16).toString("hex");
    challenges.set(nonce, { id: String(id), timestamp: t });
    return { nonce, timestamp: t };
  }

  function verify(payload) {
    const t = now();
    prune(t);
    const p = payload || {};
    const bad = (error) => ({ ok: false, error });
    if (!p.id || typeof p.publicKey !== "string" || !PUB_HEX_RE.test(p.publicKey)
      || typeof p.nonce !== "string" || !/^[0-9a-f]{32}$/.test(p.nonce)
      || typeof p.R !== "string" || !HALF_HEX_RE.test(p.R)
      || typeof p.s !== "string" || !HALF_HEX_RE.test(p.s)) return bad("BAD_PAYLOAD");
    if (usedNonces.has(p.nonce)) return bad("NONCE_REPLAYED");
    const ch = challenges.get(p.nonce);
    if (!ch) return bad("UNKNOWN_CHALLENGE");
    if (t - ch.timestamp > CHALLENGE_TTL_MS) { challenges.delete(p.nonce); return bad("CHALLENGE_EXPIRED"); }
    if (ch.id !== String(p.id)) return bad("ID_MISMATCH");
    if (Number(p.timestamp) !== ch.timestamp) return bad("TIMESTAMP_MISMATCH");
    if (!verifyChallengeProof(p.publicKey, p.nonce, ch.timestamp, p.R, p.s)) return bad("BAD_PROOF");
    challenges.delete(p.nonce); // single use
    usedNonces.set(p.nonce, t);
    const token = randomBytes(24).toString("hex");
    tokens.set(token, { id: String(p.id), expiresAt: t + TOKEN_TTL_MS });
    return { ok: true, token, expiresAt: t + TOKEN_TTL_MS };
  }

  /** Look up a session token issued by verify(); null when missing/expired. */
  function verifyToken(token) {
    prune(now());
    const entry = typeof token === "string" ? tokens.get(token) : null;
    return entry ? { id: entry.id, expiresAt: entry.expiresAt } : null;
  }

  /** Route dispatcher for truncador-runner.mjs: pathname + parsed body → { status, body }. */
  function handle(pathname, payload) {
    if (pathname === "/nodes/zk-challenge") {
      const id = String((payload && payload.id) || "").trim();
      if (!id) return { status: 400, body: { error: "ID_REQUIRED" } };
      return { status: 200, body: issueChallenge(id) };
    }
    if (pathname === "/nodes/zk-verify") {
      const out = verify(payload);
      return { status: out.ok ? 200 : 401, body: out };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  }

  return { issueChallenge, verify, verifyToken, handle, CHALLENGE_TTL_MS, TOKEN_TTL_MS };
}
