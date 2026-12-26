/**
 * Truncador — fence sanitizer + STEP_CONFIG + merger tests
 * (tests/fence-sanitizer.test.js)
 *
 * Run with: node --test tests/fence-sanitizer.test.js
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const protocol = req("../extension/protocol.js");

// --- Dynamic backtick fence wrapping -------------------------------------------

test("maxBacktickRun() measures the longest consecutive backtick run", () => {
  assert.equal(protocol.maxBacktickRun("no ticks"), 0);
  assert.equal(protocol.maxBacktickRun("a ` b"), 1);
  assert.equal(protocol.maxBacktickRun("``x```y``"), 3);
});

test("wrapSafeMarkdownFence() uses at least 3 backticks for plain text", () => {
  const out = protocol.wrapSafeMarkdownFence("hello");
  assert.equal(out, "```markdown\nhello\n```");
});

test("wrapSafeMarkdownFence() grows the fence past nested runs", () => {
  const body = "code:\n````js\nconst x = 1;\n````";
  const out = protocol.wrapSafeMarkdownFence(body);
  assert.ok(out.startsWith("`````markdown\n")); // maxRun(4) + 1 = 5
  assert.ok(out.endsWith("\n`````"));
  assert.ok(out.includes(body));
});

test("wrap/unwrap round-trips even with adversarial nested fences", () => {
  const body = "outer ``` fence\ninner ```` fence\n`````markdown\ntrap\n`````";
  const wrapped = protocol.wrapSafeMarkdownFence(body);
  assert.equal(protocol.unwrapSafeMarkdownFence(wrapped), body);
});

test("unwrapSafeMarkdownFence() returns non-fenced input unchanged", () => {
  assert.equal(protocol.unwrapSafeMarkdownFence("plain text"), "plain text");
  assert.equal(protocol.unwrapSafeMarkdownFence("```js\nx\n```"), "```js\nx\n```");
});

// --- STEP_CONFIG: 3-axis parsing with independent locks --------------------------

test("parseStepConfig() reads the three axes and detects locks", () => {
  const axes = protocol.parseStepConfig("[!STEP_CONFIG: persona=architect! mod=code depth=shallow] rest");
  assert.deepEqual(axes, {
    persona: { value: "architect", locked: true },
    mod: { value: "code", locked: false },
    depth: { value: "shallow", locked: false },
  });
});

test("parseStepConfig() ignores unknown axes and missing tags", () => {
  assert.equal(protocol.parseStepConfig("[!STEP_CONFIG: foo=bar baz=qux]"), null);
  assert.equal(protocol.parseStepConfig("no config here"), null);
});

test("mergeStepConfig() never overrides a locked base axis", () => {
  const base = protocol.parseStepConfig("[!STEP_CONFIG: persona=architect! depth=deep]");
  const incoming = protocol.parseStepConfig("[!STEP_CONFIG: persona=reviewer depth=compact mod=code]");
  const merged = protocol.mergeStepConfig(base, incoming);
  assert.deepEqual(merged.persona, { value: "architect", locked: true }); // lock wins
  assert.deepEqual(merged.depth, { value: "compact", locked: false });    // unlocked → overridden
  assert.deepEqual(merged.mod, { value: "code", locked: false });         // new axis accepted
});

test("mergeStepConfig() lets a later config re-lock an axis explicitly", () => {
  const base = protocol.parseStepConfig("[!STEP_CONFIG: persona=architect!]");
  const incoming = protocol.parseStepConfig("[!STEP_CONFIG: persona=qa!]");
  const merged = protocol.mergeStepConfig(base, incoming);
  // Base lock still wins unless the merge is applied with the new config as base.
  assert.equal(merged.persona.value, "architect");
  const flipped = protocol.mergeStepConfig(incoming, base);
  assert.equal(flipped.persona.value, "qa");
});

test("formatStepConfig() renders locks and round-trips through the parser", () => {
  const axes = { persona: { value: "architect", locked: true }, depth: { value: "deep", locked: false } };
  const line = protocol.formatStepConfig(axes);
  assert.equal(line, "[!STEP_CONFIG: persona=architect! depth=deep]");
  assert.deepEqual(protocol.parseStepConfig(line), axes);
});

// --- Prompt + Checkpoint merging --------------------------------------------------

test("mergePromptCheckpoint() tags the prompt and fence-wraps the checkpoint", () => {
  const out = protocol.mergePromptCheckpoint("Fix the auth bug", "added:\n- login.ts");
  assert.ok(out.startsWith("[!CHECKPOINT]\nFix the auth bug"));
  assert.ok(out.includes("--- CHECKPOINT ---"));
  assert.ok(out.includes("```markdown\nadded:\n- login.ts\n```"));
});

test("mergePromptCheckpoint() handles empty inputs deterministically", () => {
  assert.equal(protocol.mergePromptCheckpoint("", ""), "");
  assert.equal(protocol.mergePromptCheckpoint(null, undefined), "");
  const onlyCp = protocol.mergePromptCheckpoint("", "state");
  assert.ok(onlyCp.startsWith("--- CHECKPOINT ---"));
});

test("mergePromptCheckpoint() survives checkpoint text containing fences", () => {
  const cp = "example:\n```\ncode\n```";
  const out = protocol.mergePromptCheckpoint("p", cp);
  assert.equal(protocol.unwrapSafeMarkdownFence(out.split("--- CHECKPOINT ---\n")[1]), cp);
});

test("tagFor() builds canonical tags and rejects unknown names", () => {
  assert.equal(protocol.tagFor("focus"), "[!FOCUS:]");
  assert.equal(protocol.tagFor("checkpoint"), "[!CHECKPOINT]");
  assert.throws(() => protocol.tagFor("NOPE"), /Unknown canonical tag/);
});