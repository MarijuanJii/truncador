/**
 * Truncador — ZK peer handshake + thermal failover tests (tests/zk-peer-thermal.test.js)
 * v0.4.0-dev Pass 2A: Ed25519 sign/verify round-trips and rejections (tampered
 * signature half, wrong nonce/key/timestamp, malformed hex), the challenge→token factory flow
 * with a fake clock (TTL expiry, single-use nonces, id/timestamp binding, token
 * lookup), HTTP-style handle() routing, host/sidecar tier classification, the
 * >82°C thermal failover semantics of selectNodeForRole (cool preferred; hot-only
 * degraded pick tagged fallbackReason "thermal_throttle"; offline → null), the
 * injectable createGpuTempReader (never spawns a real process), and 10-locale
 * key parity for the Pass-4 i18n additions.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  generatePeerKeyPair, signChallenge, verifyChallengeProof, createZkPeerAuth,
} from "../runner/zk-peer-auth.mjs";
import {
  createNodeRegistry, normalizeNode, isThrottled, createGpuTempReader,
  DEFAULT_MAX_TEMP_C, NODE_TIERS,
} from "../runner/node-registry.mjs";

const HEX88 = /^[0-9a-f]{88}$/; // Ed25519 SPKI DER (44 bytes)
const HEX96 = /^[0-9a-f]{96}$/; // Ed25519 PKCS8 DER (48 bytes)
const HEX64 = /^[0-9a-f]{64}$/; // one 32-byte signature half

// --- Ed25519 primitives (pure) -------------------------------------------------------------------

test("generatePeerKeyPair yields DER-hex keys and signs verifiable proofs", () => {
  const kp = generatePeerKeyPair();
  assert.match(kp.publicKey, HEX88);
  assert.match(kp.secretKey, HEX96);
  const nonce = "ab".repeat(16); // 32 hex chars, like randomBytes(16)
  const ts = 1_700_000_000_000;
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, ts);
  assert.match(R, HEX64);
  assert.match(s, HEX64); // the 64-byte signature split into two 32-byte halves
  assert.equal(verifyChallengeProof(kp.publicKey, nonce, ts, R, s), true);
});

test("tampered proofs are rejected: bad s, wrong nonce, wrong timestamp, wrong key", () => {
  const kp = generatePeerKeyPair();
  const other = generatePeerKeyPair();
  const nonce = "cd".repeat(16);
  const ts = 1_700_000_000_001;
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, ts);
  const tamperedS = (BigInt("0x" + s) ^ 1n).toString(16).padStart(64, "0"); // flip one bit
  assert.equal(verifyChallengeProof(kp.publicKey, nonce, ts, R, tamperedS), false);
  assert.equal(verifyChallengeProof(kp.publicKey, "ee".repeat(16), ts, R, s), false); // wrong nonce
  assert.equal(verifyChallengeProof(kp.publicKey, nonce, ts + 1, R, s), false); // wrong timestamp
  assert.equal(verifyChallengeProof(other.publicKey, nonce, ts, R, s), false); // wrong key
  assert.equal(verifyChallengeProof(kp.publicKey, nonce, ts, "zz", s), false); // malformed hex
  assert.equal(verifyChallengeProof(kp.publicKey, nonce, ts, R, "f".repeat(64)), false); // bogus sig half
});

// --- Challenge → token factory (fake clock) ------------------------------------------------------

test("factory issues a challenge, verifies a signed payload and hands out a 48-hex token", () => {
  let clock = 1_700_000_000_000;
  const zk = createZkPeerAuth({ now: () => clock });
  const kp = generatePeerKeyPair();
  const { nonce, timestamp } = zk.issueChallenge("peer-a");
  assert.match(nonce, /^[0-9a-f]{32}$/);
  assert.equal(timestamp, clock);
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, timestamp);
  const out = zk.verify({ id: "peer-a", publicKey: kp.publicKey, nonce, timestamp, R, s });
  assert.equal(out.ok, true);
  assert.match(out.token, /^[0-9a-f]{48}$/);
  assert.equal(out.expiresAt, clock + zk.TOKEN_TTL_MS);
  assert.deepEqual(zk.verifyToken(out.token), { id: "peer-a", expiresAt: out.expiresAt });
});

test("nonces are single-use: replaying a consumed proof is NONCE_REPLAYED", () => {
  const zk = createZkPeerAuth({ now: () => 1_700_000_000_000 });
  const kp = generatePeerKeyPair();
  const { nonce, timestamp } = zk.issueChallenge("peer-a");
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, timestamp);
  const payload = { id: "peer-a", publicKey: kp.publicKey, nonce, timestamp, R, s };
  assert.equal(zk.verify(payload).ok, true);
  assert.equal(zk.verify(payload).error, "NONCE_REPLAYED"); // same nonce again
});

test("identity binding: wrong id or timestamp is rejected before the proof check", () => {
  const zk = createZkPeerAuth({ now: () => 1_700_000_000_000 });
  const kp = generatePeerKeyPair();
  const { nonce, timestamp } = zk.issueChallenge("peer-a");
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, timestamp);
  const base = { publicKey: kp.publicKey, nonce, timestamp, R, s };
  assert.equal(zk.verify({ ...base, id: "peer-b" }).error, "ID_MISMATCH");
  assert.equal(zk.verify({ ...base, id: "peer-a", timestamp: timestamp + 1 }).error, "TIMESTAMP_MISMATCH");
  assert.equal(zk.verify({ ...base, id: "peer-a", nonce: "ff".repeat(16) }).error, "UNKNOWN_CHALLENGE");
  assert.equal(zk.verify({ ...base, id: "peer-a", s: "" }).error, "BAD_PAYLOAD"); // empty s fails the shape regex
});

test("expired challenges are pruned: verify past the TTL yields UNKNOWN_CHALLENGE", () => {
  let clock = 1_700_000_000_000;
  const zk = createZkPeerAuth({ now: () => clock });
  const kp = generatePeerKeyPair();
  const { nonce, timestamp } = zk.issueChallenge("peer-a");
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, timestamp);
  clock += zk.CHALLENGE_TTL_MS + 1; // past the 60 s window → pruned on next touch
  const out = zk.verify({ id: "peer-a", publicKey: kp.publicKey, nonce, timestamp, R, s });
  assert.equal(out.ok, false);
  assert.equal(out.error, "UNKNOWN_CHALLENGE");
});

test("session tokens expire with the token TTL", () => {
  let clock = 1_700_000_000_000;
  const zk = createZkPeerAuth({ now: () => clock });
  const kp = generatePeerKeyPair();
  const { nonce, timestamp } = zk.issueChallenge("peer-a");
  const { R, s } = signChallenge(kp.secretKey, kp.publicKey, nonce, timestamp);
  const { token } = zk.verify({ id: "peer-a", publicKey: kp.publicKey, nonce, timestamp, R, s });
  clock += zk.TOKEN_TTL_MS; // expiresAt is t + TTL; prune drops t >= expiresAt
  assert.equal(zk.verifyToken(token), null);
  assert.equal(zk.verifyToken("nope"), null);
});

test("handle() routes the two ZK paths and 404s everything else", () => {
  const zk = createZkPeerAuth({ now: () => 1_700_000_000_000 });
  assert.deepEqual(zk.handle("/nodes/zk-challenge", {}), { status: 400, body: { error: "ID_REQUIRED" } });
  const ch = zk.handle("/nodes/zk-challenge", { id: "peer-a" });
  assert.equal(ch.status, 200);
  assert.match(ch.body.nonce, /^[0-9a-f]{32}$/);
  assert.deepEqual(zk.handle("/nodes/other", {}), { status: 404, body: { error: "NOT_FOUND" } });
  const bad = zk.handle("/nodes/zk-verify", { id: "peer-a" }); // missing proof fields
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error, "BAD_PAYLOAD");
});

// --- Tier classification -------------------------------------------------------------------------

test("normalizeNode classifies tiers: local/loopback → host, peers → sidecar", () => {
  assert.equal(normalizeNode({ id: "local", url: "http://127.0.0.1:8081" }).tier, "host");
  assert.equal(normalizeNode({ id: "x", url: "http://localhost:8081" }).tier, "host");
  assert.equal(normalizeNode({ id: "peer-1", url: "http://10.0.0.9:8081" }).tier, "sidecar");
  // explicit tier wins over the loopback heuristic
  assert.equal(normalizeNode({ id: "local", url: "http://127.0.0.1:8081", tier: "sidecar" }).tier, "sidecar");
  assert.throws(() => normalizeNode({ id: "x", url: "http://x", tier: "overlord" }), /bad tier/);
  assert.deepEqual(NODE_TIERS, ["host", "sidecar"]);
});

test("gpuTempC sanity range: absurd readings become null, sane ones survive", () => {
  const base = { id: "p", url: "http://p:8081" };
  assert.equal(normalizeNode({ ...base, gpuTempC: 67 }).gpuTempC, 67);
  assert.equal(normalizeNode({ ...base, gpuTempC: 999 }).gpuTempC, null); // > 150°C is a sensor fault
  assert.equal(normalizeNode({ ...base, gpuTempC: -80 }).gpuTempC, null);
  assert.equal(normalizeNode({ ...base, gpuTempC: "hot" }).gpuTempC, null);
  assert.equal(isThrottled({ gpuTempC: DEFAULT_MAX_TEMP_C }), false); // ceiling itself is cool
  assert.equal(isThrottled({ gpuTempC: DEFAULT_MAX_TEMP_C + 0.1 }), true);
  assert.equal(isThrottled({ gpuTempC: null }), false);
});

// --- Thermal failover routing ---------------------------------------------------------------------

/** Registry seeded with online workhorse nodes at the given (id → temp) map. */
function fleetWithTemps(temps, { slotsIdle = 1 } = {}) {
  const reg = createNodeRegistry({ envRaw: "" }); // no TRUNCADOR_NODES peers
  for (const [id, gpuTempC] of Object.entries(temps)) {
    reg.upsert({ id, url: `http://${id}.lan:8081`, roles: ["workhorse"], status: "online", slotsIdle, gpuTempC });
  }
  return reg;
}

test("selectNodeForRole prefers cool nodes over hotter ones with more idle slots", () => {
  const reg = fleetWithTemps({ "hot-1": 90, "cool-1": 60 });
  const pick = reg.selectNodeForRole("workhorse");
  assert.equal(pick.id, "cool-1"); // cooler wins even though hot-1 has equal idle here
  assert.equal(pick.fallbackReason, null);
  const reg2 = fleetWithTemps({ "hot-2": 95, "cool-2": 55 }, { slotsIdle: 2 });
  // both have 2 idle; cool still wins the tie
  assert.equal(reg2.selectNodeForRole("workhorse").id, "cool-2");
});

test("hot-only fleets still route: best hot node is returned tagged thermal_throttle", () => {
  const reg = fleetWithTemps({ "hot-a": 85, "hot-b": 95 });
  const pick = reg.selectNodeForRole("workhorse");
  assert.equal(pick.id, "hot-a"); // tie on slotsIdle → id order; both hot → degraded pick
  assert.equal(pick.fallbackReason, "thermal_throttle");
  assert.equal(reg.get("hot-a").fallbackReason, undefined); // stored record untouched (copy)
  const acq = reg.acquire("workhorse");
  assert.equal(acq.fallbackReason, "thermal_throttle");
  assert.equal(reg.get("hot-a").slotsIdle, 0); // acquire reserved the slot on the hot node too
});

test("offline or role-less nodes are never picked; empty fleet → null", () => {
  const reg = createNodeRegistry({ envRaw: "" });
  reg.upsert({ id: "down-1", url: "http://down-1:8081", roles: ["workhorse"], status: "offline", slotsIdle: 1, gpuTempC: 40 });
  reg.upsert({ id: "busy-1", url: "http://busy-1:8081", roles: ["workhorse"], status: "online", slotsIdle: 0, gpuTempC: 40 });
  assert.equal(reg.selectNodeForRole("workhorse"), null); // nothing eligible
  assert.equal(reg.selectNodeForRole("observer"), null); // no node offers the role
  reg.release("down-1"); // unknown-to-role release still works on stored records
  assert.equal(reg.get("down-1").status, "offline");
});

// --- GPU temp reader (injected exec — never spawns) ----------------------------------------------

test("createGpuTempReader is lazy, caches within TTL and re-reads after it", async () => {
  let calls = 0;
  const execImpl = (_cmd, _args, cb) => { calls += 1; setTimeout(() => cb(null, "67\n"), 0); };
  const read = createGpuTempReader({ execImpl });
  assert.equal(read(), null); // first call: kicks off the background probe, returns null
  assert.equal(calls, 1);
  assert.equal(read(), null); // still in flight — no second spawn
  assert.equal(calls, 1);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(read(), 67); // cached reading
  assert.equal(calls, 1); // …and the cache holds within the default TTL
  const readFast = createGpuTempReader({ execImpl, ttlMs: 0 });
  assert.equal(readFast(), null);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(readFast(), 67);
  assert.equal(calls, 3); // ttlMs 0 → every call re-spawns once settled
});

test("createGpuTempReader ignores exec errors and garbage output", async () => {
  let calls = 0;
  const read = createGpuTempReader({ execImpl: (_c, _a, cb) => { calls += 1; setTimeout(() => cb(new Error("no nvidia-smi"), null), 0); } });
  assert.equal(read(), null);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(read(), null); // error → never cached
  const read2 = createGpuTempReader({ execImpl: (_c, _a, cb) => { calls += 1; setTimeout(() => cb(null, "[N/A]"), 0); } });
  await read2();
  assert.equal(read2(), null); // non-numeric output → never cached
});

// --- Locale parity (Pass-4 keys included) ----------------------------------------------------------

test("all ten locale bundles share one key set including the Pass-4 tier/thermal keys", () => {
  const LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];
  const read = (l) => JSON.parse(readFileSync(fileURLToPath(new URL(`../extension/locales/${l}.json`, import.meta.url)), "utf8"));
  const bundles = LANGS.map(read);
  const baseKeys = Object.keys(bundles[0]).sort();
  assert.equal(baseKeys.length, 398); // 376 through v0.4.4 + 14 voice/ledger UI keys + 5 hint keys (v0.4.5 Pass 1) − lab.gridNote stub + deck/cockpit & ledger-note keys (v0.6.0-dev)
  for (const k of ["nodes.tierHost", "nodes.tierSidecar", "nodes.thermalWarn", "hint.nodesTier"]) {
    assert.ok(baseKeys.includes(k), `${k} missing from en.json`);
  }
  LANGS.forEach((lang, i) => {
    const keys = Object.keys(bundles[i]).sort();
    assert.deepEqual(keys, baseKeys, `${lang}.json key set drifted`);
    for (const k of baseKeys) {
      assert.ok(String(bundles[i][k]).trim().length > 0, `${lang}.${k} is empty`);
      const vars = (s) => (String(s).match(/\{\{\w+\}\}/g) || []).sort().join(",");
      assert.equal(vars(bundles[i][k]), vars(bundles[0][k]), `${lang}.${k} placeholder mismatch`);
    }
  });
});
