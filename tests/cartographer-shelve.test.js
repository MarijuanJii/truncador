/**
 * Truncador — Cartographer & Pause & Shelve tests (tests/cartographer-shelve.test.js)
 *
 * Run with: node --test tests/cartographer-shelve.test.js
 * Covers the zero-LLM repo scanner (monolith LOC + decl ranges, import cycles, static
 * smells, hot-loop advisor, ≤800-token blueprint cap), the shelve-manager store with a
 * fake git, and the full ⏸ shelve → ▶ resume lifecycle over real signed HTTP — including
 * the cwd + GIT_HEAD_MISMATCH guards — driven through both the runner client and the
 * bridge UI functions. No real `opencode` binary or git repository required.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

import { mapRepo, redact, scanSmells, topLevelDecls, estimateTokens, BLUEPRINT_MAX_TOKENS, MONOLITH_LOC } from "../scripts/map-repo.mjs";
import { createShelveManager, safeRunId, gitHeadSha } from "../runner/shelve-manager.mjs";
import { createRunner } from "../runner/truncador-runner.mjs";

const req = createRequire(import.meta.url);
const RC = req("../extension/runner-client.js"); // must load before popup-bridge (reads the global)
const Bridge = req("../extension/popup-bridge.js");

const SECRET = "shelve-secret-0123456789abcdef";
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

/** Fake child process: event-emitter std streams + a stdin write recorder. */
function fakeSpawn(sink) {
  return (bin, args, opts) => {
    const writes = [];
    const proc = new EventEmitter();
    proc.pid = 4_194_300 + sink.spawns.length; // near pid_max → group-kill is a safe no-op
    proc.stdout = new EventEmitter();
    proc.stderr = new EventEmitter();
    proc.stdin = { destroyed: false, write: (d) => writes.push(String(d)) };
    sink.spawns.push({ bin, args, opts, writes });
    return proc;
  };
}

/** Fake `git rev-parse HEAD`: returns the mapped SHA for a cwd, throws otherwise. */
function fakeGit(heads) {
  return (bin, args, opts) => {
    assert.equal(bin, "git");
    assert.deepEqual(args, ["rev-parse", "HEAD"]);
    const sha = heads.get(opts.cwd);
    if (!sha) throw new Error("fatal: not a git repository");
    return `${sha}\n`;
  };
}

// --- Cartographer: monoliths, cycles, smells, hot loops ------------------------------------------------

test("cartographer: monolith LOC + decl ranges, cycle edges, smells and hot loops", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-carto-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const big = ["// big.mjs — monolith fixture"];
  for (let i = 0; i < 5; i += 1) big.push(`export function alpha${i}() {`, "  return i;", "}");
  while (big.length <= MONOLITH_LOC + 12) big.push("// pad line");
  await writeFile(join(dir, "big.mjs"), big.join("\n"));

  await writeFile(join(dir, "a.mjs"), 'import { b } from "./b.mjs";\nexport const a = b;\n');
  await writeFile(join(dir, "b.mjs"), 'import { a } from "./a.mjs";\nexport const b = a;\n');

  // Sink literal assembled from fragments so this test never trips audit's dynamic-HTML regex.
  const sinkLine = "node." + ["inner", "HTML = 1;"].join("");
  await writeFile(join(dir, "smelly.mjs"), [
    "const node = {};", sinkLine, "async function load() {",
    "  const r = await fetch('/api');", "  return r;", "}", "setInterval(() => {}, 1000);",
  ].join("\n"));
  await writeFile(join(dir, "loop.js"), "while (true) { spin(); }\n");

  const res = mapRepo(dir);
  assert.deepEqual(res.files.slice().sort(), ["a.mjs", "b.mjs", "big.mjs", "loop.js", "smelly.mjs"]);

  const mono = res.monoliths.find((m) => m.file === "big.mjs");
  assert.ok(mono, "368-line file must be flagged as a monolith");
  assert.equal(mono.loc, big.length); // exact LOC
  assert.deepEqual(mono.decls.map((d) => d.name), ["alpha0", "alpha1", "alpha2", "alpha3", "alpha4"]);
  assert.equal(mono.decls[0].start, 2); // first decl starts on line 2
  assert.equal(mono.decls[0].end - mono.decls[0].start, 2); // exact 3-line range

  assert.equal(res.cycles.length, 1); // a.mjs ↔ b.mjs import cycle
  assert.deepEqual([...res.cycles[0]].sort(), ["a.mjs", "b.mjs"]);

  const kinds = res.smells.map((s) => s.kind).sort();
  assert.deepEqual(kinds, ["async-unprotected", "dom-sink", "timer-leak"]);
  assert.equal(res.langAdvisor.length, 1); // [!LANG_ADVISOR] hot loop in loop.js
  assert.equal(res.langAdvisor[0].file, "loop.js");

  assert.ok(res.tokens <= BLUEPRINT_MAX_TOKENS);
});

test("cartographer: blueprint is hard-capped at ≤800 tokens with a truncation marker", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-captop-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // One monolith with 300 top-level decls → the rendered decl list alone busts the budget.
  const fat = ["// fat.mjs"];
  for (let i = 0; i < 300; i += 1) fat.push(`export function f${i}() {}`);
  while (fat.length <= MONOLITH_LOC) fat.push("// pad line");
  await writeFile(join(dir, "fat.mjs"), fat.join("\n"));

  const res = mapRepo(dir);
  assert.ok(res.tokens <= BLUEPRINT_MAX_TOKENS, `tokens=${res.tokens} must stay ≤${BLUEPRINT_MAX_TOKENS}`);
  assert.ok(res.blueprint.includes("truncated to the ≤800-token Repo Blueprint budget"));
  assert.ok(estimateTokens(res.blueprint) === res.tokens);
});

test("cartographer: smell + decl + redact helpers work on bare text", () => {
  const clean = "export function ok() {\n  return 1;\n}\n";
  assert.deepEqual(scanSmells("ok.mjs", clean), []);
  assert.deepEqual(topLevelDecls("ok.mjs", clean), [{ name: "ok", start: 1, end: 3 }]);
  assert.equal(redact("key sk-live_abc123456789 here"), "key [REDACTED] here"); // secret-looking tokens stripped
});

// --- Shelve manager: runId guard, fake git, store round-trip -------------------------------------------------

test("shelve-manager: runId guard rejects traversal; gitHeadSha tolerates failures", () => {
  assert.equal(safeRunId(" run-1 "), "run-1");
  for (const bad of ["", "../evil", "a/b", "x".repeat(65)]) assert.throws(() => safeRunId(bad), /invalid runId/);

  const heads = new Map([["/repo", "ABC1234"]]);
  assert.equal(gitHeadSha("/repo", fakeGit(heads)), "abc1234"); // lowercased + trimmed
  assert.equal(gitHeadSha("/elsewhere", fakeGit(heads)), null); // not a repo → null, shelve still works
  assert.equal(gitHeadSha("/repo", () => "main"), null); // non-SHA output → null
});

test("shelve-manager: shelve → list → load → remove round-trip with queue capping", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-shelve-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mgr = createShelveManager({ dir: join(dir, "runs"), execImpl: fakeGit(new Map()) });
  assert.deepEqual(mgr.list(), []); // empty store → no crash

  const rec = mgr.shelve({ runId: "run-1", cwd: "/repo", checkpoint: { id: "ds-1" }, queue: ["a", "", "b"] });
  assert.equal(rec.headSha, null); // unknown repo tolerated
  assert.deepEqual(rec.queue, ["a", "b"]); // falsy entries filtered out

  const big = mgr.shelve({ runId: "run-2", cwd: "/repo", queue: Array.from({ length: 80 }, (_, i) => `s${i}`) });
  assert.equal(big.queue.length, 64); // queue capped at MAX_QUEUE

  const [sum] = mgr.list(); // newest first → run-2
  assert.equal(sum.runId, "run-2");
  assert.equal(sum.stepsLeft, 64);
  assert.equal(sum.nextStep, "s0");

  await writeFile(join(mgr.dir, "broken.json"), "{oops"); // corrupt records are skipped
  assert.equal(mgr.list().length, 2);

  assert.equal(mgr.load("run-1").checkpoint.id, "ds-1");
  mgr.remove("run-1");
  assert.throws(() => mgr.load("run-1"), /no shelved run: run-1/);
});

// --- Runner HTTP: ⏸ shelve → ▶ resume lifecycle --------------------------------------------------------------

test("runner HTTP: shelve stops the session; resume guards cwd + git HEAD then relaunches", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-rshelve-"));
  const proj = join(dir, "proj");
  const other = join(dir, "other");
  await mkdir(proj);
  await mkdir(other);
  const sink = { spawns: [] };
  const heads = new Map([[proj, "aaaaaaa"]]);
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir, spawnImpl: fakeSpawn(sink),
    shelveDir: join(dir, "shelved"), execImpl: fakeGit(heads) });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const rc = RC.createClient({ url: `http://127.0.0.1:${runner.port}`, secret: SECRET });

  const sess = await rc.call("POST", "/session/launch", { cwd: proj });
  assert.equal(sess.sessionId, "sess-001");

  const noCwd = await rc.call("POST", "/run/shelve", { runId: "run-x" });
  assert.equal(noCwd.error, "CWD_REQUIRED");

  const shelved = await rc.call("POST", "/run/shelve", { runId: "run-1", cwd: proj, sessionId: "sess-001",
    checkpoint: { id: "ds-ck" }, queue: ["step-a", "step-b"] });
  assert.equal(shelved.ok, true);
  assert.equal(shelved.headSha, "aaaaaaa");
  assert.equal(shelved.stepsLeft, 2);
  assert.deepEqual(shelved.stopped, { ok: true, sessionId: "sess-001", stopped: true });
  assert.deepEqual(runner.sessions.list(), []); // session cleanly stopped

  const list = await rc.call("GET", "/run/shelved");
  assert.equal(list.runs.length, 1);
  assert.equal(list.runs[0].nextStep, "step-a");

  const cwdBad = await rc.call("POST", "/run/resume", { runId: "run-1", cwd: other });
  assert.equal(cwdBad.error, "CWD_MISMATCH"); // resume must stay pinned to the shelved cwd

  heads.set(proj, "bbbbbbb"); // HEAD moved since shelving → refuse to resume blind
  const headBad = await rc.call("POST", "/run/resume", { runId: "run-1" });
  assert.equal(headBad.error, "GIT_HEAD_MISMATCH");
  assert.equal(headBad.expected, "aaaaaaa");
  assert.equal(headBad.actual, "bbbbbbb");
  assert.equal((await rc.call("GET", "/run/shelved")).runs.length, 1); // record kept on refusal

  const missing = await rc.call("POST", "/run/resume", { runId: "run-9" });
  assert.match(missing.error, /no shelved run: run-9/);

  heads.set(proj, "aaaaaaa"); // resolved → relaunch at the exact next step + restore checkpoint
  const done = await rc.call("POST", "/run/resume", { runId: "run-1" });
  assert.equal(done.ok, true);
  assert.equal(done.nextStep, "step-a");
  assert.deepEqual(done.checkpoint, { id: "ds-ck" });
  assert.equal(done.session.cwd, proj);
  assert.equal((await rc.call("GET", "/run/shelved")).runs.length, 0); // record consumed

  const types = (await rc.call("GET", "/audit")).events.map((e) => e.type);
  assert.ok(types.includes("run-shelve") && types.includes("run-resume")); // both audited
});

// --- Bridge: ⏸/▶ buttons drive the same lifecycle over real HTTP -------------------------------------------------

test("bridge: shelveRun + resumeShelved persist, guard HEAD drift, restore Deep Save", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-bshelve-"));
  const proj = join(dir, "proj");
  await mkdir(proj);
  const sink = { spawns: [] };
  const heads = new Map([[proj, "aaaaaaa"]]);
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir, spawnImpl: fakeSpawn(sink),
    shelveDir: join(dir, "shelved"), execImpl: fakeGit(heads) });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const rc = RC.createClient({ url: `http://127.0.0.1:${runner.port}`, secret: SECRET });
  await rc.call("POST", "/session/launch", { cwd: proj }); // sess-001 running in proj

  const store = makeStore({ "truncador.settings": { autoAi: { url: `http://127.0.0.1:${runner.port}`, secret: SECRET } } });
  const restored = [];
  globalThis.TruncadorDeepSave = {
    latestDeepSave: async () => ({ id: "ds-ck", nextAction: "ship it" }),
    saveDeepSave: async (rec) => { restored.push(rec); },
  };
  await Bridge.boot({ store, i18nLoad });

  await Bridge.shelveRun(proj); // ⏸ Shelve Run button path
  const shelved = (await rc.call("GET", "/run/shelved")).runs;
  assert.equal(shelved.length, 1);
  assert.equal(shelved[0].headSha, "aaaaaaa");
  assert.deepEqual(runner.sessions.list(), []); // runner stopped sess-001 for us
  assert.equal(store.data["truncador.settings"].autoAi.sessionId, null);

  heads.set(proj, "bbbbbbb"); // HEAD drift → ▶ Resume must refuse without relaunching
  await Bridge.resumeShelved();
  assert.equal(sink.spawns.length, 1);
  assert.deepEqual(restored, []);
  assert.equal((await rc.call("GET", "/run/shelved")).runs.length, 1);

  heads.set(proj, "aaaaaaa"); // resolved → resume restores the checkpoint + relaunches
  await Bridge.resumeShelved();
  assert.equal(sink.spawns.length, 2);
  assert.deepEqual(restored.map((r) => r.id), ["ds-ck"]); // Deep Save checkpoint restored
  const autoAi = store.data["truncador.settings"].autoAi;
  assert.equal(autoAi.cwd, proj);
  assert.match(autoAi.sessionId, /^sess-/);
  assert.equal((await rc.call("GET", "/run/shelved")).runs.length, 0);
});
