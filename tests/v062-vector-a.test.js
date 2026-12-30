/**
 * Truncador — v0.6.2 Vector A tests (tests/v062-vector-a.test.js)
 *
 * Run with: node --test tests/v062-vector-a.test.js
 * Covers the deck red-team hardening contract:
 *   - scrubText/scrubSnapshot mask absolute paths, Windows paths, secret-ish
 *     keys and over-long prompt fragments from unauthenticated projections.
 *   - /deck/state serves the scrubbed snapshot unsigned and full detail with
 *     a valid HMAC (unit-level via createDeckRoutes + a mock res).
 *   - The bay mutation seam (POST /deck/bay, POST /deck/bay/done) rejects
 *     unsigned callers with 401 AUTH_REQUIRED and accepts signed ones (live);
 *     the read-only GET ring stays open to the deck.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import { createDeckRoutes, scrubText, scrubSnapshot } from "../runner/deck-routes.mjs";

const SECRET = "test-secret-vector-a-0123456789";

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

/** deckRoutes with stub deps whose antibody snapshot carries a sensitive lastError. */
function stubDeck(secret = SECRET) {
  return createDeckRoutes({
    version: "test", secret, audit: { recent: () => [] },
    antibodies: { snapshot: () => [{ id: "ab1", stepId: "s1", status: "fail", lastError: "crash at /home/tye/private/x.js key=sk-abc" }] },
    leases: { leases: () => [] }, nodes: { list: () => [] }, timelapse: { entries: () => [] },
  });
}

test("scrubText masks POSIX + Windows paths and caps long prompt fragments", () => {
  const one = scrubText("edit /home/tye/truncador/runner/deck-routes.mjs now");
  assert.ok(!one.includes("/home/"), "POSIX path masked");
  assert.ok(one.includes("[path]"));
  const win = scrubText("open C:\\Users\\bob\\secret.txt please");
  assert.ok(!win.includes("Users"), "Windows path masked");
  const long = scrubText("x".repeat(500));
  assert.ok(long.length <= 200, "long fragment truncated");
});

test("scrubSnapshot redacts secret-ish keys and scrubs nested strings", () => {
  const out = scrubSnapshot({ apiKey: "sk-live-123", meta: { note: "token at /tmp/secret-note" }, n: 7 });
  assert.equal(out.apiKey, "[redacted]");
  assert.ok(!out.meta.note.includes("/tmp/"), "nested path scrubbed");
  assert.equal(out.n, 7);
});

test("unit: /deck/state is scrubbed unsigned and full with a valid HMAC", async () => {
  const routes = stubDeck();
  const anon = mockRes();
  await routes({ method: "GET", headers: {} }, anon, "/deck/state");
  assert.equal(anon.statusCode, 200);
  assert.ok(!anon.body.includes("/home/"), "unsigned snapshot scrubbed");
  assert.ok(anon.body.includes("[path]"));

  const signed = mockRes();
  await routes({ method: "GET", headers: signedHeaders(SECRET, "GET", "/deck/state") }, signed, "/deck/state");
  assert.equal(signed.statusCode, 200);
  assert.ok(signed.body.includes("/home/tye/private/x.js"), "signed snapshot keeps full detail");
});

test("live: bay mutation seam rejects unsigned callers and accepts signed ones", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-vectora-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;

  const anon = await fetch(`${base}/deck/bay/done`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 1, actions: ["deny"] }),
  });
  assert.equal(anon.status, 401);
  assert.equal((await anon.json()).error, "AUTH_REQUIRED");

  const body = JSON.stringify({ kind: "milestone", title: "halfway", detail: "50% done" });
  const rec = await fetch(`${base}/deck/bay`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/deck/bay", body), body });
  assert.equal(rec.status, 200);
  const ev = (await rec.json()).event;

  const doneBody = JSON.stringify({ id: ev.id, actions: [] });
  const done = await fetch(`${base}/deck/bay/done`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/deck/bay/done", doneBody), body: doneBody });
  assert.equal(done.status, 200);
  assert.equal((await done.json()).event.done, true);

  // The read-only GET ring stays open to the unsigned deck client.
  const list = await fetch(`${base}/deck/bay`);
  assert.equal(list.status, 200);
});