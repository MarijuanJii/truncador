/**
 * Truncador — v0.6.2 runner module tests (tests/v062-runner-modules.test.mjs)
 *
 * Run with: node --test tests/v062-runner-modules.test.mjs
 * Covers the five new runner modules: context-budget (chunk tiers, [!ENV_BUDGET],
 * pre-mortem/goal anchors, 60% handoff, signature skeleton), grammar-schemas
 * (response_format payloads, GBNF compile, schema validation), notification-bay
 * (ring buffer, redaction, runner-event tee, done/unread), cross-notes
 * (CROSS_NOTE parsing, BM25 dedup ≥0.70 → +0.15 weight bump, bucket sorting)
 * and git-isolation (branch/worktree isolation, checkpoint refs, rollback —
 * exercised against a throwaway git repo in the system temp dir).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  CHUNK_TIERS, HANDOFF_FILL_RATIO, readChunkLines, envBudgetBlock, THREAT_MODEL_GATE,
  preMortemInvariants, goalAnchors, freshContextHandoff, signatureSkeleton,
} from "../runner/context-budget.mjs";
import {
  DISTILLER_SCHEMA, SCRIBE_SCHEMA, INTERNAL_SCHEMAS, responseFormat,
  compileGrammar, validateAgainstSchema,
} from "../runner/grammar-schemas.mjs";
import { BAY_MAX_EVENTS, redactedTitle, summarizeRunnerEvent, createNotificationBay } from "../runner/notification-bay.mjs";
import {
  parseCrossNotes, sortBuckets, routeCrossNote, routeTranscript,
  BM25_DEDUP_THRESHOLD, DEDUP_WEIGHT_DELTA,
} from "../runner/cross-notes.mjs";
import { safeBranchName, checkpointRef, createGitIsolation } from "../runner/git-isolation.mjs";

const pexec = promisify(execFile);

// --- context-budget ---------------------------------------------------------------------------

test("readChunkLines scales by hardware tier and squeezes as context fills", () => {
  assert.equal(CHUNK_TIERS.low, 150);
  assert.equal(CHUNK_TIERS.mid, 250);
  assert.ok(CHUNK_TIERS.high >= 1000);
  assert.equal(readChunkLines("low", 0), 150);
  assert.equal(readChunkLines("mid", 0), 250);
  assert.equal(readChunkLines("high", 0), 1000);
  assert.equal(readChunkLines("bogus", 0), CHUNK_TIERS.mid); // unknown tier → mid
  assert.equal(readChunkLines("mid", 0.4), Math.round(250 * 0.75)); // ≥40% fill
  assert.equal(readChunkLines("high", HANDOFF_FILL_RATIO), 500); // ≥60% → halve
  assert.equal(readChunkLines("low", 0.9), 75);
});

test("envBudgetBlock emits the dynamic [!ENV_BUDGET] contract with overrides", () => {
  const block = envBudgetBlock({ tier: "high" });
  assert.ok(block.startsWith("[!ENV_BUDGET]\n"));
  assert.ok(block.endsWith("\n[!/ENV_BUDGET]"));
  assert.ok(block.includes("readChunkLines=1000"));
  assert.ok(block.includes("subagentBatchCap=2")); // high tier batches two
  assert.ok(block.includes("commandOutputCap=4000"));
  assert.ok(block.includes("scratchpadExternalize=true"));
  assert.ok(block.includes("editPatchMode=unified-diff"));
  const low = envBudgetBlock({ tier: "low", subagentBatchCap: 3, editPatchMode: "whole-file" });
  assert.ok(low.includes("subagentBatchCap=3"));
  assert.ok(low.includes("editPatchMode=whole-file"));
});

test("preMortemInvariants + goalAnchors render directive blocks (threat-model gate always injected)", () => {
  const empty = preMortemInvariants([]); // v0.6.2: gate rides even with zero invariants
  assert.ok(empty.includes(THREAT_MODEL_GATE));
  assert.ok(empty.startsWith("[!PRE_MORTEM]\n"));
  const pm = preMortemInvariants(["audit stays clean", "x".repeat(200)]);
  assert.ok(pm.startsWith("[!PRE_MORTEM]\n"));
  assert.ok(pm.includes("- audit stays clean"));
  assert.ok(pm.endsWith("[!/PRE_MORTEM]"));
  assert.ok(pm.split("\n").every((l) => l.length <= 170)); // 160-char invariant cap + "- "
  assert.equal(goalAnchors(""), "");
  assert.ok(goalAnchors("ship v0.6.2").includes("GOAL ANCHOR"));
  assert.ok(goalAnchors("ship v0.6.2", "mid").includes("MID-RUN RE-ANCHOR"));
});

test("freshContextHandoff trips at exactly 60% fill; signatureSkeleton keeps structure only", () => {
  assert.equal(freshContextHandoff(600, 1000), true); // 0.6 boundary is inclusive
  assert.equal(freshContextHandoff(599, 1000), false);
  assert.equal(freshContextHandoff(5, 0), false); // no window → never hand off
  const skel = signatureSkeleton([
    "import { x } from \"./x.js\";",
    "// a comment",
    "/* block",
    "function hidden() {}",
    "*/",
    "export function build(a, b) {",
    "  return a + b;",
    "}",
    "const run = async () => 1;",
  ].join("\n"));
  assert.ok(skel.includes("import { x }"));
  assert.ok(skel.includes("export function build(a, b)"));
  assert.ok(skel.includes("const run = async () => 1;"));
  assert.ok(!skel.includes("return a + b")); // bodies dropped
  assert.ok(!skel.includes("hidden")); // block-commented code dropped
});

// --- grammar-schemas ---------------------------------------------------------------------------

test("responseFormat wraps internal schemas for llama-server and rejects unknown names", () => {
  const fmt = responseFormat("distiller");
  assert.equal(fmt.type, "json_schema");
  assert.equal(fmt.json_schema.name, "distiller");
  assert.equal(fmt.json_schema.strict, true);
  assert.equal(fmt.json_schema.schema, DISTILLER_SCHEMA);
  assert.deepEqual(Object.keys(INTERNAL_SCHEMAS).sort(), ["distiller", "scribe"]);
  assert.equal(responseFormat("scribe").json_schema.schema, SCRIBE_SCHEMA);
  assert.throws(() => responseFormat("nope"), /unknown internal schema/);
});

test("compileGrammar renders a flat-object GBNF fragment and refuses non-flat schemas", () => {
  const gbnf = compileGrammar(DISTILLER_SCHEMA);
  assert.ok(gbnf.startsWith("root := ws \"{\""));
  assert.ok(gbnf.includes("ws := [ \\t\\n]*"));
  assert.ok(gbnf.includes("gstring :="));
  assert.ok(gbnf.includes("summary := gstring"));
  assert.ok(gbnf.includes("item_tags")); // array property → item rule
  const scribe = compileGrammar(SCRIBE_SCHEMA);
  assert.ok(scribe.includes("verdict := gstring"));
  assert.ok(scribe.includes("confidence := gnumber"));
  assert.throws(() => compileGrammar(null), /flat object schema/);
  assert.throws(() => compileGrammar({ type: "array" }), /flat object schema/);
});

test("validateAgainstSchema checks required fields, types, enums and extras", () => {
  const good = validateAgainstSchema("scribe", { verdict: "pass", confidence: 0.9, evidence: "tests green" });
  assert.deepEqual(good, { ok: true, errors: [] });
  const missing = validateAgainstSchema("scribe", { verdict: "pass" });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.some((e) => e.includes("confidence")));
  const badEnum = validateAgainstSchema("scribe", { verdict: "maybe", confidence: 1, evidence: "" });
  assert.ok(badEnum.errors.some((e) => e.includes("not in enum")));
  const extra = validateAgainstSchema("distiller", { summary: "s", tags: ["a"], bogus: 1 });
  assert.ok(extra.errors.some((e) => e.includes("unexpected field")));
  assert.equal(validateAgainstSchema("nope", {}).ok, false);
});

// --- notification-bay ---------------------------------------------------------------------------

test("redactedTitle strips paths, emails and secrets, capped at 180 chars", () => {
  const t = redactedTitle("build failed in /home/tye/proj for dev@x.io key=sk-abc123");
  assert.ok(!t.includes("/home/"));
  assert.ok(t.includes("<path>"));
  assert.ok(t.includes("<email>"));
  assert.ok(t.includes("<redacted>"));
  assert.equal(redactedTitle("y".repeat(400)).length, 180);
});

test("summarizeRunnerEvent tees sentinel PASS/halt and Architect escalations only", () => {
  const pass = summarizeRunnerEvent({ type: "sentinel", status: "PASS", stepId: "build", tokens: 12 });
  assert.equal(pass.kind, "sentinel");
  assert.ok(pass.title.includes("pass"));
  const halt = summarizeRunnerEvent({ type: "sentinel", status: "FAIL", stepId: "test" });
  assert.ok(halt.title.includes("halt"));
  const esc = summarizeRunnerEvent({ type: "architect", status: "ESCALATION_REQUIRED", stepId: "plan" });
  assert.equal(esc.kind, "escalation");
  assert.ok(summarizeRunnerEvent({ type: "sentinel", status: "PASS" })); // PASS without stepId still tees
  assert.equal(summarizeRunnerEvent({ type: "other" }), null); // unknown types ignored
  assert.equal(summarizeRunnerEvent(null), null);
});

test("bay ring: chronological list, unread count, markDone and the 200-event cap", () => {
  const bay = createNotificationBay();
  bay.record("milestone", "25% done");
  bay.record("permission", "allow rm?", "", { actions: [{ id: "approve" }] });
  bay.record("bogus-kind", "falls back to milestone");
  assert.equal(bay.list().length, 3);
  assert.equal(bay.list()[0].title, "falls back to milestone"); // newest first
  assert.equal(bay.list()[0].kind, "milestone");
  assert.equal(bay.unreadCount(), 3);
  const done = bay.markDone(2, ["approve"]);
  assert.equal(done.done, true);
  assert.equal(done.actions[0].state, "resolved");
  assert.equal(bay.unreadCount(), 2);
  assert.equal(bay.markDone(999), null);
  assert.equal(bay.list(1).length, 2); // since-filter: ids > 1
  for (let i = 0; i < BAY_MAX_EVENTS + 50; i++) bay.record("milestone", `ev ${i}`);
  assert.equal(bay.list().length, BAY_MAX_EVENTS);
  // 3 initial + 250 evs = 253 recorded → oldest 53 dropped (m/p/b + ev 0..49) → oldest kept is ev 50
  assert.ok(bay.list()[bay.list().length - 1].title.includes("ev 50"));
});

// --- cross-notes ---------------------------------------------------------------------------

test("parseCrossNotes extracts fields, defaults buckets and skips note-less noise", () => {
  const notes = parseCrossNotes(
    'pre [!CROSS_NOTE: project="deck", bucket="fix", tags="net, ui", note="add gate"] mid ' +
    '[!CROSS_NOTE: project="x", bucket="weird", note="default bucket"] [!CROSS_NOTE: project="y"] post',
  );
  assert.equal(notes.length, 2);
  assert.deepEqual(notes[0], { project: "deck", bucket: "fix", tags: ["net", "ui"], note: "add gate" });
  assert.equal(notes[1].bucket, "next"); // unknown bucket → next
});

test("sortBuckets orders fix → next → polish stably", () => {
  const sorted = sortBuckets([{ bucket: "polish" }, { bucket: "next" }, { bucket: "fix" }, { bucket: "fix" }]);
  assert.deepEqual(sorted.map((n) => n.bucket), ["fix", "fix", "next", "polish"]);
});

test("routeCrossNote dedups near-identical notes (≥0.70 → +0.15 weight bump, no duplicate)", () => {
  const text = "add loopback origin gate for deck cockpit so popup can fetch the bay ring";
  let overridden = null;
  let appended = 0;
  const memory = {
    recall: () => [{ id: "n7", text }],
    appendNote: () => { appended++; },
    override: (id, d) => { overridden = [id, d]; },
  };
  const res = routeCrossNote({ project: "p", bucket: "fix", tags: [], note: text }, { memory });
  assert.equal(res.action, "deduped");
  assert.ok(res.similarity >= BM25_DEDUP_THRESHOLD);
  assert.deepEqual(overridden, ["n7", DEDUP_WEIGHT_DELTA]);
  assert.equal(appended, 0); // reinforcement, never a duplicate entry
});

test("routeCrossNote stores unrelated notes and survives a missing memory seam", () => {
  let stored = null;
  const memory = {
    recall: () => [{ id: "n1", text: "compress gguf quantization cache eviction policy for slow disks" }],
    appendNote: (t, m) => { stored = [t, m]; },
    override: () => {},
  };
  const cross = { project: "deck", bucket: "polish", tags: ["ui"], note: "rework theme palette fonts in popup drawer" };
  const res = routeCrossNote(cross, { memory });
  assert.equal(res.action, "stored");
  assert.ok(stored[0].includes("[CROSS_NOTE→deck]"));
  assert.equal(stored[1].bucket, "polish");
  const bare = routeCrossNote(cross, {}); // no recall/appendNote → still stored, no throw
  assert.equal(bare.action, "stored");
});

test("routeTranscript returns per-note results in fix → next → polish order", () => {
  const transcript = [
    '[!CROSS_NOTE: project="a", bucket="polish", note="shiny tooltips"]',
    '[!CROSS_NOTE: project="a", bucket="next", note="later refactor"]',
    '[!CROSS_NOTE: project="a", bucket="fix", note="crash on empty repo"]',
  ].join("\n");
  const results = routeTranscript(transcript, { memory: {} });
  assert.deepEqual(results.map((r) => r.bucket), ["fix", "next", "polish"]);
  assert.equal(results.length, 3);
});

// --- git-isolation (throwaway repo) -------------------------------------------------------------------

test("safeBranchName / checkpointRef sanitize into git-safe namespaced refs", () => {
  assert.equal(safeBranchName("Run #7!!"), "truncador/run-run-7");
  assert.equal(safeBranchName(""), "truncador/run-run");
  assert.equal(checkpointRef("build step 2"), "refs/truncador/checkpoint/build-step-2");
  assert.equal(checkpointRef(""), "refs/truncador/checkpoint/step");
});

test("git-isolation degrades gracefully outside a repo or when disabled", async () => {
  const plain = await mkdtemp(join(tmpdir(), "truncador-plain-"));
  try {
    const iso = createGitIsolation({ repoRoot: plain });
    assert.equal(await iso.isRepo(), false);
    assert.deepEqual(await iso.isolateRun("r1"), { branch: null, cwd: plain, created: false });
    assert.equal(await iso.checkpoint("s1"), null);
    assert.equal(await iso.rollbackTo("s1"), false);
    assert.deepEqual(await iso.listCheckpoints(), []);
  } finally { await rm(plain, { recursive: true, force: true }); }
});

test("isolateRun + checkpoint + rollback protect the trunk in a real repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-git-"));
  try {
    await pexec("git", ["init", "-q", "-b", "main"], { cwd: dir });
    await pexec("git", ["config", "user.email", "t@t"], { cwd: dir });
    await pexec("git", ["config", "user.name", "T"], { cwd: dir });
    await writeFile(join(dir, "a.txt"), "v1\n");
    await pexec("git", ["add", "-A"], { cwd: dir });
    await pexec("git", ["commit", "-qm", "init"], { cwd: dir });
    const iso = createGitIsolation({ repoRoot: dir, worktreeBase: join(dir, ".worktrees") });
    assert.equal(await iso.isRepo(), true);
    const run = await iso.isolateRun("Run #7!!");
    assert.equal(run.branch, "truncador/run-run-7");
    assert.equal(run.created, true);
    const again = await iso.isolateRun("Run #7!!");
    assert.equal(again.created, false); // branch reuse, no second creation
    const wt = await iso.isolateRun("Run #7!!", "HEAD", { worktree: true });
    assert.ok(wt.cwd.startsWith(join(dir, ".worktrees")));
    assert.equal(await iso.checkpoint("step-1"), "refs/truncador/checkpoint/step-1");
    await writeFile(join(dir, "a.txt"), "v2\n"); // dirty the trunk after the checkpoint
    await pexec("git", ["add", "-A"], { cwd: dir });
    await pexec("git", ["commit", "-qm", "dirty"], { cwd: dir });
    assert.equal(await iso.rollbackTo("step-1"), true);
    assert.equal((await readFile(join(dir, "a.txt"), "utf8")).trim(), "v1"); // rolled back
    const cps = await iso.listCheckpoints();
    assert.deepEqual(cps.map((c) => c.stepId), ["step-1"]);
    assert.match(cps[0].sha, /^[0-9a-f]{7,40}$/);
    assert.equal(await iso.rollbackTo("ghost"), false); // unknown checkpoint
    assert.equal(await iso.cleanupRun("Run #7!!"), true); // worktree + branch removed
    const disabled = createGitIsolation({ repoRoot: dir, enabled: false });
    assert.equal(await disabled.checkpoint("s"), null);
  } finally { await rm(dir, { recursive: true, force: true }); }
});