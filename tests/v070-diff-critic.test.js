/**
 * Truncador — skeptic diff critic tests (tests/v070-diff-critic.test.js)
 *
 * Run with: node --test tests/v070-diff-critic.test.js
 * Covers the verification seam of the builder→critic loop (runner/diff-critic.mjs):
 *   - clean diffs report per-file +added/-removed counts keyed by the b-side path.
 *   - prose ("builder excuses") is excised, never trusted; claim phrases are counted.
 *   - verdicts: REAL_DIFF | REAL_DIFF_WITH_EXCUSES | NO_CHANGES.
 *   - +++/--- headers never count as content; CRITIC_MAX_FILES caps detail but not totals.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { criticOnlyDiff, CRITIC_MAX_FILES } from "../runner/diff-critic.mjs";

const CLEAN_DIFF = [
  "diff --git a/src/app.js b/src/app.js",
  "index 1234abc..5678def 100644",
  "--- a/src/app.js",
  "+++ b/src/app.js",
  "@@ -1,3 +1,4 @@ const x = 1;",
  " context line",
  "-const old = 2;",
  "+const fresh = 2;",
  "+const extra = 3;",
].join("\n");

test("clean diff: REAL_DIFF with exact per-file counts on the b-side path", () => {
  const out = criticOnlyDiff(CLEAN_DIFF);
  assert.equal(out.ok, true);
  assert.equal(out.verdict, "REAL_DIFF");
  assert.equal(out.fileCount, 1);
  assert.deepEqual(out.files, [{ file: "src/app.js", added: 2, removed: 1 }]);
  assert.equal(out.added, 2);
  assert.equal(out.removed, 1);
  assert.equal(out.excusedLines, 0, "diff grammar leaves nothing to excuse");
  assert.equal(out.suspiciousClaims, 0);
});

test("builder excuses are excised and claim phrases counted", () => {
  const polluted = [
    "diff --git a/lib/x.mjs b/lib/x.mjs",
    "--- a/lib/x.mjs",
    "+++ b/lib/x.mjs",
    "@@ -1 +1 @@",
    "-bad();",
    "+good();",
    "",
    "This should work now, trust me.",
    "I tested this locally and it definitely fixes the crash.",
    "No issues on my machine, all good.",
    "just some neutral prose without claims",
  ].join("\n");
  const out = criticOnlyDiff(polluted);
  assert.equal(out.verdict, "REAL_DIFF_WITH_EXCUSES");
  assert.deepEqual(out.files, [{ file: "lib/x.mjs", added: 1, removed: 1 }], "+++ / --- never count as content");
  assert.equal(out.excusedLines, 4, "four prose lines excised; the blank separator is not one");
  assert.equal(out.suspiciousClaims, 3, "should work / trust me+tested locally / definitely fixes / no issues+all good");
});

test("claim phrases are matched case-insensitively and neutral prose is not a claim", () => {
  const claims = criticOnlyDiff(["SHOULD PASS", "Trust Me", "i have checked this locally", "ALL GOOD"].join("\n"));
  assert.equal(claims.suspiciousClaims, 4);
  assert.equal(claims.verdict, "NO_CHANGES", "prose-only input has no diff grammar at all");
  const neutral = criticOnlyDiff(["looks fine to me", "ship it"].join("\n"));
  assert.equal(neutral.excusedLines, 2);
  assert.equal(neutral.suspiciousClaims, 0);
});

test("NO_CHANGES for empty and nullish input; totals stay zeroed", () => {
  for (const raw of ["", "   \n\n  ", null, undefined]) {
    const out = criticOnlyDiff(raw);
    assert.equal(out.ok, true);
    assert.equal(out.verdict, "NO_CHANGES");
    assert.equal(out.fileCount, 0);
    assert.deepEqual(out.files, []);
    assert.equal(out.added + out.removed + out.excusedLines + out.suspiciousClaims, 0);
  }
});

test("multi-file diff: totals cover every file even past the CRITIC_MAX_FILES detail cap", () => {
  const lines = [];
  for (let i = 0; i < CRITIC_MAX_FILES + 4; i += 1) {
    lines.push(`diff --git a/f${i}.js b/f${i}.js`, `--- a/f${i}.js`, `+++ b/f${i}.js`, `+line ${i}`, `-old ${i}`);
  }
  const out = criticOnlyDiff(lines.join("\n"));
  assert.equal(out.fileCount, CRITIC_MAX_FILES + 4, "fileCount covers the whole diff");
  assert.equal(out.files.length, CRITIC_MAX_FILES, "per-file detail is capped");
  assert.equal(out.added, CRITIC_MAX_FILES + 4, "added totals every file");
  assert.equal(out.removed, CRITIC_MAX_FILES + 4);
  assert.equal(out.verdict, "REAL_DIFF");
});

test("malformed diff --git header falls back to a raw slice instead of throwing", () => {
  const out = criticOnlyDiff(["diff --git weird-header-without-paths", "+x"].join("\n"));
  assert.equal(out.fileCount, 1);
  assert.equal(typeof out.files[0].file, "string");
  assert.ok(out.files[0].file.length > 0);
});
