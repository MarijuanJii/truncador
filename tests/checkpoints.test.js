/**
 * Truncador — checkpoint helper tests (tests/checkpoints.test.js)
 *
 * Run with: node --test tests/checkpoints.test.js
 * Covers the pure helpers exported by popup-checkpoints.js: compact send
 * formatting, project grouping, the three sort modes, and URL sanitization.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const CP = req("../extension/popup-checkpoints.js");

test("exports the documented constants and pure helpers", () => {
  assert.equal(CP.MAX_CHECKPOINTS, 500);
  assert.equal(CP.COMPACT_MAX_TOKENS, 180);
  assert.deepEqual(CP.SORT_MODES, ["newest", "project", "pinned"]);
  for (const fn of [CP.compactSendText, CP.groupProjects, CP.sortCheckpoints, CP.sanitizeUrl]) {
    assert.equal(typeof fn, "function");
  }
});

test("compactSendText() renders name with +/-/! markers", () => {
  const out = CP.compactSendText({
    name: "auth pass",
    added: "token refresh",
    changed: "login route",
    gotchas: "clock skew",
  });
  assert.ok(out.startsWith("[!CHECKPOINT] auth pass"));
  assert.ok(out.includes("+ token refresh"));
  assert.ok(out.includes("~ login route"));
  assert.ok(out.includes("! clock skew"));
});

test("compactSendText() collapses whitespace and skips empty fields", () => {
  const out = CP.compactSendText({ name: "x", added: "  a\n\nb  ", changed: "", gotchas: "   " });
  assert.ok(out.includes("+ a b"));
  const lines = out.split("\n");
  assert.ok(!lines.some((l) => l.startsWith("~")));
  assert.ok(!lines.some((l) => l.startsWith("!")));
});

test("compactSendText() handles missing checkpoints and unnamed entries", () => {
  const out = CP.compactSendText(null);
  assert.equal(out, "[!CHECKPOINT] (unnamed)");
  assert.ok(CP.compactSendText({}).startsWith("[!CHECKPOINT] (unnamed)"));
});

test("compactSendText() truncates to the 180-token compact budget", () => {
  const long = "y".repeat(5000);
  const out = CP.compactSendText({ name: "big", added: long });
  assert.ok(out.endsWith("…"));
  // Budget: floor(180 * 3.6) - 1 = 647 chars, plus the ellipsis.
  assert.ok(out.length <= Math.floor(CP.COMPACT_MAX_TOKENS * 3.6));
});

test("groupProjects() buckets by project and files blanks under (none)", () => {
  const list = [
    { id: 1, project: "alpha" },
    { id: 2, project: "beta" },
    { id: 3, project: "alpha" },
    { id: 4, project: "" },
    { id: 5 },
    { id: 6, project: "   " },
  ];
  const groups = CP.groupProjects(list);
  assert.deepEqual([...groups.keys()].sort(), ["(none)", "alpha", "beta"]);
  assert.equal(groups.get("alpha").length, 2);
  assert.equal(groups.get("(none)").length, 3);
  assert.equal(CP.groupProjects(null).size, 0);
});

test("sortCheckpoints('newest') orders by createdAt descending", () => {
  const list = [
    { id: "a", createdAt: 10 },
    { id: "b", createdAt: 30 },
    { id: "c", createdAt: 20 },
  ];
  assert.deepEqual(CP.sortCheckpoints(list, "newest").map((c) => c.id), ["b", "c", "a"]);
});

test("sortCheckpoints('project') sorts A-Z with newest tiebreak inside groups", () => {
  const list = [
    { id: "z1", project: "zeta", createdAt: 5 },
    { id: "a2", project: "alpha", createdAt: 1 },
    { id: "a1", project: "alpha", createdAt: 9 },
    { id: "n", createdAt: 7 }, // no project → sorts last (\uffff)
  ];
  assert.deepEqual(CP.sortCheckpoints(list, "project").map((c) => c.id), ["a1", "a2", "z1", "n"]);
});

test("sortCheckpoints('pinned') floats pinned first, newest within each band", () => {
  const list = [
    { id: "u1", pinned: false, createdAt: 10 },
    { id: "p1", pinned: true, createdAt: 2 },
    { id: "p2", pinned: true, createdAt: 8 },
    { id: "u2", pinned: false, createdAt: 20 },
  ];
  assert.deepEqual(CP.sortCheckpoints(list, "pinned").map((c) => c.id), ["p2", "p1", "u2", "u1"]);
});

test("sortCheckpoints() does not mutate the input list", () => {
  const list = [{ id: "a", createdAt: 1 }, { id: "b", createdAt: 2 }];
  const snapshot = list.map((c) => c.id);
  CP.sortCheckpoints(list, "newest");
  assert.deepEqual(list.map((c) => c.id), snapshot);
});

test("sanitizeUrl() masks secret-looking query params only", () => {
  const out = CP.sanitizeUrl("https://app.dev/dash?tab=code-review&api_key=abc123&page=2&sig=zzz");
  assert.ok(out.includes("tab=code-review")); // value kept — key is not secret
  assert.ok(out.includes("page=2"));
  assert.ok(out.includes("api_key=%5BREDACTED%5D") || out.includes("api_key=[REDACTED]"));
  assert.ok(!out.includes("abc123"));
  assert.ok(!out.includes("sig=zzz"));
});

test("sanitizeUrl() returns empty string for unparseable URLs", () => {
  assert.equal(CP.sanitizeUrl(""), "");
  assert.equal(CP.sanitizeUrl(null), "");
  assert.equal(CP.sanitizeUrl("not a url"), "");
});
