/**
 * Truncador — v0.6.3 native messaging host tests (tests/native-host.test.js)
 *
 * Run with: node --test tests/native-host.test.js
 * Covers: 4-byte LE length-prefixed framing round-trips, allowlist rejection
 * (BAD_CMD / BAD_JSON / FRAME_TOO_LARGE), /health "any answer is up" rule,
 * PID lifecycle on `stop` (SIGTERM via TRUNCADOR_PID_FILE seam) and the
 * systemd unit + LaunchAgent plist + browser manifest templates from setup.mjs.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { systemdUserUnit, launchAgentPlist, chromiumManifest, firefoxManifest } from "../scripts/setup.mjs";

const HOST = new URL("../runner/native-host.mjs", import.meta.url).pathname;
const ENV_OFFLINE = { TRUNCADOR_HEALTH_URL: "http://127.0.0.1:1/health" }; // port 1: always refused

/** One length-prefixed JSON frame, exactly like chrome.runtime.sendNativeMessage writes it. */
function frame(obj) {
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length, 0);
  return Buffer.concat([len, body]);
}

/** Spawn the host with env seams, write raw frame buffers, resolve with every parsed reply. */
function talk(frames, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [HOST], { env: { ...process.env, ...env } });
    const replies = [];
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("native host timed out")); }, 8000);
    child.stdout.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) break; // partial frame: wait for the rest
        replies.push(JSON.parse(buf.subarray(4, 4 + len).toString("utf8")));
        buf = buf.subarray(4 + len);
      }
    });
    child.on("error", reject);
    child.on("close", (code) => { clearTimeout(timer); resolve({ replies, code }); });
    child.stdin.on("error", () => {}); // host may exit before we finish writing (FRAME_TOO_LARGE) — not our failure
    for (const f of frames) child.stdin.write(f);
    child.stdin.end();
  });
}

test("status round-trips one frame and reports offline when /health refuses", async () => {
  const { replies } = await talk([frame({ cmd: "status" })], ENV_OFFLINE);
  assert.deepEqual(replies, [{ ok: true, running: false }]);
});

test("frames written together are answered in order (serialized queue)", async () => {
  const { replies } = await talk([frame({ cmd: "status" }), frame({ cmd: "nope" })], ENV_OFFLINE);
  assert.equal(replies.length, 2);
  assert.deepEqual(replies[0], { ok: true, running: false });
  assert.equal(replies[1].error, "BAD_CMD");
});

test("allowlist rejects anything outside start|stop|status", async () => {
  const { replies } = await talk([frame({ cmd: "shutdown" }), frame({})], ENV_OFFLINE);
  assert.deepEqual(replies.map((r) => r.error), ["BAD_CMD", "BAD_CMD"]);
});

test("malformed JSON body becomes BAD_JSON, not a crash", async () => {
  const raw = Buffer.from("{not json", "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(raw.length, 0);
  const { replies } = await talk([Buffer.concat([len, raw])], ENV_OFFLINE);
  assert.equal(replies[0].error, "BAD_JSON");
});

test("oversized frame is refused with FRAME_TOO_LARGE and exit code 1", async () => {
  const header = Buffer.alloc(4);
  header.writeUInt32LE(5000, 0); // > MAX_FRAME (4096) — no payload needed, the header alone trips it
  const { replies, code } = await talk([header], ENV_OFFLINE);
  assert.equal(replies[0].error, "FRAME_TOO_LARGE");
  assert.equal(code, 1);
});

test("status counts a 401 /health answer as running and echoes the pid file", async (t) => {
  const srv = createServer((req, res) => { res.statusCode = 401; res.end("{}"); }); // signature-gated: still "up"
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  t.after(() => { srv.close(); srv.closeAllConnections(); }); // undici keep-alive sockets would stall close()
  const dir = await mkdtemp(join(tmpdir(), "truncador-nm-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pidFile = join(dir, "runner.pid");
  await writeFile(pidFile, `${process.pid}\n`, "utf8");
  const { replies } = await talk([frame({ cmd: "status" })], {
    TRUNCADOR_HEALTH_URL: `http://127.0.0.1:${srv.address().port}/health`, TRUNCADOR_PID_FILE: pidFile,
  });
  assert.deepEqual(replies, [{ ok: true, running: true, pid: process.pid }]);
});

test("stop SIGTERMs the PID from the pid file", async (t) => {
  if (process.platform === "win32") return; // POSIX signal semantics only
  const dir = await mkdtemp(join(tmpdir(), "truncador-nm-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pidFile = join(dir, "runner.pid");
  const victim = spawn("sleep", ["30"], { stdio: "ignore" });
  await writeFile(pidFile, `${victim.pid}\n`, "utf8");
  const exited = new Promise((resolve) => victim.on("exit", (code, signal) => resolve({ code, signal }))); // attach before the kill, or the one-shot event is missed
  const { replies } = await talk([frame({ cmd: "stop" })], { TRUNCADOR_PID_FILE: pidFile, ...ENV_OFFLINE });
  assert.deepEqual(replies, [{ ok: true, running: false }]);
  const exit = await exited;
  assert.equal(exit.signal, "SIGTERM");
});

test("stop without a pid file is still an idempotent success", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-nm-"));
  const { replies } = await talk([frame({ cmd: "stop" })], { TRUNCADOR_PID_FILE: join(dir, "absent.pid"), ...ENV_OFFLINE });
  await rm(dir, { recursive: true, force: true });
  assert.deepEqual(replies, [{ ok: true, running: false }]);
});

test("service + manifest templates target the runner and the com.truncador.runner host", () => {
  const unit = systemdUserUnit();
  assert.match(unit, /\[Service\]/);
  assert.match(unit, /ExecStart=.*truncador-runner\.mjs/);
  assert.match(unit, /WorkingDirectory=/);
  assert.match(unit, /WantedBy=default\.target/);
  const plist = launchAgentPlist();
  assert.match(plist, /<key>Label<\/key>\n<string>com\.truncador\.runner<\/string>/);
  assert.match(plist, /RunAtLoad/);
  const cm = JSON.parse(chromiumManifest("/tmp/native-host.sh", "abcdefghijklmnop"));
  assert.equal(cm.name, "com.truncador.runner");
  assert.equal(cm.type, "stdio");
  assert.deepEqual(cm.allowed_origins, ["chrome-extension://abcdefghijklmnop/"]);
  const fm = JSON.parse(firefoxManifest("/tmp/native-host.sh"));
  assert.deepEqual(fm.allowed_extensions, ["truncador@local-first.dev"]);
});