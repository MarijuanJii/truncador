/**
 * Truncador — chunker tests (tests/chunker.test.js)
 *
 * Run with: node --test tests/chunker.test.js
 * Covers token estimation, budget checks, labeled splitting (fit / empty /
 * over-budget / oversized-word), the cancel signal, and auto sequencing.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const chunker = req("../extension/chunker.js");

test("estimateTokens() uses ceil(length / 3.6) and tolerates null", () => {
  assert.equal(chunker.estimateTokens(""), 0);
  assert.equal(chunker.estimateTokens(null), 0);
  assert.equal(chunker.estimateTokens(undefined), 0);
  assert.equal(chunker.estimateTokens("a".repeat(36)), 10); // 36/3.6 = 10 exactly
  assert.equal(chunker.estimateTokens("a".repeat(37)), 11); // rounds up
});

test("fitsBudget() is true at the boundary and false above it", () => {
  const text = "a".repeat(360); // exactly 100 tokens
  assert.equal(chunker.fitsBudget(text, 100), true);
  assert.equal(chunker.fitsBudget(text, 99), false);
});

test("chunkLabel() marks only the final piece FINAL", () => {
  assert.equal(chunker.chunkLabel(1, 3), "[CHUNK 1/3]");
  assert.equal(chunker.chunkLabel(2, 3), "[CHUNK 2/3]");
  assert.equal(chunker.chunkLabel(3, 3), "[CHUNK 3/3 FINAL]");
});

test("split() returns one unwrapped chunk when the text fits", () => {
  const body = "short handoff payload";
  const r = chunker.split(body, 100);
  assert.equal(r.count, 1);
  assert.equal(r.chunks.length, 1);
  assert.equal(r.chunks[0].label, "");
  assert.equal(r.chunks[0].text, body);
  assert.equal(r.chunks[0].index, 1);
  assert.equal(r.chunks[0].total, 1);
  assert.equal(r.mode, "manual");
});

test("split() returns an empty result for empty or whitespace-only input", () => {
  for (const input of ["", "   ", "\n\t ", null]) {
    const r = chunker.split(input, 100);
    assert.deepEqual(r.chunks, []);
    assert.equal(r.count, 0);
  }
});

test("split() labels over-budget pieces and marks the last FINAL", () => {
  const body = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
  const r = chunker.split(body, 50); // ~1900 tokens → many chunks
  assert.ok(r.count > 2);
  assert.equal(r.chunks.length, r.count);
  r.chunks.forEach((c, i) => {
    assert.equal(c.index, i + 1);
    assert.equal(c.total, r.count);
    assert.ok(c.text.startsWith(c.label + "\n"));
  });
  assert.equal(r.chunks[r.count - 1].label, `[CHUNK ${r.count}/${r.count} FINAL]`);
  assert.notEqual(r.chunks[0].label.includes("FINAL"), true);
});

test("split() keeps every labeled chunk within the token budget", () => {
  const body = "lorem ipsum dolor sit amet ".repeat(500);
  const r = chunker.split(body, 60);
  assert.ok(r.count > 1);
  for (const c of r.chunks) {
    assert.ok(chunker.estimateTokens(c.text) <= 60, `chunk ${c.index} over budget`);
  }
});

test("split() hard-splits a single oversized word instead of overflowing", () => {
  const body = "x".repeat(5000); // one giant token, no whitespace
  const r = chunker.split(body, 40);
  assert.ok(r.count >= 2);
  for (const c of r.chunks) {
    assert.ok(chunker.estimateTokens(c.text) <= 40, `chunk ${c.index} over budget`);
  }
  // No content lost: whitespace-stripped reconstruction matches the input.
  const joined = r.chunks.map((c) => c.text.replace(/^\[CHUNK[^\]]*\]\n/, "")).join("");
  assert.equal(joined.replace(/\s+/g, ""), body);
});

test("split() preserves all content across word-wrapped chunks", () => {
  const body = "refactor the auth module then add tests for token refresh flows";
  const r = chunker.split(body, 12); // forces several wraps
  assert.ok(r.count > 1);
  const joined = r.chunks.map((c) => c.text.replace(/^\[CHUNK[^\]]*\]\n/, "")).join("");
  assert.equal(joined.replace(/\s+/g, ""), body.replace(/\s+/g, ""));
});

test("split() records the delivery mode and defaults invalid modes to manual", () => {
  const body = "a".repeat(2000);
  assert.equal(chunker.split(body, 100, "auto").mode, "auto");
  assert.equal(chunker.split(body, 100, "manual").mode, "manual");
  assert.equal(chunker.split(body, 100, "telepathy").mode, "manual");
  assert.deepEqual(chunker.MODES, ["manual", "auto"]);
});

test("createCancelSignal() starts uncancelled and flips on cancel()", () => {
  const s = chunker.createCancelSignal();
  assert.equal(s.cancelled, false);
  s.cancel();
  assert.equal(s.cancelled, true);
});

test("runAutoSequence() sends every chunk in order and resolves clean", async () => {
  const r = chunker.split("alpha beta gamma delta epsilon zeta eta theta", 8);
  assert.ok(r.count >= 2);
  const seen = [];
  const res = await chunker.runAutoSequence(r.chunks, (c) => { seen.push(c.index); }, { delayMs: 0 });
  assert.deepEqual(seen, r.chunks.map((c) => c.index));
  assert.deepEqual(res, { sent: r.count, cancelled: false, total: r.count });
});

test("runAutoSequence() stops before the next send when cancelled mid-flight", async () => {
  const chunks = [
    { index: 1, total: 3, label: "[CHUNK 1/3]", text: "one" },
    { index: 2, total: 3, label: "[CHUNK 2/3]", text: "two" },
    { index: 3, total: 3, label: "[CHUNK 3/3 FINAL]", text: "three" },
  ];
  const signal = chunker.createCancelSignal();
  const seen = [];
  const res = await chunker.runAutoSequence(chunks, (c) => {
    seen.push(c.index);
    if (c.index === 1) signal.cancel(); // kill switch flips during first send
  }, { delayMs: 0, signal });
  assert.deepEqual(seen, [1]); // never reached chunk 2
  assert.equal(res.cancelled, true);
  assert.equal(res.sent, 1);
  assert.equal(res.total, 3);
});

test("runAutoSequence() rejects when sendChunk rejects", async () => {
  const chunks = [{ index: 1, total: 1, label: "", text: "boom" }];
  await assert.rejects(
    chunker.runAutoSequence(chunks, () => Promise.reject(new Error("tab closed")), { delayMs: 0 }),
    /tab closed/,
  );
});

test("runAutoSequence() resolves immediately for an empty chunk list", async () => {
  const res = await chunker.runAutoSequence([], () => { throw new Error("should not send"); }, { delayMs: 0 });
  assert.deepEqual(res, { sent: 0, cancelled: false, total: 0 });
});

test("chunker constants match the documented defaults", () => {
  assert.equal(chunker.CHARS_PER_TOKEN, 3.6);
  assert.equal(chunker.DEFAULT_AUTO_DELAY_MS, 1500);
});
