#!/usr/bin/env node
/**
 * Truncador — one-click stack doctor (scripts/doctor.mjs)
 * v0.3.0-dev Pass 1: checks the whole local AI stack in well under ~1.5s and
 * prints a ✅ / ⚠️ / ❌ checklist with copy-pasteable fix commands:
 *   - runner daemon (127.0.0.1:4815): signed /health + /nodes capability registry
 *     with 👑 host / 🛰️ sidecar tier badges and ⚠️ thermal flags above 82°C
 *   - llama-server (127.0.0.1:8081): /health + /props total_slots headroom
 *   - GPU via nvidia-smi (name, temp, free/total VRAM) — skipped w/o NVIDIA;
 *     any reading above the 82°C throttle ceiling downgrades the check to ⚠️
 *   - sandbox readiness (podman/docker for --network=none) + Tailscale mesh
 *   - opencode.json provider timeout vs single-slot reality (<1800000ms → warn)
 * Zero runtime npm dependencies (node: built-ins only). Usage:
 *   node scripts/doctor.mjs [--json]
 */

import { execFile } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { signRequest, RUNNER_VERSION } from "../runner/truncador-runner.mjs";
import { isThrottled, DEFAULT_MAX_TEMP_C } from "../runner/node-registry.mjs";

export const RUNNER_URL = process.env.TRUNCADOR_RUNNER_URL || "http://127.0.0.1:4815";
export const LLAMA_URL = process.env.TRUNCADOR_LLAMA_URL || "http://127.0.0.1:8081";
export const MIN_SINGLE_SLOT_TIMEOUT_MS = 1_800_000; // single-slot boxes need long provider timeouts
export const CHECK_TIMEOUT_MS = 900; // every probe stays inside the ~1.5s total budget
const ICONS = { ok: "✅", warn: "⚠️ ", fail: "❌", skip: "➖" };

/** fetch JSON with a hard timeout; throws on network errors or non-2xx. */
export async function fetchJson(url, { timeoutMs = CHECK_TIMEOUT_MS, headers = {} } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ac.signal, headers });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(timer);
  }
}

/** Run a CLI tool; resolve { ok, out } — never throws (missing binary → ok:false). */
export function runCli(cmd, args = [], timeoutMs = CHECK_TIMEOUT_MS) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) resolve({ ok: false, out: String(stderr || err.message).trim() });
      else resolve({ ok: true, out: String(stdout).trim() });
    });
  });
}

/** Locate the runner secret: TRUNCADOR_SECRET env → ~/.config/truncador/runner.secret. */
export function findRunnerSecret() {
  if (process.env.TRUNCADOR_SECRET) return process.env.TRUNCADOR_SECRET.trim();
  try {
    return readFileSync(join(homedir(), ".config", "truncador", "runner.secret"), "utf8").trim() || null;
  } catch (err) {
    return null;
  }
}

/** Signed GET against the runner daemon (HMAC covers the pathname only, query excluded). */
export async function runnerGet(secret, path) {
  const ts = String(Date.now());
  const [pathname] = String(path).split("?"); // runner verifies url.pathname — sign that, not the query
  const headers = { "x-truncador-timestamp": ts, "x-truncador-sig": signRequest(secret, ts, "GET", pathname, "") };
  return fetchJson(RUNNER_URL + path, { headers });
}

// --- Individual checks: each returns { name, status, detail, fix? } ------------------------

export async function checkRunner() {
  const secret = findRunnerSecret();
  if (!secret) {
    return { name: "runner daemon", status: "fail", detail: `no TRUNCADOR_SECRET (env or ~/.config/truncador/runner.secret)`,
      fix: "npm run runner   # prints TRUNCADOR_SECRET and persists it for doctor" };
  }
  try {
    const health = await runnerGet(secret, "/health");
    const stale = health.version !== RUNNER_VERSION;
    let fleetNote = "";
    let hotCount = 0;
    try {
      const { nodes } = await runnerGet(secret, "/nodes?probe=0");
      const online = nodes.filter((n) => n.status === "online");
      const idle = online.reduce((sum, n) => sum + n.slotsIdle, 0);
      hotCount = online.filter(isThrottled).length;
      // 👑 host = this machine, 🛰️ sidecar = peer box; ⚠️ marks nodes over the temp ceiling.
      const badges = nodes.map((n) => `${n.tier === "host" ? "👑" : "🛰️"} ${n.id}${isThrottled(n) ? "⚠️" : ""}`);
      fleetNote = `; ${online.length}/${nodes.length} node(s) online, ${idle} idle slot(s): ${badges.join(", ")}`;
    } catch (err) { fleetNote = "; /nodes unavailable"; }
    const thermal = hotCount > 0 ? ` — ⚠️ ${hotCount} node(s) above ${DEFAULT_MAX_TEMP_C}°C, routing around them` : "";
    return { name: "runner daemon", status: stale || hotCount > 0 ? "warn" : "ok",
      detail: `v${health.version} at ${RUNNER_URL}${fleetNote}${stale ? ` (repo is v${RUNNER_VERSION})` : ""}${thermal}`,
      fix: stale ? "restart the runner from this checkout: npm run runner" : undefined };
  } catch (err) {
    return { name: "runner daemon", status: "fail", detail: `unreachable at ${RUNNER_URL}: ${err.message}`,
      fix: "npm run runner   # then re-run: node scripts/doctor.mjs" };
  }
}

/** Probe llama-server; returns { check, totalSlots } so the timeout check can react. */
export async function checkLlama() {
  try {
    await fetchJson(`${LLAMA_URL}/health`);
    let totalSlots = null;
    try {
      const props = await fetchJson(`${LLAMA_URL}/props`);
      if (Number.isFinite(props.total_slots)) totalSlots = Math.max(1, props.total_slots);
    } catch (err) { /* older llama-server without /props */ }
    return { check: { name: "llama-server", status: "ok",
      detail: `up at ${LLAMA_URL}${totalSlots ? `, total_slots=${totalSlots}` : ""}` }, totalSlots };
  } catch (err) {
    return { check: { name: "llama-server", status: "fail", detail: `unreachable at ${LLAMA_URL}: ${err.message}`,
      fix: "llama-server -m <model.gguf> --host 127.0.0.1 --port 8081" }, totalSlots: null };
  }
}

/** nvidia-smi GPU census; skips gracefully when there is no NVIDIA GPU. */
export async function checkGpu() {
  const res = await runCli("nvidia-smi",
    ["--query-gpu=name,temperature.gpu,memory.free,memory.total", "--format=csv,noheader,nounits"]);
  if (!res.ok) {
    const missing = /not found|ENOENT/i.test(res.out);
    return { name: "GPU (nvidia-smi)", status: missing ? "skip" : "warn",
      detail: missing ? "no NVIDIA GPU / nvidia-smi not found — CPU-only mode" : res.out.split("\n")[0] };
  }
  const lines = res.out.split("\n").filter(Boolean);
  let hottest = -Infinity;
  const detail = lines.map((l) => {
    const [name, temp, freeMiB, totalMiB] = l.split(",").map((s) => s.trim());
    const t = Number(temp);
    if (Number.isFinite(t)) hottest = Math.max(hottest, t);
    return `${name} ${temp}°C, ${freeMiB}/${totalMiB} MiB VRAM free`;
  }).join("; ");
  if (hottest > DEFAULT_MAX_TEMP_C) {
    return { name: "GPU (nvidia-smi)", status: "warn",
      detail: `${detail} — ⚠️ above the ${DEFAULT_MAX_TEMP_C}°C throttle ceiling`,
      fix: "improve cooling / cut workload; the registry routes around hot nodes automatically" };
  }
  return { name: "GPU (nvidia-smi)", status: "ok", detail };
}

/** Sandbox readiness: podman or docker present for --network=none isolation. */
export async function checkSandbox() {
  const podman = await runCli("podman", ["--version"]);
  if (podman.ok) return { name: "sandbox (podman)", status: "ok", detail: `${podman.out} — --network=none ready` };
  const docker = await runCli("docker", ["--version"]);
  if (docker.ok) return { name: "sandbox (docker)", status: "ok", detail: `${docker.out} — --network=none ready` };
  return { name: "sandbox", status: "warn", detail: "no podman or docker found — untrusted runs are unsandboxed",
    fix: "sudo apt install podman   # or: curl -fsSL https://get.docker.com | sh" };
}

/** Tailscale mesh status; optional component → skip when not installed. */
export async function checkTailscale() {
  const res = await runCli("tailscale", ["status"], 700);
  if (!res.ok) {
    const missing = /not found|ENOENT/i.test(res.out);
    return { name: "tailscale mesh", status: missing ? "skip" : "warn",
      detail: missing ? "tailscale not installed — LAN-only mode" : res.out.split("\n")[0] };
  }
  const peers = res.out.split("\n").filter((l) => /\b100\.[\d.]+:\d+/.test(l)).length;
  return { name: "tailscale mesh", status: "ok", detail: `up, ${peers} peer line(s) visible` };
}

/** Pull every numeric *timeout* value (ms) out of an opencode config object. */
export function findTimeoutValues(obj, out = []) {
  if (obj == null || typeof obj !== "object") return out;
  for (const [key, val] of Object.entries(obj)) {
    if (/timeout/i.test(key) && Number.isFinite(Number(val))) out.push(Number(val));
    else if (val && typeof val === "object") findTimeoutValues(val, out);
  }
  return out;
}

/** opencode.json provider-timeout sanity vs the llama-server slot count. */
export async function checkOpencodeTimeout(totalSlots) {
  const candidates = [join(process.cwd(), "opencode.json"), join(homedir(), ".config", "opencode", "opencode.json")];
  const file = candidates.find((f) => existsSync(f));
  if (!file) return { name: "opencode timeout", status: "skip", detail: "no opencode.json found — nothing to check" };
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    return { name: "opencode timeout", status: "fail", detail: `${file} is not valid JSON`, fix: `fix the syntax in ${file}` };
  }
  const timeouts = findTimeoutValues(cfg);
  if (!timeouts.length) return { name: "opencode timeout", status: "skip", detail: `${file}: no timeout configured` };
  const min = Math.min(...timeouts);
  if (totalSlots === 1 && min < MIN_SINGLE_SLOT_TIMEOUT_MS) {
    return { name: "opencode timeout", status: "warn",
      detail: `${file}: timeout ${min}ms < ${MIN_SINGLE_SLOT_TIMEOUT_MS}ms while total_slots=1 (queued requests will time out)`,
      fix: `set "timeout": ${MIN_SINGLE_SLOT_TIMEOUT_MS} in ${file}` };
  }
  return { name: "opencode timeout", status: "ok", detail: `${file}: min timeout ${min}ms (slots=${totalSlots ?? "?"})` };
}

// --- Orchestration ---------------------------------------------------------------------------

/** Run every check concurrently; returns { results, wallMs, exitCode }. */
export async function runDoctor() {
  const started = Date.now();
  const [runner, llama, gpu, sandbox, tailscale] = await Promise.all([
    checkRunner(), checkLlama(), checkGpu(), checkSandbox(), checkTailscale(),
  ]);
  const timeoutCheck = await checkOpencodeTimeout(llama.totalSlots);
  const results = [runner, llama.check, gpu, sandbox, tailscale, timeoutCheck];
  return { results, wallMs: Date.now() - started, exitCode: results.some((r) => r.status === "fail") ? 1 : 0 };
}

function printReport(results, wallMs) {
  for (const r of results) {
    console.log(`${ICONS[r.status]} ${r.name}: ${r.detail}`);
    if (r.fix && r.status !== "ok") console.log(`     fix: ${r.fix}`);
  }
  const counts = results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
  console.log(`\n${counts.ok || 0} ok, ${counts.warn || 0} warning(s), ${counts.fail || 0} failure(s), ` +
    `${counts.skip || 0} skipped — ${wallMs}ms`);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { results, wallMs, exitCode } = await runDoctor();
  if (process.argv.includes("--json")) console.log(JSON.stringify({ results, wallMs, exitCode }, null, 2));
  else printReport(results, wallMs);
  process.exit(exitCode);
}