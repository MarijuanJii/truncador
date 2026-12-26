/**
 * Truncador — tiered redactor tests (tests/redactor-tiers.test.js)
 *
 * Run with: node --test tests/redactor-tiers.test.js
 * Covers the local/cloud tier split: cloud-only rules (emails, IPv4/IPv6,
 * Tailscale CGNAT, internal hostnames, UUIDs) stay off by default and fire
 * only for redact(text, { tier: "cloud" }); local secret rules always apply.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const redactor = req("../extension/redactor.js");

const CLOUD_ONLY = ["tailscale-ip", "ipv4-address", "ipv6-address", "email-address", "internal-hostname", "uuid"];

test("TIERS lists local first (default) then cloud", () => {
  assert.deepEqual(redactor.TIERS, ["local", "cloud"]);
});

test("every cloud rule is tagged tier:'cloud'; secret rules stay tier-less", () => {
  const cloudRules = redactor.REDACTION_RULES.filter((r) => r.tier === "cloud").map((r) => r.name);
  assert.deepEqual(cloudRules.sort(), [...CLOUD_ONLY].sort());
  for (const rule of redactor.REDACTION_RULES) {
    if (!CLOUD_ONLY.includes(rule.name)) assert.equal(rule.tier, undefined, `${rule.name} must stay tier-less`);
  }
});

test("default redact() leaves emails alone (cloud-only rule)", () => {
  const r = redactor.redact("ping ops@example.com about the outage");
  assert.ok(!r.matchedRules.includes("email-address"));
  assert.ok(r.redactedText.includes("ops@example.com"));
});

test("cloud tier masks emails", () => {
  const r = redactor.redact("ping ops@example.com about the outage", { tier: "cloud" });
  assert.ok(r.matchedRules.includes("email-address"));
  assert.ok(!r.redactedText.includes("ops@example.com"));
});

test("default redact() leaves IPv4 alone; cloud masks it as ipv4-address", () => {
  const text = "ssh deploy@192.168.44.55 now";
  assert.ok(!redactor.redact(text).matchedRules.includes("ipv4-address"));
  const r = redactor.redact(text, { tier: "cloud" });
  assert.ok(r.matchedRules.includes("ipv4-address"));
  assert.ok(!r.redactedText.includes("192.168.44.55"));
});

test("Tailscale CGNAT addresses are reported as tailscale-ip, not generic ipv4", () => {
  const r = redactor.redact("peer at 100.97.8.6 and another 100.127.0.1", { tier: "cloud" });
  assert.ok(r.matchedRules.includes("tailscale-ip"));
  assert.ok(!r.matchedRules.includes("ipv4-address"), "CGNAT hits must not double-report as ipv4");
  assert.ok(!r.redactedText.includes("100.97.8.6"));
});

test("cloud tier masks internal hostnames (.internal/.lan/.corp/.home.arpa)", () => {
  const text = "curl http://build-01.internal and git.lan plus corp.example.home.arpa";
  const r = redactor.redact(text, { tier: "cloud" });
  assert.ok(r.matchedRules.includes("internal-hostname"));
  assert.ok(!r.redactedText.includes("build-01.internal"));
  assert.ok(!redactor.redact(text).matchedRules.includes("internal-hostname"));
});

test("cloud tier masks UUIDs", () => {
  const id = "3f7a9c2e-1b4d-4e6f-8a23-9c0d1e2f3a4b";
  assert.ok(!redactor.redact(`id=${id}`).matchedRules.includes("uuid"));
  const r = redactor.redact(`id=${id}`, { tier: "cloud" });
  assert.ok(r.matchedRules.includes("uuid"));
  assert.ok(!r.redactedText.includes(id));
});

test("cloud tier masks full and compressed IPv6 forms", () => {
  const full = "fe80:0000:0000:0000:0000:0000:0000:0001";
  const r = redactor.redact(`addr ${full} and ::1 loopback`, { tier: "cloud" });
  assert.ok(r.matchedRules.includes("ipv6-address"));
  assert.ok(!r.redactedText.includes(full));
  assert.ok(!r.redactedText.includes("::1"));
});

test("cloud tier is additive: local secret rules still fire alongside", () => {
  const r = redactor.redact("key sk-proj-abcdefghijklmnop1234 mail dev@corp.io", { tier: "cloud" });
  assert.ok(r.matchedRules.includes("openai-key"));
  assert.ok(r.matchedRules.includes("email-address"));
  assert.ok(!r.redactedText.includes("sk-proj-abc"));
  assert.ok(!r.redactedText.includes("dev@corp.io"));
});

test("unknown or missing tier option falls back to local behavior", () => {
  const text = "user alice@site.org at 10.0.0.8";
  for (const opts of [undefined, {}, { tier: "quantum" }, { tier: null }]) {
    const r = redactor.redact(text, opts);
    assert.deepEqual(r.matchedRules, [], `tier ${JSON.stringify(opts)} must behave like local`);
    assert.equal(r.redactedText, text);
  }
});

test("redactString() forwards tier options", () => {
  const text = "contact me at hi@there.dev";
  assert.equal(redactor.redactString(text), text); // local default: untouched
  assert.notEqual(redactor.redactString(text, { tier: "cloud" }), text);
});

test("redactDeep() honors tiers on nested strings without mutating input", () => {
  const input = { meta: { from: "bot@service.io", ip: "100.64.1.2" }, list: ["ok"] };
  const snapshot = JSON.parse(JSON.stringify(input));
  const local = redactor.redactDeep(input);
  assert.equal(local.value.meta.from, "bot@service.io"); // cloud rules skipped
  const cloud = redactor.redactDeep(input, { tier: "cloud" });
  assert.ok(!JSON.stringify(cloud.value).includes("bot@service.io"));
  assert.ok(!JSON.stringify(cloud.value).includes("100.64.1.2"));
  assert.deepEqual(input, snapshot); // immutability preserved
});
