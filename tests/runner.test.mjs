/**
 * Truncador — local runner tests (tests/runner.test.mjs)
 *
 * Run with: node --test tests/runner.test.mjs
 * Covers HMAC accept/reject + the ≤60s replay window, audit.jsonl rotation and
 * the 50-event RAM tail, Sentinel gate PASS/FAIL receipts (≤180 tokens,
 * redacted), the 2-Turn Escalation breaker, idempotent dispatch, FIFO mutex
 * serialization, the token-stall watchdog, and process-group kill. Every HTTP
 * test binds 127.0.0.1 on an ephemeral port with a throwaway audit dir.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createRunner, signRequest, verifySignature, AuditLog, createMutex,
  spawnTracked, killAllTracked, REPLAY_WINDOW_MS, AUDIT_RAM_EVENTS,
} from "../runner/truncador-runner.mjs";
import { createGate, buildFailReceipt, FAIL_RECEIPT_MAX_TOKENS } from "../runner/sentinel-gate.mjs";

const SECRET = "test-secret-0123456789abcdef";

/** Build valid X-Truncador-Sig / X-Truncador-Timestamp headers for a request. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

// --- HMAC auth (pure) ---------------------------------------------------------------------

test("verifySignature accepts a fresh valid signature and rejects tampering", () => {
  const headers = signedHeaders(SECRET, "POST", "/run", "{}");
  assert.equal(verifySignature(SECRET, headers, "POST", "/run", "{}"), true);
  assert.equal(verifySignature(SECRET, headers, "POST", "/run", '{"x":1}'), false); // body tampered
  assert.equal(verifySignature("other-secret-xyz", headers, "POST", "/run", "{}"), false); // wrong key
});

test("verifySignature enforces the ≤60s replay window", () => {
  const stale = Date.now() - REPLAY_WINDOW_MS - 5_000;
  assert.equal(verifySignature(SECRET, signedHeaders(SECRET, "GET", "/health", "", stale), "GET", "/health"), false);
  const fresh = Date.now() - 10_000; // inside the window
  assert.equal(verifySignature(SECRET, signedHeaders(SECRET, "GET", "/health", "", fresh), "GET", "/health"), true);
});

// --- Sentinel gate (pure) --------------------------------------------------------------------

test("gate: PASS on code 0; surgical FAIL receipt ≤180 tokens and redacted", async () => {
  const events = [];
  const okGate = createGate({ exec: async () => ({ code: 0, stdout: "all good" }), onEvent: (e) => events.push(e) });
  const pass = await okGate.runStep({ stepId: "build", command: [] });
  assert.equal(pass.status, "PASS");
  assert.ok(events.some((e) => e.type === "sentinel" && e.status === "PASS"));

  const noisy = "not ok 3 - widget\nError: leak sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX\n" + "x".repeat(2000);
  const failGate = createGate({ exec: async () => ({ code: 1, stdout: "", stderr: noisy }) });
  const fail = await failGate.runStep({ stepId: "tests", diffSignature: "d1", command: [] });
  assert.equal(fail.status, "FAIL");
  assert.ok(fail.tokens <= FAIL_RECEIPT_MAX_TOKENS, `receipt tokens ${fail.tokens} > ${FAIL_RECEIPT_MAX_TOKENS}`);
  assert.match(fail.receipt, /^\[FAIL\] tests/); // surgical: step id + failing lines only
  assert.doesNotMatch(fail.receipt, /sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX/); // secret redacted
  assert.match(fail.receipt, /\[REDACTED\]/);
});

test("gate: 2-Turn Escalation breaker halts on the same step+diff failing twice", async () => {
  const gate = createGate({ exec: async () => ({ code: 1, stdout: "boom\nError: nope" }) });
  const step = { stepId: "audit", diffSignature: "sig-A", command: [] };
  assert.equal((await gate.runStep(step)).status, "FAIL"); // turn 1
  assert.equal((await gate.runStep(step)).status, "ESCALATION_REQUIRED"); // turn 2 → halt
  const other = await gate.runStep({ ...step, diffSignature: "sig-B" });
  assert.equal(other.status, "FAIL"); // different diff signature → breaker not tripped
});

test("buildFailReceipt hard-caps output at ≤180 tokens even when truncated", () => {
  const r = buildFailReceipt("big", Array.from({ length: 200 }, (_, i) => `error line ${i} ${"y".repeat(80)}`).join("\n"));
  assert.ok(r.tokens <= FAIL_RECEIPT_MAX_TOKENS);
  assert.equal(r.truncated, true);
});

// --- AuditLog ---------------------------------------------------------------------------------

test("AuditLog rotates at maxBytes and keeps only the last 50 events in RAM", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-audit-"));
  try {
    const file = join(dir, "audit.jsonl");
    const log = new AuditLog({ file, maxBytes: 600 });
    for (let i = 0; i < 80; i += 1) await log.append({ i, pad: "p".repeat(40) });
    const size = (await stat(file)).size;
    assert.ok(size <= 600, `active log grew past maxBytes (${size})`);
    assert.ok((await stat(join(dir, "audit.1.jsonl"))).size > 0, "rotation produced audit.1.jsonl");
    assert.equal(log.recent().length, AUDIT_RAM_EVENTS); // RAM tail capped at 50
    const lines = (await readFile(file, "utf8")).trim().split("\n");
    assert.ok(lines.length > 0 && lines.every((l) => JSON.parse(l).at), "valid JSONL with timestamps");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Mutex + tracked spawns ----------------------------------------------------------------------

test("createMutex serializes overlapping calls FIFO", async () => {
  const run = createMutex();
  const order = [];
  const slow = run(async () => { order.push("start-a"); await new Promise((r) => setTimeout(r, 60)); order.push("end-a"); });
  const fast = run(async () => { order.push("start-b"); order.push("end-b"); });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ["start-a", "end-a", "start-b", "end-b"]); // no overlap, FIFO order kept
});

test("spawnTracked stall watchdog kills a silent process (stalled=true)", async () => {
  const t0 = Date.now();
  const r = await spawnTracked(process.execPath, ["-e", "setInterval(() => {}, 100)"], { watchdogMs: 250 });
  assert.equal(r.stalled, true);
  assert.ok(Date.now() - t0 < 5_000, "watchdog fired promptly");
});

test("killAllTracked SIGKILLs live process groups", async () => {
  const p = spawnTracked(process.execPath, ["-e", "setInterval(() => {}, 100)"], { watchdogMs: 60_000 });
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(killAllTracked() >= 1);
  const r = await p;
  assert.notEqual(r.code, 0); // process group killed → non-zero exit
});

// --- HTTP server end-to-end -------------------------------------------------------------------------

test("runner HTTP: HMAC-gated endpoints, idempotent /run, escalation over the wire, /kill", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-runner-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;

  // /health: signed request accepted, forged signature rejected.
  const okRes = await fetch(`${base}/health`, { headers: signedHeaders(SECRET, "GET", "/health") });
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).ok, true);
  const badRes = await fetch(`${base}/health`, { headers: { "x-truncador-sig": "f".repeat(64), "x-truncador-timestamp": String(Date.now()) } });
  assert.equal(badRes.status, 401);
  assert.equal((await badRes.json()).error, "BAD_SIGNATURE");

  // /run idempotency: same idempotencyKey → command executes exactly once.
  const counter = join(dir, "runs.txt");
  const cmd = [process.execPath, "-e", `require("fs").appendFileSync(${JSON.stringify(counter)}, "x\\n")`];
  const body = JSON.stringify({ stepId: "step-1", diffSignature: "s", command: cmd, idempotencyKey: "idem-1" });
  const r1 = await fetch(`${base}/run`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/run", body), body });
  const r2 = await fetch(`${base}/run`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/run", body), body });
  assert.deepEqual(await r1.json(), await r2.json()); // identical replayed result
  assert.equal((await readFile(counter, "utf8")).trim().split("\n").length, 1); // ran once only

  // /run escalation over HTTP: same step+diff failing twice → ESCALATION_REQUIRED.
  const failBody = JSON.stringify({ stepId: "qa", diffSignature: "dup", command: [process.execPath, "-e", "process.exit(3)"] });
  const post = (b) => fetch(`${base}/run`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/run", b), body: b }).then((r) => r.json());
  assert.equal((await post(failBody)).status, "FAIL"); // turn 1
  assert.equal((await post(failBody)).status, "ESCALATION_REQUIRED"); // turn 2 → halt

  // /audit returns the RAM tail; /kill reports the killed count.
  const audit = await (await fetch(`${base}/audit`, { headers: signedHeaders(SECRET, "GET", "/audit") })).json();
  assert.ok(Array.isArray(audit.events) && audit.events.length > 0);
  const kill = await (await fetch(`${base}/kill`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/kill"), body: "" })).json();
  assert.equal(kill.ok, true);

  // Unsigned request is rejected.
  assert.equal((await fetch(`${base}/run`, { method: "POST", body: "{}" })).status, 401);
});
