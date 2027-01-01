/**
 * Truncador — v0.7.1 human-audit micro-pass tests (tests/micro-pass.test.js)
 *
 * Run with: node --test tests/micro-pass.test.js
 * Covers the audit-budget sentinel and the [!MICRO_PASS] wire directive:
 *   - runner/sentinel-gate.mjs checkDiffBudget(): DIFF_BUDGET_EXCEEDED shape,
 *     maxDiffLines=0 bypass, env resolution (TRUNCADOR_MAX_DIFF_LINES / FILES).
 *   - extension/protocol.js MICRO_PASS TAGS registration, formatMicroPass /
 *     parseMicroPass round-trips (bare tag + max_lines/max_files), and the
 *     formatMicroPassPlan Pass 1/N slicing directive.
 *   - runner/diff-critic.mjs per-file Human-Audit Intent Summaries.
 *   - extension/popup-pro.js Safe Modular Refactor macro auto-attaches
 *     { maxLines: 400, maxFiles: 4 } and only that macro does.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
req("../extension/popup-pro.js"); // IIFE registers globalThis.TruncadorPopupPro (no DOM at load)
const { _PIPELINE_MACROS } = globalThis.TruncadorPopupPro;
const P = req("../extension/protocol.js");

// --- Sentinel: DIFF_BUDGET_EXCEEDED ----------------------------------------------------------

test("checkDiffBudget returns null when the diff fits the budget", async () => {
  const { checkDiffBudget } = await import("../runner/sentinel-gate.mjs");
  const w = checkDiffBudget({ added: 120, removed: 80, fileCount: 3 }, { maxDiffLines: 400, maxDiffFiles: 5 });
  assert.equal(w, null, "300 changed lines across 3 files is one audit pass");
});

test("checkDiffBudget emits a structured DIFF_BUDGET_EXCEEDED with exact counts and a split plan", async () => {
  const { checkDiffBudget } = await import("../runner/sentinel-gate.mjs");
  const w = checkDiffBudget({ added: 900, removed: 300, fileCount: 12 }, { maxDiffLines: 400, maxDiffFiles: 5 });
  assert.ok(w, "over-budget diff must warn");
  assert.equal(w.type, "DIFF_BUDGET_EXCEEDED");
  assert.equal(w.added, 900);
  assert.equal(w.removed, 300);
  assert.equal(w.changedLines, 1200);
  assert.equal(w.fileCount, 12);
  assert.equal(w.maxDiffLines, 400);
  assert.equal(w.maxDiffFiles, 5);
  assert.equal(w.recommendedPasses, Math.ceil(1200 / 400), "line pressure drives the pass count");
  assert.match(w.recommendation, /\[!MICRO_PASS\]/, "recommendation cites the micro-pass directive");
});

test("checkDiffBudget fires on file-count pressure alone", async () => {
  const { checkDiffBudget } = await import("../runner/sentinel-gate.mjs");
  const w = checkDiffBudget({ added: 10, removed: 5, fileCount: 6 }, { maxDiffLines: 400, maxDiffFiles: 5 });
  assert.ok(w);
  assert.equal(w.changedLines, 15);
  assert.equal(w.recommendedPasses, Math.ceil(6 / 5));
});

test("maxDiffLines=0 disables the gate entirely (opt-out for trusted operators)", async () => {
  const { checkDiffBudget } = await import("../runner/sentinel-gate.mjs");
  assert.equal(checkDiffBudget({ added: 9999, removed: 9999, fileCount: 99 }, { maxDiffLines: 0, maxDiffFiles: 5 }), null);
});

test("diffBudgetFromEnv reads TRUNCADOR_MAX_DIFF_LINES / TRUNCADOR_MAX_DIFF_FILES with defaults", async () => {
  const { diffBudgetFromEnv, DEFAULT_MAX_DIFF_LINES, DEFAULT_MAX_DIFF_FILES } = await import("../runner/sentinel-gate.mjs");
  assert.deepEqual(diffBudgetFromEnv({}), { maxDiffLines: DEFAULT_MAX_DIFF_LINES, maxDiffFiles: DEFAULT_MAX_DIFF_FILES });
  assert.equal(DEFAULT_MAX_DIFF_LINES, 400);
  assert.equal(DEFAULT_MAX_DIFF_FILES, 5);
  assert.deepEqual(diffBudgetFromEnv({ TRUNCADOR_MAX_DIFF_LINES: "0" }), { maxDiffLines: 0, maxDiffFiles: 5 }, "explicit 0 survives as the opt-out");
  assert.deepEqual(diffBudgetFromEnv({ TRUNCADOR_MAX_DIFF_LINES: "120", TRUNCADOR_MAX_DIFF_FILES: "3" }), { maxDiffLines: 120, maxDiffFiles: 3 });
  assert.equal(diffBudgetFromEnv({ TRUNCADOR_MAX_DIFF_LINES: "nonsense" }).maxDiffLines, DEFAULT_MAX_DIFF_LINES);
});

// --- Protocol: [!MICRO_PASS] wire directive ---------------------------------------------------

test("MICRO_PASS is registered as a colon tag", () => {
  const tag = P.TAGS.find((t) => t.name === "MICRO_PASS");
  assert.ok(tag, "MICRO_PASS must be in TAGS");
  assert.equal(tag.colon, true);
  assert.equal(P.tagFor("MICRO_PASS"), "[!MICRO_PASS:]");
});

test("formatMicroPass renders bare and parameterized canonical forms", () => {
  assert.equal(P.formatMicroPass(), "[!MICRO_PASS]");
  assert.equal(P.formatMicroPass({}), "[!MICRO_PASS]");
  assert.equal(P.formatMicroPass({ maxLines: 400, maxFiles: 4 }), "[!MICRO_PASS: max_lines=400, max_files=4]");
  assert.equal(P.formatMicroPass({ maxLines: 250 }), "[!MICRO_PASS: max_lines=250]");
});

test("parseMicroPass validates bare and parameterized tags, defaults when absent", () => {
  assert.deepEqual(P.parseMicroPass("refactor now [!MICRO_PASS]"), { maxLines: 400, maxFiles: 5 });
  assert.deepEqual(P.parseMicroPass("[!MICRO_PASS: max_lines=400, max_files=4]"), { maxLines: 400, maxFiles: 4 });
  assert.deepEqual(P.parseMicroPass("[!MICRO_PASS: max_files=2]"), { maxLines: 400, maxFiles: 2 }, "missing keys fall back to defaults");
  assert.equal(P.parseMicroPass("no directive here"), null);
  assert.equal(P.parseMicroPass(null), null);
});

test("formatMicroPass/parseMicroPass round-trip keeps the budget", () => {
  const wire = P.formatMicroPass({ maxLines: 300, maxFiles: 3 });
  assert.deepEqual(P.parseMicroPass(wire), { maxLines: 300, maxFiles: 3 });
});

test("formatMicroPassPlan carries the directive plus the Pass 1/N slicing rule", () => {
  const plan = P.formatMicroPassPlan({ maxLines: 400, maxFiles: 4 });
  assert.ok(plan.startsWith("[!MICRO_PASS: max_lines=400, max_files=4]"), "directive leads the block");
  assert.match(plan, /Pass 1\/N/, "plan numbers the micro-steps");
  assert.match(plan, /<=3 deliverables/, "each pass stays small enough to audit by hand");
  assert.match(plan, /intent summary/, "every changed file gets a plain-English line");
});

// --- Diff critic: Human-Audit Intent Summary --------------------------------------------------

test("criticOnlyDiff adds one plain-English intent line per shown file", async () => {
  const { criticOnlyDiff } = await import("../runner/diff-critic.mjs");
  const raw = [
    "diff --git a/src/a.js b/src/a.js",
    "--- a/src/a.js",
    "+++ b/src/a.js",
    "+new line one",
    "+new line two",
    "-old line",
    "diff --git a/lib/b.mjs b/lib/b.mjs",
    "--- a/lib/b.mjs",
    "+++ b/lib/b.mjs",
    "-stale export",
  ].join("\n");
  const out = criticOnlyDiff(raw);
  assert.equal(out.intentSummaries.length, out.files.length);
  assert.match(out.intentSummaries[0], /^src\/a\.js: net \+1 \(mostly additions\)/);
  assert.match(out.intentSummaries[1], /^lib\/b\.mjs: net -1 \(mostly removals\)/);
  for (const s of out.intentSummaries) assert.ok(s.endsWith("."), "each summary is one complete sentence");
});

test("intent summaries survive the balanced-edit case", async () => {
  const { criticOnlyDiff } = await import("../runner/diff-critic.mjs");
  const raw = [
    "diff --git a/x.js b/x.js",
    "--- a/x.js",
    "+++ b/x.js",
    "+one",
    "-one",
  ].join("\n");
  const out = criticOnlyDiff(raw);
  assert.match(out.intentSummaries[0], /balanced edits/);
});

// --- Safe Modular Refactor macro auto-attach --------------------------------------------------

test("Safe Modular Refactor macro auto-attaches [!MICRO_PASS: max_lines=400, max_files=4]", () => {
  const combo = _PIPELINE_MACROS.macroSafeRefactor;
  assert.deepEqual(combo.microPass, { maxLines: 400, maxFiles: 4 });
  assert.equal(P.formatMicroPass(combo.microPass), "[!MICRO_PASS: max_lines=400, max_files=4]");
});

test("only the refactor macro carries a micro-pass budget; others stay single-pass", () => {
  for (const [key, combo] of Object.entries(_PIPELINE_MACROS)) {
    if (key === "macroSafeRefactor") continue;
    assert.equal(combo.microPass, undefined, `${key} must not force a micro-pass`);
  }
});