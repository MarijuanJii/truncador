/**
 * Truncador — Pass 2 tests (tests/sandbox-observer-bump.test.js)
 *
 * Run with: node --test tests/sandbox-observer-bump.test.js
 * Covers scripts/bump-version.mjs (SemVer validation, lockstep bump over temp
 * fixtures, drift detection feeding the audit check), runner/sandbox-runner.mjs
 * (hardened argv: --network=none / :ro mount / --memory=512m, path-traversal
 * rejection, mocked execution receipts, graceful sandbox_unavailable → 503) and
 * runner/observer-probe.mjs (image validation, multimodal payload shape, verdict
 * parsing, selectNodeForRole("observer") routing with signed HTTP + slot release).
 * No real container runtime or llama-server is required — everything goes through
 * the injectable seams.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { createRunner, signRequest } from "../runner/truncador-runner.mjs";
import { validateSemVer, bumpVersion, findVersionDrift } from "../scripts/bump-version.mjs";
import { buildSandboxCommand, runSandboxed, detectRuntime, createSandboxHandler, TAIL_CHARS } from "../runner/sandbox-runner.mjs";
import { validateImageFile, buildChatPayload, parseVerdict, createObserverProbe, MAX_IMAGE_BYTES } from "../runner/observer-probe.mjs";

const SECRET = "pass2-test-secret-0123456789abcdef";
const BUMP_CLI = fileURLToPath(new URL("../scripts/bump-version.mjs", import.meta.url));

/** Build valid X-Truncador-Sig / X-Truncador-Timestamp headers for a request. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

/** Temp repo with all six versioned files at `version` (bump fixtures). */
async function fixtureRoot(version = "0.0.1") {
  const root = await mkdtemp(join(tmpdir(), "trunc-bump-"));
  const files = {
    "package.json": `{ "name": "t", "version": "${version}" }\n`,
    "extension/manifest.json": `{ "version": "${version}" }\n`,
    "extension/popup.js": `const backup = { version: "${version}" };\n`,
    "extension/protocol.js": `const VERSION = "${version}";\n`,
    "runner/truncador-runner.mjs": `export const RUNNER_VERSION = "${version}";\n`,
    "extension/popup.html": `<span class="version version-badge">v${version}</span>\n`,
  };
  for (const [rel, text] of Object.entries(files)) {
    await mkdir(join(root, rel, ".."), { recursive: true });
    await writeFile(join(root, rel), text);
  }
  return root;
}

// --- bump-version: SemVer validation + lockstep ------------------------------------------

test("bump: validateSemVer accepts x.y.z(-pre) and rejects everything else", () => {
  for (const good of ["0.3.1", "1.0.0", "12.34.56", "0.3.1-dev", "1.0.0-rc.1", "2.0.0-alpha.1.b"]) {
    assert.equal(validateSemVer(good), true, `should accept ${good}`);
  }
  for (const bad of ["", "1.2", "v1.2.3", "1.2.3 ", "1.2.3-RC", "1.2.3-", "03.0.0-dev_1", null, undefined]) {
    assert.equal(validateSemVer(bad), false, `should reject ${JSON.stringify(bad)}`);
  }
});

test("bump: lockstep rewrite of all six files; drift detection catches tampering", async () => {
  const root = await fixtureRoot("0.0.1");
  const res = bumpVersion("0.4.0", root);
  assert.equal(res.version, "0.4.0");
  assert.equal(res.updated.length, 6); // every versioned file touched in one pass
  assert.deepEqual(findVersionDrift(root), []); // perfect lockstep after the bump
  await writeFile(join(root, "extension/protocol.js"), 'const VERSION = "9.9.9";\n'); // simulate drift
  const drifts = findVersionDrift(root);
  assert.equal(drifts.length, 1);
  assert.equal(drifts[0].file, "extension/protocol.js");
  assert.equal(drifts[0].found, "9.9.9");
  assert.equal(drifts[0].expected, "0.4.0"); // audit.mjs fails immediately on this
  await rm(root, { recursive: true, force: true });
});

test("bump: CLI exits non-zero on an invalid SemVer target", () => {
  const bad = spawnSync(process.execPath, [BUMP_CLI, "not-a-version"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /invalid SemVer/);
});

// --- sandbox-runner: hardened argv + receipts ----------------------------------------------

test("sandbox: buildSandboxCommand carries the isolation contract", () => {
  const { cmd, args } = buildSandboxCommand({ runtime: "podman", repo: "/repo/x", testFiles: ["tests/a.test.js"] });
  assert.equal(cmd, "podman");
  const flat = [cmd, ...args].join(" ");
  assert.match(flat, /--network=none/); // zero egress from inside the container
  assert.ok(args.includes("/repo/x:/workspace:ro,Z")); // read-only repo mount (+ selinux Z)
  assert.ok(args.includes("--memory=512m") && args.includes("--cpus=1")); // bounded resources
  assert.deepEqual(args.slice(-3), ["node", "--test", "tests/a.test.js"]); // bounded test run
  assert.throws(() => buildSandboxCommand({ runtime: "runc" }), /unknown runtime/);
});

test("sandbox: path traversal and absolute test paths are rejected before exec", async () => {
  let execCalled = false;
  const execImpl = async () => { execCalled = true; return { code: 0, stdout: "", stderr: "" }; };
  for (const bad of [["../etc/passwd"], ["/etc/passwd"], ["tests/../../x"]]) {
    const out = await runSandboxed({ runtime: "podman", testFiles: bad, execImpl });
    assert.match(out.error, /unsafe test path/);
    assert.equal(out.isolated, false);
  }
  assert.equal(execCalled, false); // never reached the container runtime
});

test("sandbox: mocked execution returns a token-safe receipt with tails", async () => {
  const seen = [];
  const receipt = await runSandboxed({
    runtime: "docker", testFiles: ["tests/"], timeoutMs: 5_000,
    execImpl: async (cmd, args, o) => { seen.push({ cmd, args, o }); return { code: 3, stdout: "ok".repeat(5_000), stderr: "warn" }; },
  });
  assert.equal(seen[0].cmd, "docker");
  assert.equal(seen[0].o.timeoutMs, 5_000); // wall clock forwarded (capped ≤30s inside)
  assert.equal(receipt.exitCode, 3);
  assert.equal(receipt.isolated, true);
  assert.ok(receipt.durationMs >= 0);
  assert.ok(receipt.stdoutTail.length <= TAIL_CHARS); // surgical tails, not full logs
  assert.equal(receipt.stderrTail, "warn");
});

test("sandbox: no runtime → sandbox_unavailable, never a host fallback", async () => {
  const out = await runSandboxed({ runtime: null });
  assert.equal(out.error, "sandbox_unavailable");
  assert.equal(out.isolated, false);
  assert.equal(detectRuntime(""), null); // empty PATH finds nothing
  const binDir = await mkdtemp(join(tmpdir(), "trunc-bin-"));
  await writeFile(join(binDir, "podman"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(binDir, "podman"), 0o755);
  assert.equal(detectRuntime(binDir), "podman"); // podman wins over docker on PATH
  await rm(binDir, { recursive: true, force: true });
});

test("sandbox: handler maps unavailable → 503 and success → 200 with audit events", async () => {
  const events = [];
  const audit = { append: async (e) => { events.push(e); } };
  const un = await createSandboxHandler({ audit, runtime: null })({});
  assert.equal(un.status, 503);
  assert.equal(un.body.error, "sandbox_unavailable");
  assert.ok(events.some((e) => e.type === "sandbox-unavailable"));
  const okH = await createSandboxHandler({ audit, runtime: "podman", execImpl: async () => ({ code: 0, stdout: "# pass 42", stderr: "" }) })({ testFiles: ["tests/"] });
  assert.equal(okH.status, 200);
  assert.equal(okH.body.isolated, true);
  assert.ok(events.some((e) => e.type === "sandbox-run" && e.exitCode === 0));
});

// --- observer-probe: images, payload, routing ----------------------------------------------

test("observer: image validation enforces type, existence and the 4 MB ceiling", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trunc-img-"));
  const png = join(dir, "shot.png");
  await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  assert.deepEqual(validateImageFile(png), { path: png, mime: "image/png", bytes: 4 });
  const gif = join(dir, "anim.gif");
  await writeFile(gif, Buffer.from("GIF89a"));
  assert.throws(() => validateImageFile(gif), { code: "IMAGE_TYPE" });
  await assert.rejects(async () => validateImageFile(join(dir, "nope.png")), { code: "IMAGE_NOT_FOUND" });
  const huge = join(dir, "huge.webp");
  await writeFile(huge, Buffer.alloc(MAX_IMAGE_BYTES + 1));
  await assert.rejects(async () => validateImageFile(huge), { code: "IMAGE_TOO_LARGE" });
  await rm(dir, { recursive: true, force: true });
});

test("observer: multimodal payload is compact OpenAI-compatible with max_tokens 180", () => {
  const payload = buildChatPayload({ dataUri: "data:image/png;base64,AAAA" });
  assert.equal(payload.max_tokens, 180); // verdict budget
  assert.equal(payload.stream, false);
  const parts = payload.messages[0].content;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].type, "text");
  assert.equal(parts[1].image_url.url, "data:image/png;base64,AAAA");
});

test("observer: parseVerdict tolerates fences and degrades safely on garbage", () => {
  assert.deepEqual(parseVerdict('{"pass":true,"summary":"clean","issues":[]}'),
    { pass: true, summary: "clean", issues: [] });
  const fenced = parseVerdict('```json\n{"pass":false,"summary":"broken","issues":["cta clipped"]}\n```');
  assert.equal(fenced.pass, false);
  assert.deepEqual(fenced.issues, ["cta clipped"]);
  const junk = parseVerdict("the layout looks fine to me");
  assert.equal(junk.pass, false); // unknown → not a pass
  assert.deepEqual(junk.issues, ["unparseable observer verdict"]);
});

test("observer: routes via selectNodeForRole('observer') over signed HTTP, releases the slot", async () => {
  const calls = { selects: [], releases: [], fetches: [] };
  const registry = {
    selectNodeForRole: (role, o) => { calls.selects.push({ role, o }); return { id: "obs-1", url: "http://node-a:8081/" }; },
    release: (id) => { calls.releases.push(id); },
  };
  const fetchImpl = async (url, init) => {
    calls.fetches.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"pass":true,"summary":"ok","issues":[]}' } }] }) };
  };
  const dir = await mkdtemp(join(tmpdir(), "trunc-img-"));
  const png = join(dir, "shot.png");
  await writeFile(png, Buffer.from([1, 2, 3]));
  const probe = createObserverProbe({ registry, fetchImpl, secret: SECRET });
  const verdict = await probe.inspect({ imagePath: png });
  assert.deepEqual(verdict, { pass: true, summary: "ok", issues: [], nodeId: "obs-1" });
  assert.equal(calls.selects[0].role, "observer"); // role-routed, slot acquired
  assert.equal(calls.selects[0].o.acquire, true);
  assert.equal(calls.fetches[0].url, "http://node-a:8081/v1/chat/completions"); // trailing slash trimmed
  const body = JSON.parse(calls.fetches[0].init.body);
  assert.equal(body.max_tokens, 180);
  assert.match(calls.fetches[0].init.headers["x-truncador-sig"], /^[0-9a-f]{64}$/); // signed peer call
  const ts = calls.fetches[0].init.headers["x-truncador-timestamp"];
  assert.equal(calls.fetches[0].init.headers["x-truncador-sig"],
    signRequest(SECRET, Number(ts), "POST", "/v1/chat/completions", calls.fetches[0].init.body));
  assert.deepEqual(calls.releases, ["obs-1"]); // slot handed back even on success
  await rm(dir, { recursive: true, force: true });
});

test("observer: no observer node → NO_OBSERVER_NODE without touching the wire", async () => {
  let fetched = false;
  const registry = { selectNodeForRole: () => null, release: () => assert.fail("no slot to release") };
  const probe = createObserverProbe({ registry, fetchImpl: async () => { fetched = true; } });
  const dir = await mkdtemp(join(tmpdir(), "trunc-img-"));
  const png = join(dir, "s.png");
  await writeFile(png, Buffer.from([9]));
  assert.deepEqual(await probe.inspect({ imagePath: png }), { error: "NO_OBSERVER_NODE", isolated: false });
  assert.equal(fetched, false);
  await rm(dir, { recursive: true, force: true });
});

// --- HTTP integration through createRunner ---------------------------------------------------

async function withRunner(opts, fn) {
  const dir = await mkdtemp(join(tmpdir(), "trunc-run-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir, ...opts });
  await runner.listen();
  try { return await fn(runner); } finally { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); }
}

const post = (runner, path, body) => fetch(`http://127.0.0.1:${runner.port}${path}`,
  { method: "POST", headers: signedHeaders(SECRET, "POST", path, body), body });

test("HTTP: POST /sandbox/run answers 503 sandbox_unavailable when no runtime exists", async () => {
  await withRunner({ sandboxRuntime: null }, async (runner) => {
    const res = await post(runner, "/sandbox/run", "{}");
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "sandbox_unavailable"); // never host-executes
    const unsigned = await fetch(`http://127.0.0.1:${runner.port}/sandbox/run`, { method: "POST", body: "{}" });
    assert.equal(unsigned.status, 401); // HMAC gate still applies to the new route
  });
});

test("HTTP: POST /observer/inspect validates images and routes a verdict end-to-end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trunc-img-"));
  const png = join(dir, "shot.png");
  await writeFile(png, Buffer.from([0x89, 0x50]));
  const fetches = [];
  const fetchImpl = async (url, init) => {
    fetches.push(url);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"pass":true,"summary":"ui intact","issues":[]}' } }] }) };
  };
  await withRunner({ nodeRegistry: { localUrl: "http://127.0.0.1:8081", localRoles: ["workhorse", "observer"], envRaw: "", nodesFile: join(dir, "none.json") }, fetchImpl }, async (runner) => {
    runner.nodes.heartbeat("local", { status: "online", slotsIdle: 1 }); // observer-capable + idle slot
    const res = await post(runner, "/observer/inspect", JSON.stringify({ imagePath: png }));
    assert.equal(res.status, 200);
    const verdict = await res.json();
    assert.deepEqual(verdict, { pass: true, summary: "ui intact", issues: [], nodeId: "local" });
    assert.equal(fetches[0], "http://127.0.0.1:8081/v1/chat/completions"); // local llama-server
    const bad = await post(runner, "/observer/inspect", JSON.stringify({ imagePath: join(dir, "ghost.png") }));
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error, "IMAGE_NOT_FOUND");
  });
  await rm(dir, { recursive: true, force: true });
});
