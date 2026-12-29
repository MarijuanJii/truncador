#!/usr/bin/env node
/**
 * Truncador — friend compute invite (scripts/invite.mjs)
 * v0.4.0-dev Pass 1: one command mints a copy-pasteable join token so a
 * friend's machine can plug into the host fleet as a sidecar (verifier /
 * observer / audio roles). The token is a bearer credential — it carries the
 * host URL, node id, a fresh ZK keypair and the runner secret — so treat it
 * like a password. Joining runs the Pass-2A Ed25519 handshake
 * (runner/zk-peer-auth.mjs): challenge → sign → verify → session token, then
 * registers via POST /nodes. Zero runtime npm dependencies. Usage:
 *   host : node scripts/invite.mjs [--host=http://127.0.0.1:4815]
 *          [--roles=verifier,observer,audio] [--name=friend-box] [--ttl-minutes=60]
 *          [--stream=<room> | --stream <room>]  (v0.6.0-dev Pass 2: also prints a
 *          StreamSync room link so the friend watches the run while they join)
 *   join : node scripts/invite.mjs --join=<TOKEN> [--self-url=http://<tailscale-ip>:4815]
 *   pin  : node scripts/invite.mjs --unpin <nodeId>   (v0.5.0: drop a persisted
 *          TOFU key from known-peers.json after out-of-band fingerprint checks —
 *          operator action only; there is deliberately no HTTP unpin route)
 */

import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { findRunnerSecret } from "./doctor.mjs";
import { signRequest } from "../runner/truncador-runner.mjs";
import { generatePeerKeyPair, signChallenge } from "../runner/zk-peer-auth.mjs";
import { createTofuPinStore, resolvePinsFile } from "../runner/tofu-pins.mjs";
import { STREAMSYNC_URL } from "../runner/deck-routes.mjs";

export const INVITE_VERSION = 1;
export const DEFAULT_SIDECAR_ROLES = ["verifier", "observer", "audio"];
export const DEFAULT_TTL_MINUTES = 60;
export const DEFAULT_HOST_URL = "http://127.0.0.1:4815";

/** Stream room ids: alphanumeric/-/_ only, 1–64 chars (URL-safe by construction). */
export const STREAM_ROOM_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * v0.6.0-dev Pass 2: combined invite line — the peer join token PLUS a
 * StreamSync room link so the friend can watch the host run while joining.
 * Throws on a malformed room id (never interpolates free text into a URL).
 */
export function buildStreamInvite({ token, room }) {
  const safeRoom = String(room || "").trim();
  if (!STREAM_ROOM_RE.test(safeRoom)) throw new Error(`invalid --stream room "${safeRoom.slice(0, 40)}" (use [A-Za-z0-9_-], 1–64 chars)`);
  const link = `${STREAMSYNC_URL}#room=${encodeURIComponent(safeRoom)}`;
  return { room: safeRoom, link, combined: `${buildJoinCommand(token)}\n${link}` };
}

/** Mint an invite token: base64url(JSON payload). Throws when no runner secret exists. */
export function createInvite({ host = DEFAULT_HOST_URL, roles = DEFAULT_SIDECAR_ROLES, name = "",
  ttlMinutes = DEFAULT_TTL_MINUTES, secret = null } = {}) {
  const sec = secret || findRunnerSecret();
  if (!sec) throw new Error("no runner secret found — start the runner once (npm run runner) or pass --secret=");
  const kp = generatePeerKeyPair();
  const payload = {
    v: INVITE_VERSION,
    host: String(host).replace(/\/+$/, ""),
    id: `friend-${randomBytes(3).toString("hex")}`,
    pk: kp.publicKey, sk: kp.secretKey,
    roles: [...new Set((Array.isArray(roles) ? roles : DEFAULT_SIDECAR_ROLES).map(String))],
    name: String(name || "").trim(),
    secret: sec,
    exp: Date.now() + Math.max(1, Number(ttlMinutes) || DEFAULT_TTL_MINUTES) * 60_000,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/** Decode + validate an invite token → payload object, or null when malformed/expired. */
export function parseInvite(token) {
  let p = null;
  try { p = JSON.parse(Buffer.from(String(token || ""), "base64url").toString("utf8")); } catch (err) { return null; }
  if (!p || p.v !== INVITE_VERSION || !p.host || !p.id || !p.pk || !p.sk || !p.secret
    || !Array.isArray(p.roles) || !p.roles.length) return null;
  if (!Number.isFinite(p.exp) || Date.now() > p.exp) return null; // expired invites are refused
  return p;
}

/** The one-line command the friend pastes into their own truncador checkout. */
export function buildJoinCommand(token, selfUrl = "http://YOUR-TAILSCALE-IP:4815") {
  return `node scripts/invite.mjs --join=${token} --self-url=${selfUrl}`;
}

/** Signed POST against the runner daemon (HMAC over `${ts}.${method}.${path}.${body}`). */
async function postJson(baseUrl, secret, path, bodyObj, fetchImpl = globalThis.fetch) {
  const body = JSON.stringify(bodyObj);
  const ts = String(Date.now());
  const res = await fetchImpl(`${String(baseUrl).replace(/\/+$/, "")}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-truncador-timestamp": ts,
      "x-truncador-sig": signRequest(secret, ts, "POST", path, body) },
    body,
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (err) { /* non-JSON error page */ }
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}: ${data.error || text.slice(0, 80)}`);
  return data;
}

/**
 * Full join against a parsed invite payload: ZK challenge → Ed25519 proof →
 * session token → sidecar registration. fetchImpl is injectable for tests.
 */
export async function joinHost(payload, { selfUrl = "", fetchImpl = globalThis.fetch } = {}) {
  const { host, id, pk, sk, roles, secret, name } = payload;
  const ch = await postJson(host, secret, "/nodes/zk-challenge", { id }, fetchImpl);
  if (!ch || !ch.nonce) throw new Error("host did not issue a ZK challenge");
  const proof = signChallenge(sk, pk, ch.nonce, ch.timestamp);
  const verified = await postJson(host, secret, "/nodes/zk-verify", {
    id, publicKey: pk, nonce: ch.nonce, R: proof.R, s: proof.s, timestamp: ch.timestamp,
  }, fetchImpl);
  if (!verified.ok) throw new Error(`ZK verify failed: ${verified.error || "?"}`);
  const node = await postJson(host, secret, "/nodes", {
    action: "register", id, url: String(selfUrl || "").trim() || host, tier: "sidecar",
    roleMode: "dynamic", roles, label: String(name || "").trim() || id, status: "online",
  }, fetchImpl);
  return { ok: true, token: verified.token, expiresAt: verified.expiresAt, node };
}

/**
 * Operator action: drop one persisted TOFU pin so a rotated key can re-register.
 * Edits known-peers.json directly (env TRUNCADOR_KNOWN_PEERS_PATH or the default
 * path) — there is no HTTP unpin route by design. Returns { ok, unpinned, id, file }.
 */
export function unpinPeer(id, { pinsFile = null } = {}) {
  const nodeId = String(id || "").trim();
  if (!nodeId) throw new Error("usage: node scripts/invite.mjs --unpin <nodeId>");
  const file = resolvePinsFile({ pinsFile });
  if (!file) throw new Error("no known-peers.json path configured — set TRUNCADOR_KNOWN_PEERS_PATH or run on the host");
  const store = createTofuPinStore({ file });
  return { ok: true, unpinned: store.delete(nodeId), id: nodeId, file };
}

// --- CLI entry (guarded so `node --test` never mints or joins) ---------------------------

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const arg = (name, dflt = null) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : dflt;
  };
  const joinTok = arg("join");
  const unpinIdx = process.argv.indexOf("--unpin"); // space-separated: --unpin <nodeId>
  if (unpinIdx !== -1) { // host side: drop a persisted TOFU pin for a rotated key
    try {
      const out = unpinPeer(process.argv[unpinIdx + 1]);
      console.log(out.unpinned ? `🔓 unpinned TOFU key for "${out.id}" (${out.file})` : `ℹ️ no pin stored for "${out.id}" — nothing to remove`);
      console.log("   restart the runner to reload known-peers.json; the node can then re-register with a fresh key");
    } catch (err) { console.error(`❌ ${err.message}`); process.exit(1); }
  } else if (joinTok) { // friend side: handshake + register against the host fleet
    const payload = parseInvite(joinTok);
    if (!payload) { console.error("❌ invite token is malformed or expired — ask the host to mint a fresh one"); process.exit(1); }
    try {
      const out = await joinHost(payload, { selfUrl: arg("self-url", "") });
      console.log(`✅ joined the fleet as sidecar "${out.node.id}" (roles: ${payload.roles.join(", ")})`);
      console.log(`   session token valid until ${new Date(out.expiresAt).toISOString()}`);
      if (!arg("self-url")) {
        console.log("   ⚠️ no --self-url given — registered with the host URL; re-register once your runner is reachable");
      }
    } catch (err) { console.error(`❌ join failed: ${err.message}`); process.exit(1); }
  } else { // host side: mint a token and print the copy-pasteable join line
    const roles = String(arg("roles", DEFAULT_SIDECAR_ROLES.join(","))).split(",").map((s) => s.trim()).filter(Boolean);
    const streamIdx = process.argv.indexOf("--stream"); // space-separated: --stream <room>
    const streamRoom = streamIdx !== -1 ? process.argv[streamIdx + 1] : arg("stream", "");
    try {
      const ttl = Number(arg("ttl-minutes", DEFAULT_TTL_MINUTES)) || DEFAULT_TTL_MINUTES;
      const token = createInvite({ host: arg("host", DEFAULT_HOST_URL), roles, name: arg("name", ""), ttlMinutes: ttl });
      const exp = new Date(parseInvite(token).exp).toISOString();
      console.log(`🎟️  Truncador sidecar invite — roles: ${roles.join(", ")} · expires ${exp}`);
      if (streamRoom) { // Pass 2: combined peer invite + StreamSync room link
        const stream = buildStreamInvite({ token, room: streamRoom });
        console.log(`\n📋 Send your friend these two lines (join + watch room "${stream.room}"):\n\n${stream.combined}\n`);
      } else {
        console.log(`\n📋 Send your friend this one line to run inside their truncador checkout:\n\n${buildJoinCommand(token)}\n`);
      }
    } catch (err) { console.error(`❌ ${err.message}`); process.exit(1); }
  }
}
