/**
 * Truncador — Pass 2A security hardening tests (tests/security-hardening-a.test.js)
 *
 * Run with: node --test tests/security-hardening-a.test.js
 * Covers the v0.4.0-dev Pass 2A contract:
 *   - Ed25519 ZK peer handshake: challenge → sign → verify → token, single-use
 *     nonces (replay rejected), tampered proofs / unknown challenges / id swaps.
 *   - Anti-DNS-rebinding gate: strict Host allowlist, extension-only Origin,
 *     Sec-Fetch-Site cross-site rejection — unit + live over 127.0.0.1.
 *   - Body cap: unsigned oversized POST → 413 BODY_TOO_LARGE (gate runs before auth).
 *   - Podman jail flags (--cap-drop=ALL, no-new-privileges, --read-only, pids cap,
 *     noexec/nosuid tmpfs) + TRUNCADOR_SECRET stripped from the child env.
 *   - resolveBootSecret: env pin wins; a valid 0600 secret is reused across boots (rotate on demand).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest, resolveBootSecret } from "../runner/truncador-runner.mjs";
import { hostGateOk, allowedOrigins, MAX_BODY_BYTES, SLOWLORIS_TIMEOUT_MS } from "../runner/http-gate.mjs";
import { generatePeerKeyPair, signChallenge, createZkPeerAuth } from "../runner/zk-peer-auth.mjs";
import { buildSandboxCommand, sanitizedEnv } from "../runner/sandbox-runner.mjs";

const SECRET = "test-secret-0123456789abcdef";

/** Build valid X-Truncador-Sig / X-Truncador-Timestamp headers for a request. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

/** Raw node:http request (fetch forbids overriding Host) → { status, headers, body }. */
function rawRequest(port, { method = "GET", path = "/health", headers = {}, body = "" } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

// --- Ed25519 ZK peer handshake ---------------------------------------------------------------

test("zk: Ed25519 challenge → sign → verify issues a token; the nonce is single-use", () => {
  const zk = createZkPeerAuth();
  const keys = generatePeerKeyPair();
  assert.match(keys.publicKey, /^[0-9a-f]{88}$/); // SPKI DER, 44 bytes
  assert.match(keys.secretKey, /^[0-9a-f]{96}$/); // PKCS8 DER, 48 bytes
  const ch = zk.handle("/nodes/zk-challenge", { id: "peer-1" });
  assert.equal(ch.status, 200);
  assert.match(ch.body.nonce, /^[0-9a-f]{32}$/);
  const proof = signChallenge(keys.secretKey, keys.publicKey, ch.body.nonce, ch.body.timestamp);
  const payload = { id: "peer-1", publicKey: keys.publicKey, nonce: ch.body.nonce, timestamp: ch.body.timestamp, ...proof };
  const okRes = zk.handle("/nodes/zk-verify", payload);
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.ok, true);
  assert.match(okRes.body.token, /^[0-9a-f]{48}$/);
  assert.deepEqual(zk.verifyToken(okRes.body.token), { id: "peer-1", expiresAt: okRes.body.expiresAt });
  const replay = zk.handle("/nodes/zk-verify", payload); // same nonce again → rejected
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error, "NONCE_REPLAYED");
});

test("zk: tampered proof, unknown nonce and id swap are all rejected", () => {
  const zk = createZkPeerAuth();
  const keys = generatePeerKeyPair();
  const other = generatePeerKeyPair();
  const ch = zk.handle("/nodes/zk-challenge", { id: "peer-1" });
  const proof = signChallenge(keys.secretKey, keys.publicKey, ch.body.nonce, ch.body.timestamp);
  const tamperedR = (proof.R[0] === "0" ? "1" : "0") + proof.R.slice(1); // flip one hex char
  const badProof = zk.handle("/nodes/zk-verify", { id: "peer-1", publicKey: keys.publicKey,
    nonce: ch.body.nonce, timestamp: ch.body.timestamp, R: tamperedR, s: proof.s });
  assert.equal(badProof.status, 401);
  assert.equal(badProof.body.error, "BAD_PROOF");
  const unknown = zk.handle("/nodes/zk-verify", { id: "peer-1", publicKey: other.publicKey,
    nonce: "a".repeat(32), timestamp: Date.now(), R: proof.R, s: proof.s });
  assert.equal(unknown.body.error, "UNKNOWN_CHALLENGE"); // shape-valid, never issued
  const swapped = zk.handle("/nodes/zk-verify", { id: "peer-2", publicKey: keys.publicKey,
    nonce: ch.body.nonce, timestamp: ch.body.timestamp, ...proof });
  assert.equal(swapped.body.error, "ID_MISMATCH"); // challenge bound to peer-1
});

// --- Anti-DNS-rebinding gate (pure) ------------------------------------------------------------

test("hostGateOk: strict Host allowlist + extension-only Origin + no cross-site fetches", () => {
  const reqWith = (headers) => ({ headers });
  assert.equal(MAX_BODY_BYTES, 1_000_000);
  assert.equal(SLOWLORIS_TIMEOUT_MS, 5_000);
  const host = "127.0.0.1", port = 4999; // pretend bound pair
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}` }), host, port), true); // bound pair
  assert.equal(hostGateOk(reqWith({ host: "127.0.0.1:4815" }), host, port), true); // canonical
  assert.equal(hostGateOk(reqWith({ host: "localhost:4815" }), host, port), true);
  assert.equal(hostGateOk(reqWith({ host: "truncador.evil.example.com" }), host, port), false); // rebinding
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}.evil.example.com` }), host, port), false);
  assert.equal(hostGateOk(reqWith({}), host, port), false); // missing Host
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: "chrome-extension://abc" }), host, port), true);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: "moz-extension://def" }), host, port), true);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: "https://evil.example.com" }), host, port), false);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, "sec-fetch-site": "cross-site" }), host, port), false);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, "sec-fetch-site": "same-origin" }), host, port), true);
});

test("hostGateOk v0.6.2: loopback Origins allowed for the deck PWA; rebinding still blocked", () => {
  const reqWith = (headers) => ({ headers });
  const host = "127.0.0.1", port = 4999;
  // host === 127.0.0.1 → the bound-host origin collapses into the canonical one (Set dedupes)
  assert.deepEqual([...allowedOrigins(host, port)].sort(), [
    `http://127.0.0.1:${port}`, `http://localhost:${port}`,
  ].sort());
  assert.ok(allowedOrigins("0.0.0.0", 4815).has("http://0.0.0.0:4815")); // bound host always included
  // Deck cockpit same-origin fetches now pass…
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}` }), host, port), true);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: `http://localhost:${port}` }), host, port), true);
  // …but only alongside the strict Host allowlist — a rebinding Host never gets this far.
  assert.equal(hostGateOk(reqWith({ host: "evil.example.com", origin: `http://127.0.0.1:${port}` }), host, port), false);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: "http://evil.example.com" }), host, port), false);
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: "https://127.0.0.1:4815" }), host, port), false); // scheme+port must match
  assert.equal(hostGateOk(reqWith({ host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "cross-site" }), host, port), false);
});

// --- Podman jail + env hygiene -------------------------------------------------------------------

test("sandbox: hardened argv — cap-drop, no-new-privs, read-only rootfs, pids cap, noexec tmpfs", () => {
  const { cmd, args } = buildSandboxCommand({ runtime: "podman", testFiles: ["tests/a.test.js"] });
  assert.equal(cmd, "podman");
  const flat = args.join(" ");
  for (const flag of ["--cap-drop=ALL", "--security-opt=no-new-privileges", "--read-only", "--pids-limit=64",
    "--network=none", "/tmp:rw,noexec,nosuid,size=64m"]) {
    assert.ok(flat.includes(flag), `missing jail flag ${flag}`);
  }
  assert.ok(!flat.includes("rw,exec"), "the old exec-able tmpfs scratch must be gone");
  assert.deepEqual(args.slice(-3), ["node", "--test", "tests/a.test.js"]); // bump-test contract
});

test("sanitizedEnv strips TRUNCADOR_SECRET but keeps every other variable", () => {
  const env = sanitizedEnv({ PATH: "/usr/bin", TRUNCADOR_SECRET: "s3cr3t", HOME: "/root" });
  assert.deepEqual(env, { PATH: "/usr/bin", HOME: "/root" });
});

// --- Boot secret rotation ------------------------------------------------------------------------

test("resolveBootSecret: env pin wins; a valid 0600 secret is reused across boots; rotate only on demand", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-secret-"));
  const file = join(dir, "runner.secret");
  try {
    process.env.TRUNCADOR_SECRET = "pinned-from-env";
    assert.deepEqual(resolveBootSecret(file), { secret: "pinned-from-env", rotated: false });
    assert.equal(existsSync(file), false); // the env path never touches disk
    delete process.env.TRUNCADOR_SECRET;
    writeFileSync(file, "stale\n", { mode: 0o644 }); // pre-existing file too short to be a valid secret
    const a = resolveBootSecret(file);
    assert.equal(a.rotated, true); // invalid content → fresh rotation
    assert.match(a.secret, /^[0-9a-f]{64}$/);
    assert.equal(statSync(file).mode & 0o777, 0o600); // chmod forces 0600 even pre-existing
    assert.equal(readFileSync(file, "utf8").trim(), a.secret);
    const b = resolveBootSecret(file);
    assert.equal(b.secret, a.secret); // v0.6.2: the persisted secret survives the next boot
    assert.equal(b.reused, true);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    writeFileSync(file, "x".repeat(40) + "\n", { mode: 0o644 }); // valid >=32-char secret, world-readable
    const c = resolveBootSecret(file, { rotate: true }); // --rotate-secret forces fresh entropy
    assert.equal(c.rotated, true);
    assert.notEqual(c.secret, a.secret);
    const d = resolveBootSecret(file); // ...and the rotated secret is reused like any other
    assert.equal(d.secret, c.secret);
  } finally {
    delete process.env.TRUNCADOR_SECRET;
    await rm(dir, { recursive: true, force: true });
  }
});

// --- Live HTTP gate + body cap ---------------------------------------------------------------------

test("live: rebinding Host / evil Origin / cross-site → 403; extension Origin passes; 1.1 MB → 413", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-gate-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;

  // fetch cannot override Host → node:http carries the rebinding-domain Host header.
  const evilHost = await rawRequest(runner.port, { headers: { host: "truncador.evil.example.com" } });
  assert.equal(evilHost.status, 403);
  assert.equal(JSON.parse(evilHost.body).error, "HOST_REJECTED");

  const evilOrigin = await fetch(`${base}/health`, { headers: { ...signedHeaders(SECRET, "GET", "/health"), origin: "https://evil.example.com" } });
  assert.equal(evilOrigin.status, 403);
  const crossSite = await fetch(`${base}/health`, { headers: { ...signedHeaders(SECRET, "GET", "/health"), "sec-fetch-site": "cross-site" } });
  assert.equal(crossSite.status, 403);

  // A chrome-extension Origin with a valid signature reaches the route (200): pass-through proven.
  const ext = await fetch(`${base}/health`, { headers: { ...signedHeaders(SECRET, "GET", "/health"), origin: "chrome-extension://truncador" } });
  assert.equal(ext.status, 200);

  // Unsigned oversized POST → 413 before any signature check (gate → body cap → auth order).
  const big = await fetch(`${base}/run`, { method: "POST", body: "x".repeat(MAX_BODY_BYTES + 100_000) });
  assert.equal(big.status, 413);
  assert.equal((await big.json()).error, "BODY_TOO_LARGE");

  // Both rejection classes land in the audit trail.
  const audit = await (await fetch(`${base}/audit`, { headers: signedHeaders(SECRET, "GET", "/audit") })).json();
  const types = audit.events.map((e) => e.type);
  assert.ok(types.includes("host-reject"), "host-reject audited");
  assert.ok(types.includes("body-reject"), "body-reject audited");
});

test("live v0.6.2: OPTIONS preflight → 204 with scoped CORS; never host-reject/auth spam", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-cors-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });

  // Exactly what a chrome-extension:// page sends before its signed POST /run.
  const pre = await rawRequest(runner.port, { method: "OPTIONS", path: "/run", headers: {
    origin: "chrome-extension://truncador",
    "access-control-request-method": "POST",
    "access-control-request-headers": "content-type,x-truncador-sig,x-truncador-timestamp",
  } });
  assert.equal(pre.status, 204);
  assert.equal(pre.body, "");
  assert.equal(pre.headers["access-control-allow-origin"], "chrome-extension://truncador"); // echoed, never *
  assert.equal(pre.headers["access-control-allow-methods"], "GET, POST, OPTIONS");
  for (const h of ["Content-Type", "X-Truncador-Timestamp", "X-Truncador-Signature"]) {
    assert.ok(String(pre.headers["access-control-allow-headers"]).includes(h), `allow-headers missing ${h}`);
  }
  assert.equal(pre.headers.vary, "Origin");

  // The preflight must not pollute the audit trail: no host-reject, no auth-reject.
  const audit = await (await fetch(`http://127.0.0.1:${runner.port}/audit`, { headers: signedHeaders(SECRET, "GET", "/audit") })).json();
  const types = audit.events.map((e) => e.type);
  assert.ok(!types.includes("host-reject"), "preflight never trips the Host gate");
  assert.ok(!types.includes("auth-reject"), "preflight is answered before signature verification");
});
