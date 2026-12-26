/**
 * Truncador — redactor tests (tests/redactor.test.js)
 *
 * Run with: node --test tests/redactor.test.js
 * Covers secret masking, stats shape, deep redaction immutability.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const redactor = req("../extension/redactor.js");

test("redact() masks OpenAI-style keys", () => {
  const r = redactor.redact("export KEY=sk-proj-abcdefghijklmnop1234 here");
  assert.equal(r.redactionCount, 1);
  assert.deepEqual(r.matchedRules, ["openai-key"]);
  assert.ok(!r.redactedText.includes("sk-proj-abc"));
  assert.ok(r.redactedText.includes("[REDACTED]"));
});

test("redact() masks GitHub PATs and Google API keys", () => {
  const r = redactor.redact("ghp_abcdefghijklmnopqrstuvwxyz and AIzaSyAaaaaaaaaaBBBBBBBBBBBBCCCCCCCCCC");
  assert.equal(r.redactionCount, 2);
  assert.deepEqual(r.matchedRules.sort(), ["github-pat", "google-api-key"]);
});

test("redact() masks JWTs but keeps the scheme for Bearer tokens", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
  const r = redactor.redact(`Authorization: Bearer ${jwt}`);
  assert.ok(r.matchedRules.includes("bearer-token"));
  assert.ok(r.redactedText.startsWith("Authorization: Bearer [REDACTED]"));
  assert.ok(!r.redactedText.includes(jwt));
});

test("redact() masks private key blocks entirely", () => {
  const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEvQIBADANBgkqhki\n-----END RSA PRIVATE KEY-----";
  const r = redactor.redact(`key:\n${pem}\nend`);
  assert.deepEqual(r.matchedRules, ["private-key-block"]);
  assert.equal(r.redactedText, "key:\n[REDACTED]\nend");
});

test("redact() masks generic secret assignments, preserving quotes", () => {
  const r = redactor.redact('api_key = "supersecretvalue123"; token: \'another-secret-value\'');
  assert.equal(r.redactionCount, 2);
  assert.ok(r.redactedText.includes('api_key = "[REDACTED]"'));
  assert.ok(r.redactedText.includes("token: '[REDACTED]'"));
});

test("redact() anonymizes home and Windows user directories", () => {
  const r = redactor.redact("cd /home/tye/truncador && type C:\\Users\\TyeX\\notes.txt");
  assert.ok(r.matchedRules.includes("home-dir-user"));
  assert.ok(r.matchedRules.includes("windows-user-dir"));
  assert.ok(r.redactedText.includes("/home/Guest/truncador"));
  assert.ok(r.redactedText.includes("C:\\Users\\Guest\\notes.txt"));
  assert.ok(!r.redactedText.includes("tye"));
});

test("redact() leaves clean text untouched and reports zero stats", () => {
  const r = redactor.redact("Just a normal sentence about refactoring the auth module.");
  assert.equal(r.redactedText, "Just a normal sentence about refactoring the auth module.");
  assert.equal(r.redactionCount, 0);
  assert.deepEqual(r.matchedRules, []);
});

test("redactString() returns only the redacted text", () => {
  const out = redactor.redactString("sk-abcdefghijklmnop123456");
  assert.equal(typeof out, "string");
  assert.equal(out, "[REDACTED]");
});

test("redactDeep() redacts nested strings without mutating the input", () => {
  const input = {
    profile: { os: "Fedora", rules: "use ghp_abcdefghijklmnopqrstuvwxyz safely" },
    list: ["ok", "/home/tye/project"],
    n: 42,
    flag: true,
  };
  const snapshot = JSON.parse(JSON.stringify(input));
  const r = redactor.redactDeep(input);
  assert.equal(r.value.profile.rules, "use [REDACTED] safely");
  assert.equal(r.value.list[1], "/home/Guest/project");
  assert.equal(r.value.n, 42);
  assert.equal(r.value.flag, true);
  assert.ok(r.redactionCount >= 2);
  // Input untouched — deep clone semantics.
  assert.deepEqual(input, snapshot);
});

test("redactDeep() passes through non-string scalars and null", () => {
  assert.equal(redactor.redactDeep(null).value, null);
  assert.equal(redactor.redactDeep(7).value, 7);
  assert.deepEqual(redactor.redactDeep([1, "two", [3]]).value, [1, "two", [3]]);
});