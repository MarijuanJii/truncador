/**
 * Truncador — v0.7.0 operator-locked model policy tests (tests/v070-model-policy.test.js)
 *
 * Run with: node --test tests/v070-model-policy.test.js
 * Covers the D1 security contract end to end:
 *   - readModelPolicy: missing file → permissive default; corrupt file → fail-closed strict.
 *   - writeModelPolicy: validation throws, trim+dedupe normalization, atomic 0600 write.
 *   - handleModelPolicy unit seam: GET open, unsigned POST → 403 POLICY_LOCKED (never 401),
 *     signed garbage → 400 BAD_JSON, signed valid → 200 { ok, policy }.
 *   - Live runner: /nodes/model-policy dispatched before the generic signature gate, so AI
 *     sessions get 403 POLICY_LOCKED while the operator's signed POST persists mode 0600.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import { readModelPolicy, writeModelPolicy, POLICY_ROLES, POLICY_FILE_DEFAULT } from "../runner/model-policy.mjs";
import { handleModelPolicy, POLICY_LOCKED_BODY } from "../runner/model-policy-routes.mjs";

const SECRET = "test-secret-v070-policy-0123456789";

/** Build valid X-Truncador-Sig / X-Truncador-Timestamp headers for a request. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

/** Minimal res mock recording writeHead/end. */
function mockRes() {
  return {
    statusCode: 0, headers: {}, body: "",
    writeHead(s, h) { this.statusCode = s; this.headers = h || {}; },
    end(b) { this.body = b == null ? "" : String(b); },
  };
}

test("module: defaults, roles and file path are stable", () => {
  assert.ok(Array.isArray(POLICY_ROLES) && POLICY_ROLES.length === 7, "seven operator roles");
  assert.ok(POLICY_ROLES.includes("workhorse") && POLICY_ROLES.includes("observer"));
  assert.match(POLICY_FILE_DEFAULT, /model-policy\.json$/, "default path ends in model-policy.json");
});

test("module: missing file reads permissive, corrupt file fails closed strict", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-pol-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const missing = join(dir, "no-such-policy.json");
  assert.deepEqual(readModelPolicy({ file: missing }), { excludedModels: [], roleModels: {}, strictPin: false });
  await writeFile(join(dir, "corrupt.json"), "{not json at all", "utf8");
  const corrupt = readModelPolicy({ file: join(dir, "corrupt.json") });
  assert.equal(corrupt.strictPin, true, "corrupt policy must never silently widen access");
  assert.equal(corrupt.corrupt, true);
  assert.deepEqual(corrupt.excludedModels, []);
});

test("module: writeModelPolicy validates, normalizes and lands mode 0600", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-write-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "nested", "model-policy.json");
  assert.throws(() => writeModelPolicy(null, { file }), /object required/);
  assert.throws(() => writeModelPolicy([], { file }), /object required/);
  assert.throws(() => writeModelPolicy({ excludedModels: "nope" }, { file }), /excludedModels/);
  assert.throws(() => writeModelPolicy({ excludedModels: ["ok", ""] }, { file }), /non-empty strings/);
  assert.throws(() => writeModelPolicy({ roleModels: { hacker: "x" } }, { file }), /unknown role/);
  assert.throws(() => writeModelPolicy({ roleModels: { workhorse: 42 } }, { file }), /non-empty string/);
  assert.throws(() => writeModelPolicy({ strictPin: "yes" }, { file }), /strictPin must be a boolean/);

  const policy = writeModelPolicy(
    { excludedModels: [" bad-model ", "bad-model", "other"], roleModels: { workhorse: "pinned" }, strictPin: true },
    { file },
  );
  assert.deepEqual(policy.excludedModels, ["bad-model", "other"], "trimmed + deduped");
  assert.equal(statSync(file).mode & 0o777, 0o600, "policy file must be operator-only");
  assert.deepEqual(readModelPolicy({ file }), policy, "read-back round-trips exactly");
});

test("unit: route seam — GET open, unsigned POST 403 POLICY_LOCKED, signed garbage 400", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-route-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "model-policy.json");
  const deps = { secret: SECRET, file };
  const url = new URL("http://127.0.0.1/nodes/model-policy");

  const get = mockRes();
  await handleModelPolicy({ method: "GET", headers: {} }, get, url, "", deps);
  assert.equal(get.statusCode, 200);
  assert.deepEqual(JSON.parse(get.body), { excludedModels: [], roleModels: {}, strictPin: false });

  const locked = mockRes();
  await handleModelPolicy({ method: "POST", headers: {} }, locked, url, "{}", deps);
  assert.equal(locked.statusCode, 403, "unsigned/AI callers get POLICY_LOCKED, not a generic 401");
  assert.deepEqual(JSON.parse(locked.body), POLICY_LOCKED_BODY);

  const garbage = mockRes();
  await handleModelPolicy(
    { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes/model-policy", "oops{{{") },
    garbage, url, "oops{{{", deps,
  );
  assert.equal(garbage.statusCode, 400);
  assert.equal(JSON.parse(garbage.body).error, "BAD_JSON");
});

test("unit: route seam — signed valid POST persists and returns { ok, policy }", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-signed-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "model-policy.json");
  const body = JSON.stringify({ excludedModels: ["cloud-only-model"], strictPin: false });
  const res = mockRes();
  await handleModelPolicy(
    { method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes/model-policy", body) },
    res, new URL("http://127.0.0.1/nodes/model-policy"), body, { secret: SECRET, file },
  );
  assert.equal(res.statusCode, 200);
  const out = JSON.parse(res.body);
  assert.equal(out.ok, true);
  assert.deepEqual(out.policy.excludedModels, ["cloud-only-model"]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("live: runner dispatches /nodes/model-policy before the generic signature gate", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v070-live-"));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  const policyFile = join(dir, "policy.json");
  const runner = createRunner({
    port: 0, secret: SECRET, auditDir: dir, modelPolicyFile: policyFile,
    nodeRegistry: { nodesFile: join(dir, "nodes.json"), pinsFile: join(dir, "pins.json") },
  });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); });
  const base = `http://127.0.0.1:${runner.port}`;

  // An AI session (no HMAC) is locked out with the policy-specific error, never a bare 401.
  const anon = await fetch(`${base}/nodes/model-policy`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ strictPin: true }),
  });
  assert.equal(anon.status, 403);
  assert.notEqual(anon.status, 401);
  assert.equal((await anon.json()).error, "POLICY_LOCKED");

  // The operator's signed POST mutates the policy and lands a 0600 file.
  const body = JSON.stringify({ excludedModels: ["banned-model"], roleModels: { workhorse: "good-model" }, strictPin: true });
  const rec = await fetch(`${base}/nodes/model-policy`, {
    method: "POST", headers: signedHeaders(SECRET, "POST", "/nodes/model-policy", body), body,
  });
  assert.equal(rec.status, 200);
  const out = await rec.json();
  assert.equal(out.ok, true);
  assert.deepEqual(out.policy.excludedModels, ["banned-model"]);
  assert.equal(statSync(policyFile).mode & 0o777, 0o600);

  // GET reflects the stored policy (read-only ring stays open to the deck).
  const read = await fetch(`${base}/nodes/model-policy`);
  assert.equal(read.status, 200);
  const seen = await read.json();
  assert.deepEqual(seen.excludedModels, ["banned-model"]);
  assert.equal(seen.strictPin, true);
});
