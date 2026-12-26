/**
 * Truncador — Schnorr / Fiat-Shamir ZK peer handshake (runner/zk-peer-auth.mjs)
 * v0.3.0-dev Pass 4: peers prove possession of a private key without sending it.
 * MODP Group 14 (RFC 3526): p 2048-bit safe prime, g = 2, q = (p-1)/2 ⇒ ord(g) = q.
 * Zero runtime npm deps — node:crypto + BigInt only.
 *   POST /nodes/zk-challenge { id }                                 → { nonce, timestamp }
 *   POST /nodes/zk-verify    { id, publicKey, nonce, R, s, ts }     → { ok, token, expiresAt }
 * Challenges expire after 60s; nonces are single-use (replay set pruned on demand);
 * verified peers receive a short-lived session token (5 min) for role-lock calls.
 */

import { createHash, randomBytes } from "node:crypto";

// RFC 3526 §3 — 2048-bit MODP Group (id 14), extracted verbatim from the RFC text.
const P_HEX = [
  "ffffffffffffffffc90fdaa22168c234c4c6628b80dc1cd129024e088a67cc74",
  "020bbea63b139b22514a08798e3404ddef9519b3cd3a431b302b0a6df25f1437",
  "4fe1356d6d51c245e485b576625e7ec6f44c42e9a637ed6b0bff5cb6f406b7ed",
  "ee386bfb5a899fa5ae9f24117c4b1fe649286651ece45b3dc2007cb8a163bf05",
  "98da48361c55d39a69163fa8fd24cf5f83655d23dca3ad961c62f356208552bb",
  "9ed529077096966d670c354e4abc9804f1746c08ca18217c32905e462e36ce3b",
  "e39e772c180e86039b2783a2ec07a28fb5c55df06f4c52c9de2bcbf695581718",
  "3995497cea956ae515d2261898fa051015728e5a8aacaa68ffffffffffffffff",
].join("");
const P = BigInt("0x" + P_HEX); // 2048-bit safe prime p = 2q + 1
const G = 2n; // generator (quadratic residue ⇒ order q)
const Q = (P - 1n) / 2n;
const CHALLENGE_TTL_MS = 60_000;
const TOKEN_TTL_MS = 300_000;

/** Modular exponentiation by squaring. */
function modPow(base, exp, mod) {
  let result = 1n;
  let b = base % mod;
  while (exp > 0n) {
    if (exp & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    exp >>= 1n;
  }
  return result;
}

/** Fixed-width big-endian buffer for a BigInt (width in bytes). */
function beBuf(value, width) {
  const out = Buffer.alloc(width);
  let v = value;
  for (let i = width - 1; i >= 0 && v > 0n; i--) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

/** Generate a peer keypair: { publicKey, secretKey } as zero-padded hex strings. */
export function generatePeerKeyPair() {
  for (;;) {
    // 256-bit draw reduced into [1, q-1]; modulo bias ≈ 2^-1991 — negligible.
    const x = (BigInt("0x" + randomBytes(32).toString("hex")) % (Q - 1n)) + 1n;
    if (x > 0n && x < Q) {
      return { publicKey: modPow(G, x, P).toString(16).padStart(512, "0"), secretKey: x.toString(16).padStart(512, "0") };
    }
  }
}

/** Fiat-Shamir challenge c = SHA-256(g‖Y‖R‖nonce‖timestamp) over fixed-width BE bytes. */
function challengeHash(Y, R, nonce, timestamp) {
  const h = createHash("sha256");
  h.update(beBuf(G, 32)); // domain separator: the generator itself
  h.update(beBuf(Y, 256));
  h.update(beBuf(R, 256));
  h.update(Buffer.from(String(nonce), "utf8"));
  h.update(Buffer.from(String(timestamp), "utf8"));
  return BigInt("0x" + h.digest("hex")); // unreduced is fine: ord(g) = q ⇒ g^c well-defined
}

/** Sign a challenge with secretKey x: returns { R, s } hex (s = k + c·x mod q). */
export function signChallenge(secretKeyHex, publicKeyHex, nonce, timestamp) {
  const x = BigInt("0x" + secretKeyHex);
  const Y = BigInt("0x" + publicKeyHex);
  const k = (BigInt("0x" + randomBytes(32).toString("hex")) % (Q - 1n)) + 1n; // fresh blinding per proof
  const R = modPow(G, k, P);
  const c = challengeHash(Y, R, nonce, timestamp);
  const s = (k + c * x) % Q;
  return { R: R.toString(16).padStart(512, "0"), s: s.toString(16).padStart(512, "0") }; // s < q ⇒ ≤512 hex
}

/** Verify g^s ≡ R·Y^c (mod p) for the claimed public key Y. */
export function verifyChallengeProof(publicKeyHex, nonce, timestamp, RHex, sHex) {
  try {
    const Y = BigInt("0x" + publicKeyHex);
    const R = BigInt("0x" + RHex);
    const s = BigInt("0x" + sHex);
    if (Y <= 1n || Y >= P - 1n || R <= 0n || R >= P || s < 0n || s >= Q) return false;
    const c = challengeHash(Y, R, nonce, timestamp);
    return modPow(G, s, P) === (modPow(Y, c, P) * R) % P;
  } catch (err) { return false; } // malformed hex / overflow → reject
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
    if (!p.id || typeof p.publicKey !== "string" || !/^[0-9a-f]{1,512}$/i.test(p.publicKey)
      || typeof p.nonce !== "string" || !/^[0-9a-f]{32}$/.test(p.nonce)
      || typeof p.R !== "string" || !/^[0-9a-f]{1,512}$/i.test(p.R)
      || typeof p.s !== "string" || !/^[0-9a-f]{1,512}$/i.test(p.s)) return bad("BAD_PAYLOAD");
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
