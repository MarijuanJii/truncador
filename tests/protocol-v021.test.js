/**
 * Truncador — v0.2.1-dev protocol tests (tests/protocol-v021.test.js)
 *
 * Run with: node --test tests/protocol-v021.test.js
 * Covers merged Prompt+Checkpoint redaction counts, [!CRITIQUE] stances,
 * [!ROADMAP] phased prompts, [!CADENCE:] formatting/clamping, and
 * STEP_CONFIG closed-enum validation.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const P = req("../extension/protocol.js");
const redactor = req("../extension/redactor.js");

// --- Merged Prompt + Checkpoint redaction --------------------------------------

test("merged prompt+checkpoint redacts secrets from BOTH sections once", () => {
  const prompt = "Refactor auth with key sk-proj-abcdefghijklmnop1234 please";
  const checkpoint = "Fixed ghp_abcdefghijklmnopqrstuvwxyz in CI, see /home/tye/app";
  const merged = P.mergePromptCheckpoint(prompt, checkpoint);
  const r = redactor.redact(merged);
  assert.ok(r.matchedRules.includes("openai-key"));
  assert.ok(r.matchedRules.includes("github-pat"));
  assert.ok(r.matchedRules.includes("home-dir-user"));
  assert.equal(r.redactionCount, 3);
  assert.ok(!r.redactedText.includes("sk-proj-abc"));
  assert.ok(!r.redactedText.includes("ghp_abc"));
  assert.ok(!r.redactedText.includes("/home/tye"));
});

test("merged payload with clean text reports zero redactions", () => {
  const merged = P.mergePromptCheckpoint("Ship the feature.", "All tests green.");
  const r = redactor.redact(merged);
  assert.equal(r.redactionCount, 0);
  assert.deepEqual(r.matchedRules, []);
});

test("mergePromptCheckpoint keeps checkpoint fence-safe with nested backticks", () => {
  const merged = P.mergePromptCheckpoint("p", "code ```js\nx=1\n``` done");
  assert.ok(merged.includes("````markdown")); // 4-backtick fence beats inner run of 3
  assert.ok(P.unwrapSafeMarkdownFence(merged.split("--- CHECKPOINT ---\n")[1]) === "code ```js\nx=1\n``` done");
});

// --- [!CRITIQUE] stances ---------------------------------------------------------

test("formatCritique() emits canonical tags for all three stances", () => {
  assert.equal(P.formatCritique("Supportive Hardening"), "[!CRITIQUE: stance=Supportive Hardening]");
  assert.equal(P.formatCritique("Balanced Critic"), "[!CRITIQUE: stance=Balanced Critic]");
  assert.equal(P.formatCritique("Devil's Advocate"), "[!CRITIQUE: stance=Devil's Advocate]");
});

test("formatCritique() is case-insensitive but rejects unknown stances", () => {
  assert.equal(P.formatCritique("balanced critic"), "[!CRITIQUE: stance=Balanced Critic]");
  assert.throws(() => P.formatCritique("Snarky Mode"), /Unknown critique stance/);
  assert.throws(() => P.formatCritique(""), /Unknown critique stance/);
});

test("parseCritiqueStance() round-trips formatCritique() output", () => {
  for (const stance of P.CRITIQUE_STANCES) {
    assert.equal(P.parseCritiqueStance(P.formatCritique(stance)), stance);
  }
  assert.equal(P.parseCritiqueStance("no tag here"), null);
});

test("buildCritiqueDirective() validates stance before emitting instruction", () => {
  const d = P.buildCritiqueDirective("Devil's Advocate");
  assert.ok(d.startsWith("[!CRITIQUE: stance=Devil's Advocate]\n"));
  assert.ok(d.includes("concrete risks and gaps"));
  assert.throws(() => P.buildCritiqueDirective("Nope"), /Unknown critique stance/);
});

// --- [!ROADMAP] -------------------------------------------------------------------

test("buildRoadmapPrompt() emits all four phases in order", () => {
  const out = P.buildRoadmapPrompt("Launch v1");
  assert.ok(out.startsWith("[!ROADMAP]\n"));
  assert.ok(out.includes("Goal: Launch v1"));
  let cursor = 0;
  for (const phase of P.ROADMAP_PHASES) {
    const at = out.indexOf(phase, cursor);
    assert.ok(at !== -1, `missing phase: ${phase}`);
    cursor = at + phase.length;
  }
  assert.equal(P.ROADMAP_PHASES.length, 4);
});

test("buildRoadmapPrompt() works without a goal", () => {
  const out = P.buildRoadmapPrompt();
  assert.ok(!out.includes("Goal:"));
  assert.ok(out.includes("[!ROADMAP]"));
});

// --- [!CADENCE:] Working Style Card ------------------------------------------------

test("formatCadence() renders the canonical block and clamps to <=90 tokens", () => {
  const card = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
  const out = P.formatCadence(card);
  assert.ok(out.startsWith("[!CADENCE:]\nWorking style: "));
  const body = out.slice("[!CADENCE:]\nWorking style: ".length);
  assert.equal(P.countTokens(body), P.CADENCE_MAX_TOKENS);
  assert.equal(P.CADENCE_MAX_TOKENS, 90);
});

test("formatCadence() returns empty string for blank cards", () => {
  assert.equal(P.formatCadence(""), "");
  assert.equal(P.formatCadence(null), "");
  assert.equal(P.formatCadence("   "), "");
});

test("clampCadence() preserves word order and custom caps", () => {
  assert.equal(P.clampCadence("a b c d e"), "a b c d e");
  assert.equal(P.clampCadence("a b c d e", 2), "a b");
});

test("countTokens() ignores extra whitespace", () => {
  assert.equal(P.countTokens("  terse   diffs\n test-first "), 3);
  assert.equal(P.countTokens(""), 0);
});

// --- STEP_CONFIG closed-enum validation ---------------------------------------------

test("canonicalAxisValue() normalizes case and separators", () => {
  assert.equal(P.canonicalAxisValue("persona", "architect"), "Architect");
  assert.equal(P.canonicalAxisValue("mod", "pragmatic-ship"), "Pragmatic_Ship");
  assert.equal(P.canonicalAxisValue("mod", "CREATIVE LATERAL"), "Creative_Lateral");
  assert.equal(P.canonicalAxisValue("depth", "exhaustive"), "Exhaustive");
  assert.equal(P.canonicalAxisValue("persona", "Wizard"), null);
  assert.equal(P.canonicalAxisValue("bogus", "Architect"), null);
});

test("validateStepAxes() accepts valid maps and reports bad values", () => {
  const ok = P.validateStepAxes({
    persona: { value: "reviewer", locked: true },
    mod: { value: "Terse" },
    depth: { value: "Deep" },
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.axes.persona, { value: "Reviewer", locked: true });

  const bad = P.validateStepAxes({ persona: { value: "Wizard" }, mod: { value: "Loud" } });
  assert.equal(bad.valid, false);
  assert.deepEqual(bad.errors, ["persona=Wizard", "mod=Loud"]);
});

test("validateStepAxes() skips axes with no value", () => {
  const r = P.validateStepAxes({ persona: { value: "", locked: false }, mod: { value: "Standard" } });
  assert.equal(r.valid, true);
  assert.deepEqual(Object.keys(r.axes), ["mod"]);
});

test("STEP_CONFIG parse/format round-trip keeps locks", () => {
  const axes = P.parseStepConfig("[!STEP_CONFIG: persona=Architect! mod=Terse depth=Deep]");
  assert.deepEqual(axes.persona, { value: "Architect", locked: true });
  assert.equal(P.formatStepConfig(axes), "[!STEP_CONFIG: persona=Architect! mod=Terse depth=Deep]");
});

test("mergeStepConfig() never overrides a locked axis", () => {
  const base = P.parseStepConfig("[!STEP_CONFIG: persona=Teacher! mod=Standard]");
  const incoming = P.parseStepConfig("[!STEP_CONFIG: persona=Workhorse mod=Terse!]");
  const merged = P.mergeStepConfig(base, incoming);
  assert.deepEqual(merged.persona, { value: "Teacher", locked: true });
  assert.deepEqual(merged.mod, { value: "Terse", locked: true });
});

test("protocol VERSION matches manifest version", () => {
  const manifest = req("../extension/manifest.json");
  assert.equal(P.VERSION, manifest.version);
  assert.equal(P.VERSION, "0.2.1-dev");
});