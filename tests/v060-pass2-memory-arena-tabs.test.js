/**
 * Truncador — v0.6.0-dev Pass 2 tests (tests/v060-pass2-memory-arena-tabs.test.js)
 *
 * Run with: node --test tests/v060-pass2-memory-arena-tabs.test.js
 * Covers: architect memory weights ([!LESSON_OVERRIDE] bidirectional lift,
 * [!SUPERSEDES], repeat reinforcement, clean-pass decay, budgeted BM25 recall
 * with [!RECALL_LOG], contrastive [!POTENTIAL_PATTERN] top-2 store),
 * crash-resume step journal (state machine, idempotency,
 * active [!LEASE] scopes), the branch/dirty-tree preflight sentinel over the
 * live runner (PROTECTED_BRANCH / DIRTY_PROTECTED_TREE / GIT_UNAVAILABLE),
 * Selector Doctor redacted skeleton + patch prompt, /arena UCB1 feed and
 * leaderboard, /project/scan cartridge matching, /doctor/repair safe fixes,
 * Ed25519-signed /architect/cartridge/export, invite --stream links, and the tab
 * orchestrator (failover, lease-isolated slots, 👑 Grand Ledger rollover).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, statSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { createArchitectMemory, RECALL_BUDGET_MIN, CLEAN_PASS_WINDOW } from "../runner/architect-memory.mjs";
import { createStepJournal } from "../runner/step-journal.mjs";
import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import { buildStreamInvite, STREAM_ROOM_RE } from "../scripts/invite.mjs";

const require = createRequire(import.meta.url);
const Selectors = require("../extension/selectors.js"); // module.exports seam (inert under Node)
const Orchestrator = require("../extension/tab-orchestrator.js");

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SECRET = "v060-pass2-test-secret";
const mktmp = () => mkdtempSync(join(tmpdir(), "truncador-v060p2-"));

/** Signed headers for the runner's HMAC scheme: `${ts}.${method}.${path}.${body}`. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return { "content-type": "application/json", "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts) };
}

/** Boot an isolated runner (temp audit dir + env overrides) and hand back fetch helpers. */
async function withRunner(t, fn) {
  const dir = mktmp();
  const keys = ["TRUNCADOR_ARCHITECT_ARCHIVE", "TRUNCADOR_CONFIG_DIR", "TRUNCADOR_POLICY_PATH"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.TRUNCADOR_ARCHITECT_ARCHIVE = join(dir, "archive.jsonl");
  process.env.TRUNCADOR_CONFIG_DIR = join(dir, "config");
  process.env.TRUNCADOR_POLICY_PATH = join(dir, "policy-missing.json"); // defaults: main/master protected
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => {
    await runner.shutdown();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${runner.port}`;
  const get = (path) => fetch(`${base}${path}`, { headers: signedHeaders(SECRET, "GET", path) });
  const post = (path, body) => {
    const raw = JSON.stringify(body);
    return fetch(`${base}${path}`, { method: "POST", headers: signedHeaders(SECRET, "POST", path, raw), body: raw });
  };
  await fn({ get, post, base, dir });
}

// --- architect memory: weights, override, supersede, decay, recall ------------------------------

test("memory: repeat lessons reinforce +0.25, [!LESSON_OVERRIDE] lifts bidirectionally", () => {
  const dir = mktmp();
  try {
    const env = { TRUNCADOR_ARCHITECT_ARCHIVE: join(dir, "archive.jsonl"), TRUNCADOR_PLAYBOOK_PATH: join(dir, "playbook.md") };
    const mem = createArchitectMemory({ env });
    const a = mem.appendNote("Always run audit before release", { tags: ["audit"] });
    assert.equal(a.ok, true); assert.equal(a.reinforced, false); assert.equal(a.weight, 0.5);
    const dup = mem.appendNote("Always run audit before release", { tags: ["audit"] });
    assert.equal(dup.reinforced, true, "same lesson folds into reinforcement");
    assert.ok(Math.abs(dup.weight - 0.75) < 1e-9, `0.5 + 0.25 reinforcement, got ${dup.weight}`);
    const c = mem.appendNote("Prefer execFile over shell for git probes", { tags: ["shell"] });
    const down = mem.override(c.id); // default [!LESSON_OVERRIDE] demotion
    assert.ok(Math.abs(down.weight - 0.3) < 1e-9, "override applies -0.2");
    const up = mem.override(c.id, 0.5); // bidirectional: override can also lift
    assert.ok(Math.abs(up.weight - 0.8) < 1e-9);
    assert.equal(mem.override("no-such-lesson").error, "NO_LESSON");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("memory: [!SUPERSEDES] hides old lessons; 10 clean passes decay the rest", () => {
  const dir = mktmp();
  try {
    const env = { TRUNCADOR_ARCHITECT_ARCHIVE: join(dir, "archive.jsonl"), TRUNCADOR_PLAYBOOK_PATH: join(dir, "playbook.md") };
    const mem = createArchitectMemory({ env });
    const a = mem.appendNote("old lesson", { tags: ["legacy"] });
    const b = mem.appendNote("better lesson", { tags: ["fresh"] });
    assert.equal(mem.supersede(a.id, b.id).ok, true);
    const live = mem.liveNotes();
    assert.equal(live.length, 1); assert.equal(live[0].id, b.id, "superseded note is filtered out");
    assert.equal(mem.noteCleanPass().decayed, false); // pass 1 of the window
    let decayed = false;
    for (let i = 1; i < CLEAN_PASS_WINDOW && !decayed; i += 1) decayed = mem.noteCleanPass().decayed;
    assert.equal(decayed, true, `decay fires once per CLEAN_PASS_WINDOW(${CLEAN_PASS_WINDOW})`);
    assert.ok(Math.abs(mem.liveNotes()[0].weight - 0.45) < 1e-9, "0.5 - 0.05 decay step");
    const r = mem.recall("better lesson", { budgetTokens: 100 });
    assert.equal(r.budgetTokens, RECALL_BUDGET_MIN, "budget clamps up to the 1,200 floor");
    assert.ok(r.tokensUsed <= r.budgetTokens);
    assert.equal(r.notes[0].id, b.id);
    assert.ok(r.log.includes("[!RECALL_LOG"), `recall log carries the tag: ${r.log}`);
    assert.equal(mem.promotePlaybook({ minWeight: 0.4 }).ok, true);
    assert.ok(existsSync(join(dir, "playbook.md")));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("potentials: contrastive capture band, repeat recovery, top-2 recall, verified gate", () => {
  const dir = mktmp();
  try {
    const mem = createArchitectMemory({ env: { TRUNCADOR_ARCHITECT_ARCHIVE: join(dir, "archive.jsonl") } });
    const p1 = mem.capturePotential({ antiPattern: "await fetch without timeout", fixPattern: "AbortSignal.timeout(5000)",
      errorSignature: "fetch-hang", solvedBy: "cloud-solved" });
    assert.ok(p1.weight >= 0.35 && p1.weight <= 0.6, `first-sighting band + cloud boost, got ${p1.weight}`);
    const again = mem.capturePotential({ antiPattern: "unrelated text", fixPattern: "x", errorSignature: "fetch-hang" });
    assert.equal(again.recovered, true, "same errorSignature is a repeat recovery, not a second copy");
    assert.ok(Math.abs(again.weight - (p1.weight + 0.2)) < 1e-9, "+0.20 recovery delta");
    for (let i = 0; i < 4; i += 1) mem.capturePotential({ antiPattern: `anti ${i} filler tokens here`,
      fixPattern: `fix ${i} filler tokens here`, errorSignature: `sig-${i}` });
    const rec = mem.recallPotentials({});
    assert.ok(rec.potentials.length <= 2, "strict top-2 diversity cap");
    assert.ok(rec.tokensUsed <= 100, "recall never spends more than the 100-token cap");
    assert.equal(mem.verifiedPotentials().some((p) => p.id === again.id), true, "recovered pair crosses the 0.65 gate");
    assert.equal(mem.override(again.id).ok, true, "[!LESSON_OVERRIDE] also targets potentials");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- crash-resume step journal ---------------------------------------------------------------------

test("journal: state machine, idempotency dedupe, and crash-resume with active leases", () => {
  const dir = mktmp();
  try {
    const j = createStepJournal({ dir });
    const p1 = j.plan("s1", { id: "step-1", title: "build", idempotencyKey: "k1", leaseScopes: ["lease:web"] });
    assert.equal(p1.ok, true);
    const dedupe = j.plan("s1", { id: "step-1b", idempotencyKey: "k1" });
    assert.equal(dedupe.deduped, true, "same idempotencyKey is the same work");
    assert.equal(dedupe.stepId, "step-1");
    assert.equal(j.plan("s1", { id: "step-1" }).error, "DUPLICATE_STEP");
    assert.equal(j.verify("s1", "step-1", "PASS").error, "BAD_TRANSITION", "planned cannot skip dispatched");
    assert.equal(j.dispatch("s1", "step-1").state, "dispatched");
    assert.deepEqual(j.activeLeases("s1"), ["lease:web"], "dispatched step pins its lease scopes");
    assert.equal(j.verify("s1", "step-1", "PASS").outcome, "PASS");
    assert.deepEqual(j.activeLeases("s1"), [], "verified step releases leases");
    // "Crash": a dispatched step is left behind, then a fresh journal instance resumes.
    j.plan("s1", { id: "step-2", leaseScopes: ["lease:audio"] });
    j.dispatch("s1", "step-2");
    const j2 = createStepJournal({ dir }); // reads the same on-disk journal
    const resume = j2.resume("s1");
    assert.deepEqual(resume.pending.map((s) => s.id), ["step-2"]);
    assert.deepEqual(resume.resumable, ["step-2"], "dispatched-but-unverified may be re-dispatched");
    assert.deepEqual(j2.activeLeases("s1"), ["lease:audio"]);
    assert.equal(j2.verify("s1", "step-2", "FAIL").outcome, "FAIL");
    assert.deepEqual(j2.resume("s1").pending, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- branch + dirty-tree preflight sentinel (live runner, git fixtures) ---------------------------

test("preflight: blocks protected branches, snapshots dirty trees, 424s off-repo", async (t) => {
  await withRunner(t, async ({ post }) => {
    const repo = mktmp();
    try {
      const g = (args) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
      g(["init"]); g(["checkout", "-B", "main"]);
      g(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "init"]);
      const onMain = await post("/session/preflight", { repoRoot: repo });
      assert.equal(onMain.status, 409);
      const blocked = await onMain.json();
      assert.equal(blocked.guard.error, "PROTECTED_BRANCH");
      writeFileSync(join(repo, "dirty.txt"), "x");
      const dirtyOverride = await post("/session/preflight", { repoRoot: repo, allowProtected: true });
      assert.equal(dirtyOverride.status, 409, "allowProtected never permits a dirty protected tree");
      assert.equal((await dirtyOverride.json()).guard.error, "DIRTY_PROTECTED_TREE");
      const snapshot = await (await post("/session/preflight", { repoRoot: repo })).json();
      assert.deepEqual(snapshot.tree.files, ["dirty.txt"], "dirty tree is snapshotted");
      g(["checkout", "-b", "feature/pass2"]);
      const onFeature = await (await post("/session/preflight", { repoRoot: repo })).json();
      assert.equal(onFeature.ok, true); assert.equal(onFeature.guard.branch, "feature/pass2");
      const offRepo = mktmp();
      const unavailable = await post("/session/preflight", { repoRoot: offRepo });
      assert.equal(unavailable.status, 424);
      assert.equal((await unavailable.json()).error, "GIT_UNAVAILABLE");
      rmSync(offRepo, { recursive: true, force: true });
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });
});

// --- Selector Doctor: redacted skeleton + patch prompt ---------------------------------------------

const fakeEl = (tagName, attrs = {}) => ({
  tagName, attributes: { length: Object.keys(attrs).length },
  getAttribute: (name) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
});
const fakeDoc = (hits) => ({ querySelectorAll: (sel) => hits[sel] || [] });

test("selector doctor: skeleton is structural-only — zero chat text escapes", () => {
  const desc = Selectors.describeElement(fakeEl("DIV", { role: "user message", "data-testid": "chat-input",
    "aria-label": "SECRET CHAT TEXT", contenteditable: "true" }));
  assert.equal(desc.role, null, "free-text role values fail the structural token gate");
  assert.equal(desc.testid, "chat-input");
  assert.equal(desc.ariaLabel, true, "aria-label is presence-only, never the value");
  const hits = { "textarea[placeholder]": [fakeEl("TEXTAREA", { placeholder: "SECRET CHAT TEXT" })] };
  const report = Selectors.doctorReport(fakeDoc(hits), "example.com");
  assert.equal(report.profileId, null, "unknown host falls back to generic probes");
  assert.equal(report.checks.find((c) => c.name === "input").status, "ok");
  assert.ok(report.broken.some((b) => b.category === "send"), "missing categories are reported broken");
  const wire = JSON.stringify(report);
  assert.ok(!wire.includes("SECRET CHAT TEXT"), "no attribute value or chat text in the report");
  const prompt = Selectors.buildPatchPrompt(report);
  assert.ok(prompt.startsWith("[!SELECTOR_DOCTOR] site=example.com profile=generic"));
  assert.ok(prompt.includes("redaction boundary"));
});

// --- /arena UCB1 feed + leaderboard, /project/scan, /doctor/repair (live runner) -------------------

test("arena: outcome feed updates UCB1 stats; selection explores untried arms first", async (t) => {
  await withRunner(t, async ({ get, post, base }) => {
    const bad = await post("/arena/run", { role: "nope", model: "m" });
    assert.equal(bad.status, 400);
    assert.deepEqual((await bad.json()).roles, ["workhorse", "verifier", "observer", "audio"]);
    const fresh = await (await post("/arena/run", { role: "workhorse", candidates: ["alpha", "beta"] })).json();
    assert.equal(fresh.selected, "alpha", "untried arms are explored first in candidate order");
    assert.equal((await post("/arena/run", { role: "workhorse", model: "alpha", outcomePass: true, latencyMs: 100 })).status, 200);
    await post("/arena/run", { role: "workhorse", model: "beta", outcomePass: false, latencyMs: 900 });
    const picked = await (await post("/arena/run", { role: "workhorse", candidates: ["alpha", "beta"] })).json();
    assert.equal(picked.selected, "alpha", "the higher pass-rate arm wins");
    const board = await (await get("/arena/leaderboard")).json();
    const row = board.arms.find((a) => a.role === "workhorse" && a.model === "beta");
    assert.equal(row.pulls, 1); assert.equal(row.passRate, 0);
    assert.equal((await fetch(`${base}/arena/leaderboard`, { method: "GET" })).status, 401, "HMAC auth still guards Pass 2 routes");
  });
});

test("scan + repair: stack detection matches cartridges; doctor applies only safe fixes", async (t) => {
  await withRunner(t, async ({ post, dir }) => {
    const repo = mktmp();
    try {
      writeFileSync(join(repo, "package.json"), JSON.stringify({ name: "demo-app", dependencies: { express: "^4", react: "^18" } }));
      writeFileSync(join(repo, "tsconfig.json"), "{}");
      const scan = await (await post("/project/scan", { repoRoot: repo, cartridges: [
        { name: "node-cartridge", stack: "node express" }, { name: "rust-cartridge", stack: "rust" }, { broken: true },
      ] })).json();
      assert.deepEqual(scan.project.stack.sort(), ["node", "react", "typescript"]);
      assert.equal(scan.matchedCartridges.length, 1, "invalid and non-matching cartridges are skipped");
      assert.equal(scan.matchedCartridges[0].name, "node-cartridge");
    } finally { rmSync(repo, { recursive: true, force: true }); }
    // Config dir pre-seeded with an over-permissive secret + stale tmp debris.
    const cfg = join(dir, "config");
    mkdirSync(cfg);
    writeFileSync(join(cfg, "runner.secret"), "shhh"); chmodSync(join(cfg, "runner.secret"), 0o644);
    writeFileSync(join(cfg, "stale.tmp"), "debris");
    const report = await (await post("/doctor/repair", {})).json();
    assert.equal(report.ok, true);
    const byName = Object.fromEntries(report.repairs.map((r) => [r.name, r.status]));
    assert.equal(byName["config-dir:sessions"], "fixed");
    assert.equal(byName["file-mode:runner.secret"], "fixed");
    assert.equal(byName["tmp-debris"], "fixed");
    assert.equal(statSync(join(cfg, "runner.secret")).mode & 0o077, 0, "secret tightened to 0600");
    assert.equal(existsSync(join(cfg, "stale.tmp")), false, "tmp debris swept");
    assert.equal(typeof report.runnerPort.listening, "boolean", "port is probed and reported, never killed");
    assert.equal(statSync(join(cfg, "last-repair.json")).mode & 0o077, 0);
  });
});

test("pass2 routes: recall + archive export answer with redacted shapes; unsigned is 401", async (t) => {
  await withRunner(t, async ({ get, post, base }) => {
    const recall = await (await post("/architect/recall", { query: "audit release" })).json();
    assert.equal(recall.ok, true);
    assert.equal(recall.budgetTokens, RECALL_BUDGET_MIN);
    assert.ok(Array.isArray(recall.notes));
    const exportOut = await (await get("/architect/archive/export")).json();
    assert.equal(exportOut.ok, true); assert.equal(exportOut.count, 0);
    assert.equal((await fetch(`${base}/session/preflight`, { method: "POST", body: "{}" })).status, 401);
  });
});

test("cartridge export: only verified lessons ship, Ed25519-signed and loader-verified", async (t) => {
  await withRunner(t, async ({ post, dir }) => {
    const empty = await post("/architect/cartridge/export", {});
    assert.equal(empty.status, 424);
    assert.equal((await empty.json()).error, "NO_VERIFIED_LESSONS");
    const rec = (id, a, f, s, w) => JSON.stringify({ v: 1, type: "potential", id, at: "2026-01-01T00:00:00.000Z",
      tags: ["net"], antiPattern: a, fixPattern: f, errorSignature: s, weight: w, solvedBy: "cloud-solved" });
    writeFileSync(join(dir, "archive.jsonl"),
      rec("pot-verified", "fetch without timeout hangs the run", "wrap in AbortSignal.timeout(5000)", "hang", 0.8) + "\n"
      + rec("pot-fresh", "regex backtracking on long input", "bounded quantifier", "dos", 0.4) + "\n");
    const out = await (await post("/architect/cartridge/export", { name: "test pack!", stack: "node" })).json();
    assert.equal(out.ok, true); assert.equal(out.file, "truncador-pack.json");
    assert.equal(out.steps, 1, "sub-gate potentials never ship in a cartridge");
    assert.equal(out.pack.name, "test-pack-", "invalid name chars map to '-' per the schema charset");
    const { loadPack } = await import("../runner/cartridge-loader.mjs");
    assert.equal(loadPack(out.pack, { signatureB64: out.signature, publicKey: out.publicKeyPem }).ok, true,
      "the minted keypair verifies through the real cartridge loader");
    assert.equal(loadPack({ ...out.pack, version: "9.9.9" }, { signatureB64: out.signature,
      publicKey: out.publicKeyPem }).ok, false, "a tampered pack fails signature verification");
  });
});

// --- invite --stream + tab orchestrator -------------------------------------------------------------

test("invite: --stream combines the peer invite with a validated StreamSync room link", () => {
  const inv = buildStreamInvite({ token: "tok123", room: "team-room_1" });
  assert.equal(inv.room, "team-room_1");
  assert.ok(inv.link.endsWith("#room=team-room_1"), `link carries the room fragment: ${inv.link}`);
  assert.ok(inv.combined.includes("tok123") && inv.combined.includes(inv.link), "combined = join command + link");
  assert.throws(() => buildStreamInvite({ token: "t", room: "bad room!" }), /invalid --stream room/);
  assert.equal(STREAM_ROOM_RE.test("a#b/c"), false, "no free text is ever interpolated into the URL");
});

test("tabs: rate-limit failover, lease-isolated slots, and Grand Ledger rollover", () => {
  const rollovers = [];
  const orch = Orchestrator.createTabOrchestrator({
    onRollover: (p) => rollovers.push(p), defaults: { maxSlots: 2, domNodeRollover: 100, turnRollover: 3 },
  });
  orch.registerTab(1); orch.registerTab(2);
  assert.equal(orch.snapshot().primaryTabId, 1);
  assert.equal(orch.snapshot().shadowTabId, 2);
  const failover = orch.noteRateLimit(1);
  assert.equal(failover.failedOver, true);
  assert.equal(failover.primaryTabId, 2, "shadow takes the wheel");
  assert.equal(orch.isCooledDown(1), true);
  const s1 = orch.acquireSlot({ provider: "openai", leaseKey: "L1", tabId: 2 });
  assert.equal(s1.ok, true);
  assert.equal(orch.acquireSlot({ provider: "anthropic", leaseKey: "L1" }).error, "LEASE_IN_USE", "one lease backs one slot");
  assert.equal(orch.acquireSlot({ provider: "gemini", leaseKey: "L2" }).ok, true);
  assert.equal(orch.acquireSlot({ provider: "x", leaseKey: "L3" }).error, "SLOT_LIMIT");
  assert.equal(orch.releaseSlot(s1.slot.id).released, 1);
  const dom = orch.noteTurn({ tabId: 2, domNodes: 150 });
  assert.equal(dom.rollover, true); assert.equal(dom.rolloverPayload.reason, "dom-nodes");
  const turns = orch.noteTurn({ tabId: 2, turns: 3 });
  assert.equal(turns.rolloverPayload.reason, "turn-count");
  assert.equal(rollovers.length, 2, "each threshold crossing fires exactly once");
  assert.equal(orch.handle("snapshot").primaryTabId, 2);
  assert.equal(orch.handle("bogus").error, "UNKNOWN_ACTION");
});