/**
 * Truncador — v0.4.5-dev Pass 2 tests (tests/v045-bandit-lease-timelapse.test.js)
 *
 * Run with: node --test tests/v045-bandit-lease-timelapse.test.js
 * Covers:
 *   - bandit-router.mjs: deterministic UCB1 selection, untried-arm exploration,
 *     pass-rate + latency ranking, 500-entry telemetry ring/JSONL eviction.
 *   - lease-manager.mjs: glob/prefix overlap (src/combat/* vs src/combat/player.js),
 *     same-owner renewal, 409 LEASE_CONFLICT owner metadata, TTL expiry + drain.
 *   - timelapse-ledger.mjs: frame recording, secret redaction, ≤80-token summaries,
 *     200-entry cap, /timelapse HTTP round-trip.
 *   - Live runner over 127.0.0.1: all three route groups wired + HMAC-gated.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import { createBanditRouter, selectBestArm, BANDIT_ROLES, BANDIT_TELEMETRY_MAX } from "../runner/bandit-router.mjs";
import { createLeaseManager, scopesOverlap, clampTtl, LEASE_DEFAULT_TTL_MS, LEASE_MIN_TTL_MS, LEASE_MAX_TTL_MS } from "../runner/lease-manager.mjs";
import { createTimelapseLedger, TIMELAPSE_MAX_ENTRIES, TIMELAPSE_SUMMARY_TOKENS } from "../runner/timelapse-ledger.mjs";

const SECRET = "test-secret-0123456789abcdef";

/** Signed headers for the runner's HMAC scheme: `${ts}.${method}.${path}.${body}`. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

// --- bandit router (unit) ----------------------------------------------------------------------

test("bandit: selectBestArm explores untried arms first, then ranks by pass rate", () => {
  const stats = new Map([
    ["workhorse|fast", { pulls: 10, passes: 9, totalLatencyMs: 1000 }],
    ["workhorse|slow", { pulls: 10, passes: 5, totalLatencyMs: 900 }],
  ]);
  assert.equal(selectBestArm("workhorse", ["fast", "slow"], stats), "fast", "higher pass-rate arm wins");
  assert.equal(selectBestArm("workhorse", ["slow", "fresh"], stats), "fresh", "untried arms are explored first");
  assert.equal(selectBestArm("verifier", ["only"], new Map()), "only", "all-untried → first candidate");
  assert.equal(selectBestArm("audio", [], stats), null, "no candidates → null");
});

test("bandit: UCB1 ties break on lower latency, then model name (deterministic)", () => {
  const tie = new Map([
    ["verifier|zeta", { pulls: 4, passes: 2, totalLatencyMs: 800 }],
    ["verifier|alpha", { pulls: 4, passes: 2, totalLatencyMs: 400 }],
  ]);
  assert.equal(selectBestArm("verifier", ["zeta", "alpha"], tie), "alpha", "same score → lower latency wins");
  const flat = new Map([["observer|b", { pulls: 5, passes: 3, totalLatencyMs: 100 }], ["observer|a", { pulls: 5, passes: 3, totalLatencyMs: 100 }]]);
  assert.equal(selectBestArm("observer", ["b", "a"], flat), "a", "full tie → alphabetical");
});

test("bandit: record feeds stats and the bounded 500-entry telemetry ring + JSONL", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-bandit-"));
  try {
    const router = createBanditRouter({ dir });
    for (let i = 0; i < BANDIT_TELEMETRY_MAX + 20; i += 1) router.record("workhorse", `m-${i}`, i % 2 === 0, 10 + i);
    assert.equal(router.ring.length, BANDIT_TELEMETRY_MAX, "ring stays at 500 entries");
    assert.equal(router.ring[0].model, "m-20", "oldest records evicted first");
    const lines = readFileSync(join(dir, "bandit-telemetry.jsonl"), "utf8").trim().split("\n");
    assert.equal(lines.length, BANDIT_TELEMETRY_MAX, "JSONL log is bounded too");
    const arms = router.stats();
    const arm = arms.find((a) => a.role === "workhorse" && a.model === `m-${BANDIT_TELEMETRY_MAX + 19}`);
    assert.equal(arm.pulls, 1, "newest arm has exactly one pull");
    assert.ok(BANDIT_ROLES.includes("workhorse") && BANDIT_ROLES.length === 4);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("bandit: routes validate role/model/json and answer GET /bandit/stats", async () => {
  const router = createBanditRouter({});
  assert.equal((await router("/bandit/record", JSON.stringify({ role: "nope", model: "m" }))).status, 400);
  assert.equal((await router("/bandit/record", JSON.stringify({ role: "audio", model: "" }))).body.error, "MODEL_REQUIRED");
  assert.equal((await router("/bandit/record", "{oops")).body.error, "BAD_JSON");
  const stats = await router("/bandit/stats", "", "GET");
  assert.equal(stats.status, 200);
  assert.deepEqual(stats.body.roles, BANDIT_ROLES);
  assert.equal((await router("/bandit/unknown", "")).status, 404);
});

// --- lease manager (unit) -----------------------------------------------------------------------

test("lease: glob/prefix scopes overlap; unrelated scopes do not", () => {
  assert.ok(scopesOverlap("src/combat/*", "src/combat/player.js"), "glob covers the file inside it");
  assert.ok(scopesOverlap("src/combat/player.js", "src/combat/*"), "overlap is symmetric");
  assert.ok(scopesOverlap("src/combat", "src/combat/*"), "dir vs its glob");
  assert.ok(scopesOverlap("src/a.js", "src/a.js"), "exact match");
  assert.ok(!scopesOverlap("docs/*", "src/combat/x.js"), "different trees never collide");
  assert.ok(!scopesOverlap("src/one.js", "src/two.js"), "sibling files do not collide");
});

test("lease: default TTL is 15m and requested TTLs are clamped", () => {
  assert.equal(clampTtl(undefined), LEASE_DEFAULT_TTL_MS);
  assert.equal(clampTtl(10), LEASE_MIN_TTL_MS, "tiny TTLs clamp up");
  assert.equal(clampTtl(9e12), LEASE_MAX_TTL_MS, "huge TTLs clamp down");
});

test("lease: overlapping claim from another peer → 409 LEASE_CONFLICT + owner metadata", async () => {
  const leases = createLeaseManager({});
  const first = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/combat/*" }));
  assert.equal(first.status, 200);
  assert.ok(first.body.lease.expiresAt - first.body.lease.acquiredAt === LEASE_DEFAULT_TTL_MS, "default 15m TTL");
  const clash = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-2", scope: "src/combat/player.js" }));
  assert.equal(clash.status, 409);
  assert.equal(clash.body.error, "LEASE_CONFLICT");
  assert.equal(clash.body.owner.nodeId, "peer-1", "active owner metadata is returned");
  assert.equal(clash.body.owner.scope, "src/combat/*");
  const mine = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/combat/ui/*" }));
  assert.equal(mine.status, 200, "the same peer may hold overlapping scopes");
  const other = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-3", scope: "docs/*" }));
  assert.equal(other.status, 200, "non-overlapping scope is fine for anyone");
});

test("lease: same-owner renewal extends the clock; strangers get 403; TTL expiry frees the scope", async () => {
  const clock = { t: 1_000_000 };
  const leases = createLeaseManager({ now: () => clock.t });
  const got = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/combat/*", ttlMs: 5000 }));
  assert.equal(got.body.lease.expiresAt, 1_005_000);
  clock.t = 1_002_000;
  const renewed = await leases("/leases", JSON.stringify({ action: "renew", leaseId: got.body.lease.leaseId }));
  assert.equal(renewed.status, 200);
  assert.equal(renewed.body.lease.expiresAt, 1_007_000, "renewal restarts the clock");
  const stranger = await leases("/leases", JSON.stringify({ action: "renew", leaseId: got.body.lease.leaseId, nodeId: "peer-9" }));
  assert.equal(stranger.status, 403, "only the owner may renew");
  clock.t = 1_007_001; // TTL lapses → lazy sweep drops it and frees the scope
  const listed = await leases("/leases", "", "GET");
  assert.equal(listed.body.count, 0, "expired leases are swept from GET /leases");
  const freed = await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-2", scope: "src/combat/player.js" }));
  assert.equal(freed.status, 200, "an expired lease no longer blocks other peers");
});

test("lease: release and releaseNode (drain/disconnect) drop held leases", async () => {
  const leases = createLeaseManager({});
  await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/a/*" }));
  await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/b/*" }));
  await leases("/leases", JSON.stringify({ action: "acquire", nodeId: "peer-2", scope: "docs/*" }));
  assert.equal(leases.releaseNode("peer-1"), 2, "drain releases everything the peer holds");
  assert.equal(leases.leases().length, 1);
  const rel = await leases("/leases", JSON.stringify({ action: "release", nodeId: "peer-2" }));
  assert.equal(rel.body.released, 1);
  assert.equal((await leases("/leases", JSON.stringify({ action: "release", leaseId: "nope" }))).status, 404);
});

// --- timelapse ledger (unit) ---------------------------------------------------------------------

test("timelapse: frames record sha/stepId with redacted ≤80-token summaries and [!SAY] notes", () => {
  const ledger = createTimelapseLedger({});
  const words = Array.from({ length: 120 }, (_, i) => `w${i}`).join(" ");
  const rec = ledger.add({ sha: "abc123", stepId: "step-1", summary: words, say: `ship it Bearer ${"x".repeat(30)}`, thumbnail: "thumb://frame-1" });
  assert.equal(rec.tokens, TIMELAPSE_SUMMARY_TOKENS, "summary clips to 80 tokens");
  assert.ok(!rec.summary.includes("w100"), "tokens past the cap are dropped");
  assert.ok(rec.say.includes("[REDACTED]") && !rec.say.includes("xxxx"), "spoken notes are redacted too");
  assert.equal(rec.thumbnail, "thumb://frame-1");
  const leaky = ledger.add({ sha: "def456", summary: `fixed sk-${"a".repeat(20)} in combat` });
  assert.ok(leaky.summary.includes("[REDACTED]") && !leaky.summary.includes("sk-aaa"), "secrets never reach the timeline");
  assert.equal(ledger.add({ stepId: "no-sha" }), null, "sha is mandatory");
});

test("timelapse: the rolling timeline stays capped at 200 entries", () => {
  const ledger = createTimelapseLedger({});
  for (let i = 0; i < TIMELAPSE_MAX_ENTRIES + 50; i += 1) ledger.add({ sha: `sha-${i}`, stepId: `s${i}` });
  assert.equal(ledger.entries().length, TIMELAPSE_MAX_ENTRIES);
  assert.equal(ledger.entries()[0].sha, "sha-50", "oldest frames evict first");
  assert.equal(ledger.entries()[TIMELAPSE_MAX_ENTRIES - 1].sha, `sha-${TIMELAPSE_MAX_ENTRIES + 49}`);
});

// --- live runner wiring -------------------------------------------------------------------------

test("runner: bandit/lease/timelapse routes are wired, signed and HMAC-gated", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-p2-live-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;
  assert.equal(typeof runner.bandit.stats, "function", "runner exposes the Pass 2 seams");

  const statsRes = await fetch(`${base}/bandit/stats`, { headers: signedHeaders(SECRET, "GET", "/bandit/stats") });
  assert.equal(statsRes.status, 200);
  assert.deepEqual((await statsRes.json()).roles, BANDIT_ROLES);
  const recBody = JSON.stringify({ role: "workhorse", model: "qwen-test", outcomePass: true, latencyMs: 123 });
  const recRes = await fetch(`${base}/bandit/record`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/bandit/record", recBody), body: recBody });
  assert.equal(recRes.status, 200);
  assert.equal((await recRes.json()).record.model, "qwen-test");
  assert.equal((await fetch(`${base}/bandit/stats`)).status, 401, "unsigned requests are rejected");

  const a1 = JSON.stringify({ action: "acquire", nodeId: "peer-1", scope: "src/combat/*" });
  assert.equal((await fetch(`${base}/leases`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/leases", a1), body: a1 })).status, 200);
  const a2 = JSON.stringify({ action: "acquire", nodeId: "peer-2", scope: "src/combat/player.js" });
  const clash = await fetch(`${base}/leases`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/leases", a2), body: a2 });
  assert.equal(clash.status, 409);
  assert.equal((await clash.json()).owner.nodeId, "peer-1");
  const list = await fetch(`${base}/leases`, { headers: signedHeaders(SECRET, "GET", "/leases") });
  assert.equal((await list.json()).count, 1);

  const tlBody = JSON.stringify({ sha: "deadbeef", stepId: "step-7", summary: `sentinel pass with sk-${"b".repeat(20)} inside`, say: "[!SAY] nice work" });
  const tlRes = await fetch(`${base}/timelapse`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/timelapse", tlBody), body: tlBody });
  assert.equal(tlRes.status, 200);
  const tlGet = await fetch(`${base}/timelapse`, { headers: signedHeaders(SECRET, "GET", "/timelapse") });
  const timeline = await tlGet.json();
  assert.equal(timeline.count, 1);
  assert.equal(timeline.entries[0].sha, "deadbeef");
  assert.ok(timeline.entries[0].summary.includes("[REDACTED]"), "the live route redacts secrets end-to-end");
});
