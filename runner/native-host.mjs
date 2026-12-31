/** Truncador — Native Messaging host (runner/native-host.mjs). v0.6.3: one-click Start/Stop Runner for the
 * extension via chrome.runtime.sendNativeMessage("com.truncador.runner", {cmd}). stdio framing is 4-byte
 * little-endian length-prefixed JSON (max frame 4096 bytes); the allowlist is "start" | "stop" | "status".
 * /health answering with ANY HTTP response (even 401) counts as runner up — only a refused socket is offline.
 * Env seams for tests: TRUNCADOR_HEALTH_URL, TRUNCADOR_PID_FILE, TRUNCADOR_RUNNER_SCRIPT. */

"use strict";

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_FRAME = 4096; // Chrome/Firefox cap our own messages far below this; anything bigger is hostile
const ALLOWED_CMDS = new Set(["start", "stop", "status"]);
const HERE = dirname(fileURLToPath(import.meta.url));
const HEALTH_URL = process.env.TRUNCADOR_HEALTH_URL || "http://127.0.0.1:4815/health";
const PID_FILE = process.env.TRUNCADOR_PID_FILE || join(homedir(), ".config", "truncador", "runner.pid");
const RUNNER_SCRIPT = process.env.TRUNCADOR_RUNNER_SCRIPT || join(HERE, "truncador-runner.mjs");

/** Write one length-prefixed JSON frame to stdout — the only channel the browser reads. */
function send(msg) {
  const body = Buffer.from(JSON.stringify(msg), "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([len, body]));
}

/** Probe /health: any HTTP answer (200 or 401) means up; a refused socket or timeout means offline. */
async function probeHealth(timeoutMs = 300) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try { await fetch(HEALTH_URL, { signal: ctl.signal }); return true; }
  catch (err) { return false; }
  finally { clearTimeout(timer); }
}

/** Read the runner PID written at boot; null when absent or malformed. */
function readPid() {
  try {
    const n = Number.parseInt(readFileSync(PID_FILE, "utf8").trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (err) { return null; }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** One allowlisted command → one reply object. Never throws: failures become {ok:false,error}. */
async function handle(msg) {
  const cmd = msg && msg.cmd;
  if (!ALLOWED_CMDS.has(cmd)) return { ok: false, error: "BAD_CMD" };
  if (cmd === "status") {
    const running = await probeHealth();
    const pid = running ? readPid() : null;
    return pid ? { ok: true, running, pid } : { ok: true, running };
  }
  if (cmd === "start") {
    if (!(await probeHealth())) {
      const child = spawn(process.execPath, [RUNNER_SCRIPT], { detached: true, stdio: "ignore" });
      child.on("error", () => {}); // ENOENT etc. must not crash the host — the health poll below reports it
      child.unref(); // the runner must outlive this short-lived host process
      const deadline = Date.now() + 2000; // wait up to 2s for /health before answering
      while (Date.now() < deadline && !(await probeHealth(200))) await sleep(100);
    }
    return { ok: true, running: await probeHealth() };
  }
  const pid = readPid(); // stop: SIGTERM the PID the runner wrote at boot
  if (pid) { try { process.kill(pid, "SIGTERM"); } catch (err) { /* already gone */ } }
  return { ok: true, running: false };
}

// --- stdio framing loop -------------------------------------------------------------------------------

let buf = Buffer.alloc(0);
let queue = Promise.resolve(); // serialize frame handling: an async reply must never interleave with the next chunk

async function consume(chunk) {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= 4) {
    const len = buf.readUInt32LE(0);
    if (len > MAX_FRAME) { send({ ok: false, error: "FRAME_TOO_LARGE" }); process.exit(1); }
    if (buf.length < 4 + len) break; // wait for the rest of the frame to arrive
    const raw = buf.subarray(4, 4 + len).toString("utf8");
    buf = buf.subarray(4 + len);
    let reply;
    try { reply = await handle(JSON.parse(raw)); }
    catch (err) { reply = { ok: false, error: "BAD_JSON" }; }
    send(reply);
  }
}

process.stdin.on("data", (chunk) => { queue = queue.then(() => consume(chunk)); });
process.stdin.on("end", () => { queue = queue.then(() => process.exit(0)); }); // drain pending frames before quitting
process.stdin.on("error", () => process.exit(1));
