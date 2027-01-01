/**
 * Truncador — v0.7.0 execution-trace recall tests (tests/v070-trace-recall.test.js)
 *
 * Run with: node --test tests/v070-trace-recall.test.js
 * Covers the Step-2 receipt + memory contract:
 *   - buildFailReceipt keeps its 2-arg shape and gains exit-code + trace detail.
 *   - extractFailTrace pulls unique redacted file.ext:LINE refs out of FAIL lines.
 *   - attachFixes fills fixPattern from token overlap (≥50%, strongest weight).
 *   - capturePotential/recallTrace: contrastive rescue memory scores antiPattern
 *     + errorSignature overlap against a query, capped at POTENTIAL_TOP_K.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildFailReceipt, extractFailTrace } from "../runner/sentinel-gate.mjs";
import { createArchitectMemory, POTENTIAL_TOP_K } from "../runner/architect-memory.mjs";

const FAILING = [
  "TypeError: crash in src/app.js:42",
  "error: null pointer dereference",
  "assert src/b.ts:7 bad value",
].join("\n");

test("buildFailReceipt: 2-arg call keeps the backward-compatible shape", () => {
  const out = buildFailReceipt("unit-step", FAILING);
  assert.equal(out.code, null, "no exit code → null");
  assert.ok(out.receipt.startsWith("[FAIL] unit-step\n"), "header carries the step id");
  assert.ok(!out.receipt.includes("exit="), "no exit= segment when code is null");
  assert.equal(out.truncated, false);
  assert.ok(out.tokens > 0);
  assert.ok(Array.isArray(out.trace));
});

test("buildFailReceipt: detail.code lands in the header and the result", () => {
  const out = buildFailReceipt("lint", FAILING, { code: 2 });
  assert.equal(out.code, 2);
  assert.ok(out.receipt.startsWith("[FAIL] lint exit=2\n"), "exit code is part of the receipt header");
  const bad = buildFailReceipt("lint", FAILING, { code: "not-a-number" });
  assert.equal(bad.code, null, "non-finite codes normalize to null");
});

test("extractFailTrace: unique redacted file:line refs, capped at limit", () => {
  const noisy = [
    "FAIL build",
    "error at /home/tye/private/src/a.js:10 bad token",
    "assert src/b.ts:222 wrong shape",
    "not ok src/c.mjs:7 missing export",
    "error src/d.js:9 stale cache",
  ].join("\n");
  const trace = extractFailTrace(noisy);
  assert.ok(trace.length > 0 && trace.length <= 3, "default limit is 3");
  const keys = new Set(trace.map((t) => `${t.file}:${t.line}`));
  assert.equal(keys.size, trace.length, "refs are unique");
  for (const t of trace) {
    assert.equal(typeof t.line, "number");
    assert.equal(t.fixPattern, null, "fixes attach later via recall");
    assert.ok(!t.file.includes("tye"), "user segment never survives into a receipt");
  }
  assert.ok(trace[0].file.includes("Guest"), "absolute paths pass through the redactor as Guest");
  assert.equal(extractFailTrace(noisy, 1).length, 1, "explicit limit honoured");
  assert.deepEqual(extractFailTrace(null), [], "nullish output yields an empty trace");
});

test("buildFailReceipt: attachFixes fills fixPattern from ≥50% token overlap", () => {
  // The rescue's antiPattern shares ≥50% tokens with the src/app.js:42 trace line.
  const out = buildFailReceipt("unit-step", FAILING, {
    fixes: [{ antiPattern: "crash in src/app.js typeerror", fixPattern: "add a null guard before the dereference", weight: 1 }],
  });
  const withFix = out.trace.find((t) => t.fixPattern);
  assert.ok(withFix, "overlapping rescue attaches its fix");
  assert.equal(withFix.file, "src/app.js");
  assert.equal(withFix.fixPattern, "add a null guard before the dereference");
  assert.ok(out.receipt.includes("fix=\"add a null guard"), "receipt surfaces the recalled fix");
  const unrelated = buildFailReceipt("unit-step", FAILING, {
    fixes: [{ antiPattern: "quantum flux capacitor zebra", fixPattern: "irrelevant rescue", weight: 1 }],
  });
  assert.ok(unrelated.trace.every((t) => t.fixPattern === null), "no overlap → no fix attached");
});

test("capturePotential rejects incomplete patterns with MISSING_PATTERN", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-trace-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mem = createArchitectMemory({ archivePath: join(dir, "archive.jsonl"), playbookPath: join(dir, "playbook.md") });
  assert.deepEqual(mem.capturePotential({}), { ok: false, error: "MISSING_PATTERN" });
  assert.equal(mem.capturePotential({ antiPattern: "half a pattern" }).error, "MISSING_PATTERN");
  assert.equal(mem.capturePotential({ fixPattern: "other half" }).error, "MISSING_PATTERN");
  const ok = mem.capturePotential({ antiPattern: "null pointer dereference in parser loop", fixPattern: "add null guard before parser dereference" });
  assert.equal(ok.ok, true);
  assert.ok(typeof ok.id === "string" && ok.id.length > 0);
});

test("recallTrace scores overlap, honours topK and handles empty queries", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-recall-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mem = createArchitectMemory({ archivePath: join(dir, "archive.jsonl"), playbookPath: join(dir, "playbook.md") });
  assert.deepEqual(mem.recallTrace(""), { ok: true, matches: [], log: "[!TRACE_RECALL: empty]" });

  for (const anti of [
    "null pointer dereference in parser loop",
    "parser loop null reference crash",
    "dereference crash inside parser state",
  ]) {
    mem.capturePotential({ antiPattern: anti, fixPattern: `guard the ${anti.split(" ")[0]} path` });
  }
  const query = "parser loop null pointer dereference crash";
  const top = mem.recallTrace(query);
  assert.equal(top.ok, true);
  assert.equal(top.matches.length, Math.min(3, POTENTIAL_TOP_K), "default cap is POTENTIAL_TOP_K");
  assert.equal(top.log, `[!TRACE_RECALL: ${top.matches.length}]`);
  for (const m of top.matches) {
    assert.ok(m.antiPattern && m.fixPattern, "matches carry the full rescue pair");
    assert.equal(typeof m.weight, "number");
  }
  const one = mem.recallTrace(query, { topK: 1 });
  assert.equal(one.matches.length, 1, "explicit topK narrows the ring");
  const unrelated = mem.recallTrace("quantum flux capacitor zebra");
  assert.deepEqual(unrelated.matches, [], "unrelated query recalls nothing");
  assert.equal(unrelated.log, "[!TRACE_RECALL: 0]");
});
