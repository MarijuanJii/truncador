/**
 * Truncador — rootless container sandbox runner (runner/sandbox-runner.mjs)
 * v0.3.0-dev Pass 2: runs bounded `node --test ...` batches inside a throwaway
 * rootless Podman container (Docker fallback) with zero network access:
 *   - read-only repo mount        -v <repo>:/workspace:ro,Z
 *   - writable tmpfs scratch      --tmpfs /tmp:rw,noexec,nosuid,size=64m
 *   - hard isolation              --network=none --memory=512m --cpus=1
 *   - least privilege (v0.4.0)    --cap-drop=ALL --security-opt=no-new-privileges
 *                                 --read-only --pids-limit=64 + TRUNCADOR_SECRET stripped
 *   - bounded wall clock          timeout ≤ 30s (hard cap, kills the group)
 * Returns a JSON receipt { exitCode, durationMs, stdoutTail, stderrTail,
 * isolated: true }. When no container runtime exists it reports
 * sandbox_unavailable — the caller must NEVER fall back to unsandboxed host
 * execution. Zero runtime npm dependencies (node:fs, node:path, node:child_process).
 */

import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SANDBOX_TIMEOUT_MS = 30_000; // hard cap — never run longer than this
export const DEFAULT_SANDBOX_TIMEOUT_MS = 25_000;
export const SANDBOX_IMAGE = process.env.TRUNCADOR_SANDBOX_IMAGE || "docker.io/library/node:22-slim";
export const TAIL_CHARS = 4_000; // receipt tails keep responses small + token-safe
const RUNTIMES = ["podman", "docker"]; // podman preferred (rootless by default)

/** True when `bin` is an executable on PATH (pure fs scan — no process spawn). */
function findOnPath(bin, pathEnv = process.env.PATH || "") {
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const full = join(dir, bin);
    try { if (existsSync(full) && (statSync(full).mode & 0o111)) return full; } catch (err) { /* unreadable */ }
  }
  return null;
}

/** Detect the container runtime: "podman" | "docker" | null (none installed). */
export function detectRuntime(pathEnv = process.env.PATH || "") {
  for (const bin of RUNTIMES) if (findOnPath(bin, pathEnv)) return bin;
  return null;
}

/** Reject absolute paths and `..` segments so tests can never escape /workspace. */
function safeRelPath(p) {
  const s = String(p || "").trim();
  if (!s || s.startsWith("/") || s.split(/[\\/]/).includes("..")) {
    throw new Error(`sandbox-runner: unsafe test path "${p}"`);
  }
  return s;
}

/**
 * Build the hardened `podman|docker run ...` argv. Exported for tests: the
 * isolation flags (--network=none, :ro mount, --memory=512m) are contractual.
 */
// Node ≥22 treats --test positionals as globs (a bare directory errors), so the
// default covers both test extensions: tests/*.test.js + tests/*.test.mjs.
export const DEFAULT_TEST_FILES = ["tests/*.test.js", "tests/*.test.mjs"];

export function buildSandboxCommand({ runtime, repo = REPO_ROOT, testFiles = DEFAULT_TEST_FILES, image = SANDBOX_IMAGE } = {}) {
  const rt = String(runtime || "");
  if (!RUNTIMES.includes(rt)) throw new Error(`sandbox-runner: unknown runtime "${rt}"`);
  const files = (Array.isArray(testFiles) ? testFiles : [testFiles]).map(safeRelPath);
  const args = [
    "run", "--rm",
    "--network=none", // hard isolation: no egress, no peer probing from inside
    "--cap-drop=ALL", "--security-opt=no-new-privileges", // v0.4.0 Pass 2A: least privilege
    "-v", `${repo}:/workspace:ro,Z`, // read-only repo (+ selinux relabel for podman)
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m", // scratch: no exec, no setuid, dies with container
    "--read-only", "--pids-limit=64", // immutable rootfs + fork-bomb cap
    "--memory=512m", "--cpus=1", // bounded resources on a single-slot box
    "-w", "/workspace", image,
    "node", "--test", ...files, // the node image ships node on PATH; run bounded tests
  ];
  return { cmd: rt, args };
}

/** Child env with TRUNCADOR_SECRET stripped — the daemon secret never enters a sandbox. */
export function sanitizedEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (k !== "TRUNCADOR_SECRET") out[k] = v;
  return out;
}

/** Default executor: spawn the container, enforce the ≤30s wall clock, kill the group. */
export function execSandbox(cmd, args, { timeoutMs = DEFAULT_SANDBOX_TIMEOUT_MS } = {}) {
  const cap = Math.min(Math.max(Number(timeoutMs) || 1_000, 1_000), SANDBOX_TIMEOUT_MS);
  return new Promise((resolve) => {
    const proc = spawn(cmd, args, { detached: true, stdio: ["ignore", "pipe", "pipe"], env: sanitizedEnv() });
    let out = "", err = "";
    const kill = () => { try { process.kill(-proc.pid, "SIGKILL"); } catch (e) { /* already gone */ } };
    const timer = setTimeout(kill, cap);
    proc.stdout.on("data", (d) => { out += d; });
    proc.stderr.on("data", (d) => { err += d; });
    const finish = (code) => { clearTimeout(timer); resolve({ code: Number.isFinite(code) ? code : 1, stdout: out, stderr: err }); };
    proc.on("close", finish);
    proc.on("error", (e) => { err += String((e && e.message) || e); finish(1); });
  });
}

const tail = (s) => String(s || "").slice(-TAIL_CHARS);

/**
 * Run a bounded test batch sandboxed. Options: { repo, testFiles, timeoutMs,
 * runtime (seam: "podman"|"docker"|null forces the outcome), execImpl }.
 * Returns receipt { exitCode, durationMs, stdoutTail, stderrTail, isolated } or
 * { error: "sandbox_unavailable", isolated: false } — never host fallback.
 */
export async function runSandboxed(opts = {}) {
  const runtime = opts.runtime !== undefined ? opts.runtime : detectRuntime();
  if (!runtime || !RUNTIMES.includes(String(runtime))) {
    return { error: "sandbox_unavailable", isolated: false, hint: "install podman (or docker) to enable /sandbox/run" };
  }
  const repo = String(opts.repo || REPO_ROOT);
  let built;
  try { built = buildSandboxCommand({ runtime, repo, testFiles: opts.testFiles }); } catch (err) {
    return { error: String((err && err.message) || err), isolated: false };
  }
  const exec = opts.execImpl || execSandbox;
  const started = Date.now();
  const res = await exec(built.cmd, built.args, { timeoutMs: opts.timeoutMs });
  return {
    exitCode: res.code,
    durationMs: Date.now() - started,
    stdoutTail: tail(res.stdout),
    stderrTail: tail(res.stderr),
    isolated: true,
    runtime: String(runtime),
    command: [built.cmd, ...built.args].join(" "),
  };
}

/**
 * HTTP handler for POST /sandbox/run (HMAC auth happens in truncador-runner).
 * Payload: { repo?, testFiles?, timeoutMs? }. Maps outcomes to
 * { status, body }: 200 receipt | 503 sandbox_unavailable | 400 bad input.
 */
export function createSandboxHandler(opts = {}) {
  const audit = opts.audit || null;
  return async function handleSandboxRun(payload = {}) {
    const receipt = await runSandboxed({
      repo: payload.repo, testFiles: payload.testFiles, timeoutMs: payload.timeoutMs,
      runtime: opts.runtime, execImpl: opts.execImpl,
    });
    if (receipt.error === "sandbox_unavailable") {
      if (audit) await audit.append({ type: "sandbox-unavailable" });
      return { status: 503, body: receipt };
    }
    if (receipt.error) {
      if (audit) await audit.append({ type: "sandbox-error", error: receipt.error });
      return { status: 400, body: receipt };
    }
    if (audit) await audit.append({ type: "sandbox-run", exitCode: receipt.exitCode, durationMs: receipt.durationMs });
    return { status: 200, body: receipt };
  };
}
