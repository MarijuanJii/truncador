/**
 * Truncador — v0.2.2 state-directive tests (tests/protocol-v022.test.js)
 *
 * Run with: node --test tests/protocol-v022.test.js
 * Covers the STATELESS / CONSTRAINTS / AUTO_DECIDE formatters, their TAGS
 * registration, chip text, and the fence-wrapped prompt+checkpoint merger.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const P = req("../extension/protocol.js");

test("VERSION is 0.3.0-dev", () => {
  assert.equal(P.VERSION, "0.3.0-dev");
});

test("STATELESS / CONSTRAINTS / AUTO_DECIDE are registered as colon tags", () => {
  for (const name of ["STATELESS", "CONSTRAINTS", "AUTO_DECIDE"]) {
    const tag = P.TAGS.find((t) => t.name === name);
    assert.ok(tag, `${name} must be in TAGS`);
    assert.equal(tag.colon, true, `${name} must use colon form`);
  }
  assert.equal(P.tagFor("STATELESS"), "[!STATELESS:]");
});

test("formatStateless() emits the canonical directive with no note", () => {
  assert.equal(
    P.formatStateless(),
    "[!STATELESS: ignore prior thread memory; rely strictly on this payload]",
  );
});

test("formatStateless(note) appends the extra instruction after a semicolon", () => {
  const out = P.formatStateless("fresh session, new repo");
  assert.equal(
    out,
    "[!STATELESS: ignore prior thread memory; rely strictly on this payload; fresh session, new repo]",
  );
  // Whitespace-only notes are treated as absent.
  assert.equal(P.formatStateless("   "), P.formatStateless());
});

test("formatConstraints() emits the documented line with default max_file_loc", () => {
  assert.equal(
    P.formatConstraints({ maxTokens: 1800 }),
    "[!CONSTRAINTS: max_tokens=1800 max_file_loc=350 modular=strict style=extract_not_golf]",
  );
  assert.equal(
    P.formatConstraints({ maxTokens: 4096, maxFileLoc: 200 }),
    "[!CONSTRAINTS: max_tokens=4096 max_file_loc=200 modular=strict style=extract_not_golf]",
  );
});

test("formatConstraints() floors numeric strings and rejects invalid budgets", () => {
  assert.ok(P.formatConstraints({ maxTokens: "2048" }).includes("max_tokens=2048"));
  for (const bad of [undefined, null, {}, { maxTokens: 0 }, { maxTokens: -5 }, { maxTokens: NaN }, { maxTokens: "abc" }]) {
    assert.equal(P.formatConstraints(bad), "", `expected empty line for ${JSON.stringify(bad)}`);
  }
});

test("formatAutoDecide() emits the auto_recommended directive", () => {
  const out = P.formatAutoDecide();
  assert.ok(out.startsWith("[!AUTO_DECIDE: "));
  assert.ok(out.endsWith("]"));
  assert.ok(out.includes("split=auto_recommended"));
  assert.ok(out.includes("emit Pass 1 immediately"));
});

test("AUTO_DECIDE_CHIP_TEXT is the exact composer injection string", () => {
  assert.equal(
    P.AUTO_DECIDE_CHIP_TEXT,
    "Proceed with your #1 recommended bounded split and emit Pass 1 immediately.",
  );
});

test("directive constants are non-empty strings", () => {
  assert.ok(typeof P.STATELESS_DIRECTIVE === "string" && P.STATELESS_DIRECTIVE.length > 0);
  assert.ok(typeof P.AUTO_DECIDE_DIRECTIVE === "string" && P.AUTO_DECIDE_DIRECTIVE.length > 0);
});

test("formatters respect a custom prefix via setPrefix", () => {
  const original = P.getPrefix();
  try {
    P.setPrefix("@trunc:");
    assert.ok(P.formatStateless().startsWith("[@trunc:...") || P.formatStateless().startsWith("@trunc:STATELESS"));
    assert.ok(P.formatConstraints({ maxTokens: 100 }).includes("CONSTRAINTS:"));
  } finally {
    P.setPrefix(original);
  }
  assert.equal(P.formatStateless(), "[!STATELESS: ignore prior thread memory; rely strictly on this payload]");
});

test("mergePromptCheckpoint() fence-wraps the checkpoint section", () => {
  const out = P.mergePromptCheckpoint("do the thing", "added auth module\n```js\ncode\n```");
  assert.ok(out.includes("[!CHECKPOINT]"));
  assert.ok(out.includes("--- CHECKPOINT ---"));
  // Fence must be longer than the nested triple backticks.
  assert.ok(out.includes("````markdown"));
  const round = P.unwrapSafeMarkdownFence(out.slice(out.indexOf("````markdown")));
  assert.ok(round.includes("```js"));
});

test("mergePromptCheckpoint() tolerates empty sections", () => {
  assert.equal(P.mergePromptCheckpoint("", ""), "");
  assert.ok(P.mergePromptCheckpoint("", "cp").startsWith("--- CHECKPOINT ---"));
  assert.ok(!P.mergePromptCheckpoint("prompt", "").includes("CHECKPOINT ---"));
});
