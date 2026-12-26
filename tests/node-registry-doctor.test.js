/**
 * Truncador — node registry + doctor tests (tests/node-registry-doctor.test.js)
 * v0.3.0-dev Pass 1: covers node registration/normalization, the capability
 * handshake fields (os/shell/sandbox/vramMiB), TRUNCADOR_NODES + nodes.json
 * peer loading, /health+/props+/slots probing with a fake fetch, locked-vs-
 * dynamic role routing with the slotsIdle concurrency cap, the runner's
 * GET/POST /nodes endpoints over HMAC-signed HTTP, and the doctor.mjs check
 * helpers (secret discovery, CLI runner, timeout extraction). Every HTTP test
 * binds 127.0.0.1 on an ephemeral port with a throwaway audit dir.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import {
  createNodeRegistry, normalizeNode, parseNodesEnv, loadPeerNodes, probeNode, LOCAL_NODE_ID,
} from "../runner/node-registry.mjs";
import { findRunnerSecret, runCli, fetchJson, findTimeoutValues, checkOpencodeTimeout } from "../scripts/doctor.mjs";

const SECRET = "test-secret-0123456789abcdef";

/** Build valid X-Truncador-Sig / X-Truncador-Timestamp headers for a request. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

/** Fake fetch that mimics a healthy llama-server: /health ok, 2 slots, 1 idle. */
function fakeLlamaFetch({ totalSlots = 2, idle = 1 } = {}) {
  return async (url) => {
    if (String(url).endsWith("/health")) return { ok: true, status: 200 };
    if (String(url).endsWith("/props")) return { ok: true, json: async () => ({ total_slots: totalSlots }) };
    if (String(url).endsWith("/slots")) {
      const slots = Array.from({ length: totalSlots }, (_, i) => ({ is_processing: i >= idle }));
      return { ok: true, json: async () => slots };
    }
    throw new Error(`unexpected url ${url}`);
  };
}

// --- Node registration + capability handshake (pure) ---------------------------------------

test("normalizeNode validates enums and fills capability defaults", () => {
  const rec = normalizeNode({ id: "box-1", url: "http://box-1:8081/", os: "win32", vramMiB: "24576" });
  assert.equal(rec.url, "http://box-1:8081"); // trailing slash trimmed
  assert.equal(rec.shell, "pwsh"); // win32 default shell
  assert.equal(rec.sandbox, "none");
  assert.equal(rec.roleMode, "dynamic");
  assert.equal(rec.vramMiB, 24576); // numeric strings coerce
  assert.equal(rec.slotsTotal, 1);
  assert.throws(() => normalizeNode({ id: "x" }), /needs a url/);
  assert.throws(() => normalizeNode({ id: "x", url: "http://x", os: "plan9" }), /bad os/);
  assert.throws(() => normalizeNode({ id: "x", url: "http://x", roleMode: "fixed" }), /bad roleMode/);
  assert.throws(() => normalizeNode({ id: "x", url: "http://x", roles: ["overlord"] }), /bad role/);
});

test("parseNodesEnv accepts a JSON array or comma-separated URLs", () => {
  const fromJson = parseNodesEnv('[{"id":"a","url":"http://a:8081","roles":["verifier"]}]');
  assert.equal(fromJson.length, 1);
  assert.deepEqual(fromJson[0].roles, ["verifier"]);
  const fromUrls = parseNodesEnv("http://x:8081, http://y:8081");
  assert.deepEqual(fromUrls.map((n) => n.id), ["peer-1", "peer-2"]);
  assert.deepEqual(parseNodesEnv(""), []);
});

test("loadPeerNodes keeps valid peers and skips malformed ones", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-nodes-"));
  try {
    const file = join(dir, "nodes.json");
    await writeFile(file, JSON.stringify([
      { id: "ok-node", url: "http://ok:8081" },
      { id: "bad-node", os: "solaris" }, // invalid → skipped
      "not-an-object",
    ]));
    const peers = loadPeerNodes(file);
    assert.deepEqual(peers.map((n) => n.id), ["ok-node"]);
    assert.deepEqual(loadPeerNodes(join(dir, "missing.json")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Probing + role routing ------------------------------------------------------------------

test("probeNode reads total_slots/idle from /props and /slots; unreachable → offline", async () => {
  const node = normalizeNode({ id: "gpu", url: "http://gpu:8081" });
  const online = await probeNode(node, fakeLlamaFetch({ totalSlots: 4, idle: 3 }), 500);
  assert.equal(online.status, "online");
  assert.equal(online.slotsTotal, 4);
  assert.equal(online.slotsIdle, 3);
  const boom = async () => { throw new Error("ECONNREFUSED"); };
  const offline = await probeNode(node, boom, 100);
  assert.equal(offline.status, "offline");
  assert.equal(offline.slotsIdle, 0);
  assert.match(offline.error, /ECONNREFUSED/);
});

test("selectNodeForRole: locked specialists beat dynamic; slotsIdle caps concurrency", () => {
  const reg = createNodeRegistry({ envRaw: "", nodesFile: "/nonexistent/nodes.json" });
  reg.upsert({ id: "gpu-box", url: "http://gpu:8081", roles: ["workhorse"], roleMode: "locked", status: "online", slotsTotal: 1, slotsIdle: 1 });
  reg.upsert({ id: "dyn-box", url: "http://dyn:8081", roles: ["workhorse", "verifier"], roleMode: "dynamic", status: "online", slotsTotal: 4, slotsIdle: 4 });
  reg.upsert({ id: "off-box", url: "http://off:8081", roles: ["workhorse"], roleMode: "locked", status: "offline", slotsTotal: 2, slotsIdle: 2 });
  assert.equal(reg.selectNodeForRole("workhorse").id, "gpu-box"); // locked wins despite fewer idle slots
  assert.equal(reg.selectNodeForRole("verifier").id, "dyn-box"); // dynamic fallback for other roles
  assert.equal(reg.selectNodeForRole("scribe"), null); // nobody offers scribe
  const solo = createNodeRegistry({ envRaw: "", nodesFile: "/nonexistent/nodes.json" });
  solo.upsert({ id: "solo", url: "http://solo:8081", roles: ["workhorse"], status: "online", slotsTotal: 1, slotsIdle: 1 });
  assert.equal(solo.acquire("workhorse").id, "solo"); // reserves the single slot…
  assert.equal(solo.get("solo").slotsIdle, 0);
  assert.equal(solo.acquire("workhorse"), null); // …max_subagents = total_slots cap blocks a 2nd launch
  solo.release("solo");
  assert.equal(solo.get("solo").slotsIdle, 1); // release restores headroom (capped at slotsTotal)
});

test("registry auto-registers the local node and probePeers refreshes the fleet", async () => {
  const reg = createNodeRegistry({
    envRaw: '[{"id":"peer-a","url":"http://peer-a:8081","roles":["workhorse"]}]',
    nodesFile: "/nonexistent/nodes.json", fetchImpl: fakeLlamaFetch({ totalSlots: 2, idle: 2 }),
  });
  const local = reg.get(LOCAL_NODE_ID);
  assert.ok(local && local.url.startsWith("http://127.0.0.1"));
  const fleet = await reg.probePeers();
  assert.deepEqual(fleet.map((n) => n.id), ["local", "peer-a"]);
  assert.ok(fleet.every((n) => n.status === "online" && n.slotsTotal === 2));
});

// --- Runner HTTP: /nodes endpoints -------------------------------------------------------------

test("runner HTTP: signed GET/POST /nodes register, heartbeat, list and remove", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-audit-"));
  const runner = createRunner({
    port: 0, secret: SECRET, auditDir: dir,
    nodeRegistry: { envRaw: "", nodesFile: join(dir, "none.json"), fetchImpl: fakeLlamaFetch() },
  });
  t.after(async () => { await rm(dir, { recursive: true, force: true }); await runner.shutdown(); });
  await runner.listen();
  const base = `http://127.0.0.1:${runner.port}`;

  const noSig = await fetch(`${base}/nodes?probe=0`); // unsigned → rejected
  assert.equal(noSig.status, 401);

  const listRes = await fetch(`${base}/nodes?probe=0`, { headers: signedHeaders(SECRET, "GET", "/nodes") });
  const listed = await listRes.json();
  assert.equal(listed.nodes.length, 1); // local node auto-registered
  assert.equal(listed.nodes[0].id, LOCAL_NODE_ID);

  const body = JSON.stringify({ id: "worker-1", url: "http://worker-1:8081", roles: ["verifier"], roleMode: "locked", status: "online", slotsTotal: 2, slotsIdle: 2 });
  const regRes = await fetch(`${base}/nodes`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes", body), body });
  const rec = await regRes.json();
  assert.equal(rec.id, "worker-1");
  assert.equal(rec.roleMode, "locked");

  const hbBody = JSON.stringify({ id: "worker-1", slotsIdle: 1 });
  await fetch(`${base}/nodes`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes", hbBody), body: hbBody });
  assert.equal(runner.nodes.get("worker-1").slotsIdle, 1); // heartbeat patch merged

  const rmBody = JSON.stringify({ action: "remove", id: "worker-1" });
  await fetch(`${base}/nodes`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes", rmBody), body: rmBody });
  assert.equal(runner.nodes.get("worker-1"), null);

  const badBody = "{not json";
  const badRes = await fetch(`${base}/nodes`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes", badBody), body: badBody });
  assert.equal(badRes.status, 400);
});

// --- Doctor helpers -----------------------------------------------------------------------------

test("doctor: findRunnerSecret prefers TRUNCADOR_SECRET; runCli never throws", async () => {
  const saved = process.env.TRUNCADOR_SECRET;
  process.env.TRUNCADOR_SECRET = " env-secret ";
  try {
    assert.equal(findRunnerSecret(), "env-secret"); // trimmed
  } finally {
    if (saved === undefined) delete process.env.TRUNCADOR_SECRET; else process.env.TRUNCADOR_SECRET = saved;
  }
  const res = await runCli("definitely-not-a-real-binary-xyz", []);
  assert.equal(res.ok, false);
  assert.match(res.out, /not found|ENOENT|spawn/i);
});

test("doctor: fetchJson rejects unreachable endpoints quickly", async () => {
  await assert.rejects(fetchJson("http://127.0.0.1:1/health", { timeoutMs: 300 }));
});

test("doctor: findTimeoutValues digs nested *timeout* keys; checkOpencodeTimeout reacts to slots", async (t) => {
  const vals = findTimeoutValues({ provider: { timeout: 5_000 }, options: { requestTimeoutMs: 90_000 }, keep: "me" });
  assert.deepEqual(vals.sort((a, b) => a - b), [5_000, 90_000]);

  const dir = await mkdtemp(join(tmpdir(), "truncador-oc-"));
  const prevCwd = process.cwd();
  t.after(async () => { process.chdir(prevCwd); await rm(dir, { recursive: true, force: true }); });
  process.chdir(dir);
  await writeFile(join(dir, "opencode.json"), JSON.stringify({ provider: { timeout: 60_000 } }));
  const single = await checkOpencodeTimeout(1); // total_slots=1 + short timeout → warn
  assert.equal(single.status, "warn");
  assert.match(single.fix, /"timeout": 1800000/);
  const multi = await checkOpencodeTimeout(4); // more slots → fine
  assert.equal(multi.status, "ok");
  await writeFile(join(dir, "opencode.json"), "{ broken");
  assert.equal((await checkOpencodeTimeout(1)).status, "fail"); // invalid JSON
});