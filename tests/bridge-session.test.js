/**
 * Truncador — Auto-AI bridge & session-deck tests (tests/bridge-session.test.js)
 *
 * Run with: node --test tests/bridge-session.test.js
 * Covers the [!THINKING] directive + style=extract_not_golf constraints, Web-Crypto
 * client signature parity with the Node runner (signed GET /health included), bridge
 * arming (Deep Save snapshot pinning + Override HUD) and reconcile merge/rollback,
 * and cwd-pinned POST /session/launch + stdin-only POST /session/cmd over real HTTP
 * with an injected spawnImpl — no real `opencode` binary required.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

import { createRunner, signRequest, verifySignature } from "../runner/truncador-runner.mjs";

const req = createRequire(import.meta.url);
const RC = req("../extension/runner-client.js"); // must load before popup-bridge (reads the global)
req("../extension/i18n.js");
const DS = req("../extension/popup-deepsave.js");
const P = req("../extension/protocol.js");
const Bridge = req("../extension/popup-bridge.js");
const EN = req("../extension/locales/en.json");

const SECRET = "bridge-secret-0123456789abcdef";
const i18nLoad = async (lang) => req(`../extension/locales/${lang}.json`);

/** chrome.storage.local-shaped stub over a plain object. */
function makeStore(seed = {}) {
  const data = JSON.parse(JSON.stringify(seed));
  return {
    data,
    async get(key) { return Object.hasOwn(data, key) ? { [key]: data[key] } : {}; },
    async set(obj) { Object.assign(data, obj); },
  };
}

/** Signed fetch headers — byte-identical scheme to the runner's verifySignature. */
function signedHeaders(method, path, body = "") {
  const ts = String(Date.now());
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(SECRET, ts, method, path, body),
    "x-truncador-timestamp": ts,
  };
}

/** Fake child process: event-emitter std streams + a stdin write recorder. */
function fakeSpawn(sink) {
  return (bin, args, opts) => {
    const writes = [];
    const proc = new EventEmitter();
    proc.pid = 4_194_300 + sink.spawns.length; // near pid_max → shutdown kill() is a safe no-op
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = { destroyed: false, write: (d) => writes.push(String(d)) };
    sink.spawns.push({ bin, args, opts, writes });
    return proc;
  };
}

const PRE = { id: "ds-pre", goal: { statement: "Ship the v0.2.3 bridge", doneCriteria: ["audit clean"] } };
const POST = {
  id: "ds-post", stepConfig: {}, files: ["runner/session-deck.mjs"], interfaces: [],
  bugs: { open: [], lastSentinelVerdict: "PASS" }, nextAction: "run the builds",
};

// --- Protocol: [!THINKING] + style=extract_not_golf ------------------------------------------------

test("protocol: [!THINKING] formats every level, rejects unknown ones, parses back", () => {
  for (const lv of P.THINKING_LEVELS) assert.equal(P.formatThinking(lv), `[!THINKING: ${lv}]`);
  assert.throws(() => P.formatThinking("turbo"), /Unknown THINKING level "turbo"/);
  assert.equal(P.parseThinkingLevel("noise [!THINKING: med] noise"), "med");
  assert.equal(P.parseThinkingLevel("[!THINKING: bogus]"), null); // invalid level → null
  assert.equal(P.parseThinkingLevel("no directive here"), null);
});

test("protocol: [!CONSTRAINTS] carries style=extract_not_golf", () => {
  const out = P.formatConstraints({ maxTokens: 1800 });
  assert.ok(out.includes("modular=strict"));
  assert.ok(out.endsWith("style=extract_not_golf]"));
});

// --- Client signature parity (Web Crypto vs Node crypto) ---------------------------------------------

test("client: Web-Crypto signature is byte-identical to the runner's (incl. GET /health)", async () => {
  let captured = null;
  const client = RC.createClient({
    url: "http://127.0.0.1:9", secret: SECRET,
    fetchImpl: async (u, init) => { captured = { u, init }; return { json: async () => ({ ok: true }) }; },
  });
  await client.health();
  assert.equal(captured.u, "http://127.0.0.1:9/health"); // /health is signature-gated too
  const ts = captured.init.headers["x-truncador-timestamp"];
  assert.equal(captured.init.headers["x-truncador-sig"], signRequest(SECRET, ts, "GET", "/health", ""));
  assert.equal(verifySignature(SECRET, captured.init.headers, "GET", "/health", ""), true);

  await client.call("POST", "/session/cmd", { sessionId: "sess-001", cmd: "/new" });
  const ts2 = captured.init.headers["x-truncador-timestamp"];
  const expect = signRequest(SECRET, ts2, "POST", "/session/cmd", captured.init.body);
  assert.equal(captured.init.headers["x-truncador-sig"], expect); // body signed verbatim
});

// --- Bridge arming / reconcile ------------------------------------------------------------------------

test("bridge: arming pins the latest Deep Save + arms the HUD; disarm reconciles pre/post", async () => {
  const store = makeStore({ "truncador.settings": { theme: "dark" }, "truncador.deepSave": [PRE] });
  const hudCalls = [];
  globalThis.TruncadorOverrideHud = {
    captureBaseline: (s) => ({ marker: s.theme }),
    activate: async (o, b) => { hudCalls.push({ o, b }); return "banner"; },
    complete: async () => { hudCalls.push("complete"); },
  };
  await Bridge.boot({ store, i18nLoad });
  assert.equal(await Bridge.armAutoAi(), EN["autoai.armed"]);
  const armed = store.data["truncador.settings"].autoAi;
  assert.equal(armed.enabled, true);
  assert.equal(armed.preAutoDeepSnapshot, "ds-pre"); // latest Deep Save pinned as pre-run snapshot
  assert.deepEqual(hudCalls[0].o, { autoDecide: true });
  assert.deepEqual(hudCalls[0].b, { marker: "dark" }); // baseline captured from full settings

  store.data["truncador.deepSave"].push(POST); // verified post-run state lands during the run
  assert.equal(await Bridge.disarmAutoAi(), EN["autoai.merged"]);
  const after = store.data["truncador.settings"].autoAi;
  assert.equal(after.enabled, false);
  assert.equal(after.sessionId, null);
  assert.equal(after.preAutoDeepSnapshot, null);
  assert.ok(hudCalls.includes("complete"));

  const hist = store.data["truncador.deepSave"];
  const merged = hist[hist.length - 1];
  assert.match(merged.id, /-merge$/);
  assert.equal(merged.goal.statement, "Ship the v0.2.3 bridge"); // pinned pre-run goal wins
  assert.deepEqual(Array.from(merged.files), ["runner/session-deck.mjs"]); // post-run state kept
  assert.equal(merged.nextAction, "run the builds");
});

test("bridge + deepsave: missing pinned snapshot rolls back cleanly", async () => {
  const store = makeStore({ "truncador.settings": {} });
  await Bridge.boot({ store, i18nLoad });
  await Bridge.armAutoAi(); // empty Deep Save history → nothing to pin
  assert.equal(store.data["truncador.settings"].autoAi.preAutoDeepSnapshot, null);
  assert.equal(await Bridge.disarmAutoAi(), EN["autoai.rolledBack"]);
  assert.equal(store.data["truncador.deepSave"], undefined); // rollback writes nothing

  const ghost = await DS.reconcileAutoRunCheckpoint({ store, snapshotId: "ds-ghost" });
  assert.deepEqual(ghost, { merged: null, rolledBack: true });
});

// --- Runner HTTP: cwd-pinned sessions ------------------------------------------------------------------

test("runner HTTP: cwd-pinned /session/launch + stdin-only /session/cmd routing", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-bridge-"));
  const proj = join(dir, "proj");
  const proj2 = join(dir, "proj2");
  await mkdir(proj);
  await mkdir(proj2);
  const sink = { spawns: [] };
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir, spawnImpl: fakeSpawn(sink) });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;
  const rc = RC.createClient({ url: base, secret: SECRET });

  assert.equal((await rc.health()).ok, true); // signed health over the wire (Web Crypto → Node)

  const rec = await rc.call("POST", "/session/launch", { cwd: proj });
  assert.equal(rec.sessionId, "sess-001"); // deterministic id
  assert.equal(rec.cwd, proj);
  assert.equal(rec.pid, 4_194_300);
  assert.equal(rec.warning, null);
  const s0 = sink.spawns[0];
  assert.equal(s0.opts.cwd, proj); // cwd pinned at spawn time
  assert.equal(s0.opts.detached, true);
  assert.deepEqual(Array.from(s0.opts.stdio), ["pipe", "pipe", "pipe"]);

  const dup = await rc.call("POST", "/session/launch", { cwd: proj2, sessionId: "sess-001" });
  assert.match(dup.error, /already active/); // duplicate ids rejected
  const collide = await rc.call("POST", "/session/launch", { cwd: proj });
  assert.equal(collide.sessionId, "sess-002");
  assert.match(collide.warning, /shared cwd collision/); // shared-cwd warning

  const okCmd = await rc.call("POST", "/session/cmd", { sessionId: "sess-001", cmd: "/compact" });
  assert.deepEqual(okCmd, { ok: true, sessionId: "sess-001", cmd: "/compact" });
  assert.deepEqual(Array.from(s0.writes), ["/compact\n"]); // strictly the target session's stdin
  await rc.call("POST", "/session/cmd", { sessionId: "sess-002", cmd: "/STATUS" });
  assert.deepEqual(Array.from(sink.spawns[1].writes), ["/status\n"]); // lowercased + newline
  assert.deepEqual(Array.from(s0.writes), ["/compact\n"]); // sess-001 untouched

  const post = (path, body) => fetch(base + path, { method: "POST", headers: signedHeaders("POST", path, body), body });
  const badJson = await post("/session/cmd", "{oops");
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, "BAD_JSON");
  const unknown = await post("/session/cmd", JSON.stringify({ sessionId: "sess-999", cmd: "/new" }));
  assert.equal(unknown.status, 400);
  assert.match((await unknown.json()).error, /unknown session/);
  const rmrf = await post("/session/cmd", JSON.stringify({ sessionId: "sess-001", cmd: "/rm -rf" }));
  assert.match((await rmrf.json()).error, /unsupported slash command/);
  const noCwd = await post("/session/launch", JSON.stringify({}));
  assert.match((await noCwd.json()).error, /cwd is required/);
  const missing = await post("/session/launch", JSON.stringify({ cwd: join(dir, "ghost") }));
  assert.match((await missing.json()).error, /cwd not found/);
  assert.equal((await fetch(base + "/session/launch", { method: "POST", body: "{}" })).status, 401);

  const audit = await rc.call("GET", "/audit");
  const types = audit.events.map((e) => e.type);
  assert.ok(types.includes("session-launch") && types.includes("session-cmd")); // audited
});
