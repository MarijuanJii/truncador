/**
 * Truncador — v0.7.2 BREAKIT: stack-aware sandboxed adversarial audit engine
 * (runner/breakit-planner.mjs)
 *
 * SANDBOX-ONLY INVARIANT: the only supported mode is "sandboxed" (SANDBOX_MODES).
 * Anything else rejects — there is deliberately no live/host-probe escape hatch.
 * When a container runtime exists, the probe runs inside a throwaway rootless
 * Podman container with the same contractual isolation as sandbox-runner.mjs:
 *   --network=none  --pull=never (fail fast, never reach out)  --cap-drop=ALL
 *   -v <repo>:/workspace:ro,Z  --tmpfs /tmp:rw,noexec,nosuid,size=64m
 *   --read-only  --pids-limit=64  --memory=512m  --cpus=1  TRUNCADOR_SECRET stripped
 * If the runtime or the image is unavailable the engine degrades to a read-only
 * static scan — never to unsandboxed execution. All scratch lives in os.tmpdir()
 * or container tmpfs and dies with the process; nothing is persisted in the
 * audited workspace (no .truncador-breakit artifacts, ever).
 *
 * Zero runtime npm dependencies (node:fs + node:path + sandbox-runner.mjs).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { detectRuntime, execSandbox, SANDBOX_IMAGE } from "./sandbox-runner.mjs";

/** The only permitted BREAKIT modes — sandbox-only invariant (locked by tests). */
export const SANDBOX_MODES = ["sandboxed"];

const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", ".tmp-opencode"]);
const MAX_FILE_BYTES = 200_000; // skip blobs; a signature scanner has no business in binaries

/** Root-level marker files → engine id (detectStack is sync + read-only). */
const STACK_MARKERS = [
  ["project.godot", "godot"],
  ["default.project.json", "roblox"],
  ["build.gradle", "minecraft"],
  ["game.sbproj", "sbox"],
  ["mod.info", "pz"],
  ["info.json", "factorio"],
  ["build.txt", "terraria"],
  ["addon.json", "gmod"],
];

/** True when `dir` exists and is a directory (never throws). */
function isDir(dir) {
  try { return statSync(String(dir)).isDirectory(); } catch (err) { return false; }
}

/** Detect the game/mod stack of `dir` from root markers. Returns id | null. */
export function detectStack(dir) {
  if (!isDir(dir)) return null;
  let names = [];
  try { names = new Set(readdirSync(String(dir))); } catch (err) { return null; }
  for (const [marker, engine] of STACK_MARKERS) if (names.has(marker)) return engine;
  if (names.has("Assets") && existsSync(join(String(dir), "Packages", "manifest.json"))) return "unity";
  const tocs = [...names].filter((n) => n.endsWith(".toc"));
  if (tocs.length > 0) return "wow";
  return null;
}

/**
 * Attack surfaces considered for every audit. `engines` restricts a surface to
 * specific stacks; anything inapplicable is reported in `skipped` with a reason
 * instead of silently disappearing (auditability invariant).
 */
const SURFACES = [
  { kind: "realm-separation", engines: ["roblox", "sbox", "gmod"] },
  { kind: "secret-scan" },
  { kind: "sandbox-config" },
  { kind: "network-probe" },
  { kind: "input-fuzz" },
];

/** Build the attack plan for `dir`/`engine`. Sync; never throws on bad input. */
export function buildAttackPlan(dir, engine) {
  const id = String(engine || "unknown");
  const surfaces = [];
  const skipped = [];
  const dirOk = isDir(dir);
  for (const s of SURFACES) {
    if (!dirOk) {
      skipped.push({ kind: s.kind, reason: `workspace "${dir}" is not a readable directory` });
      continue;
    }
    if (s.engines && !s.engines.includes(id)) {
      skipped.push({ kind: s.kind, reason: `surface not applicable to engine "${id}"` });
      continue;
    }
    surfaces.push({ kind: s.kind });
  }
  return { engine: id, surfaces, skipped };
}

/** Hardcoded-credential patterns for the static scan (fake keys included). */
const SECRET_RE = /\b(sk-[A-Za-z0-9_-]{8,}|api[_-]?key\s*[:=]\s*['"][^'"]{6,}|secret\s*[:=]\s*['"][^'"]{6,}|password\s*[:=]\s*['"][^'"]{6,})/gi;

/** Recursively collect candidate source files (bounded, skip-list aware). */
function collectFiles(dir, out = [], depth = 0) {
  if (depth > 8 || out.length >= 400) return out;
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch (err) { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".") && e.name !== ".env") continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) collectFiles(full, out, depth + 1); }
    else if (e.isFile()) { try { if (statSync(full).size <= MAX_FILE_BYTES) out.push(full); } catch (err) { /* unreadable */ } }
  }
  return out;
}

/** Read-only static scan: flags hardcoded secrets across the workspace. */
export function staticScan(dir) {
  const findings = [];
  if (!isDir(dir)) return findings;
  for (const file of collectFiles(String(dir))) {
    let text = "";
    try { text = readFileSync(file, "utf8"); } catch (err) { continue; }
    SECRET_RE.lastIndex = 0;
    const hits = text.match(SECRET_RE);
    if (hits && hits.length > 0) {
      findings.push({ kind: "secret-scan", rule: "hardcoded-key", file, count: hits.length });
    }
  }
  return findings;
}

/** In-container probe: prints a JSON envelope the host can parse (no network). */
const PROBE_SCRIPT = 'const fs=require("fs"),p=require("path");const out=[];' +
  'const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){if(e.name.startsWith(".")||e.name==="node_modules")continue;' +
  'const f=p.join(d,e.name);if(e.isDirectory())walk(f);else if(e.isFile()&&fs.statSync(f).size<200000){' +
  'const m=fs.readFileSync(f,"utf8").match(/(sk-|api[_-]?key|secret|token).{0,60}/gi);if(m)out.push({file:f,hits:m.length});}}};' +
  'walk("/workspace");console.log(JSON.stringify({probe:"breakit",findings:out}));';

/** Hardened argv for the BREAKIT probe — mirrors sandbox-runner isolation flags. */
export function buildBreakitCommand(runtime, repo) {
  const rt = String(runtime || "");
  if (rt !== "podman" && rt !== "docker") throw new Error(`breakit-planner: unknown runtime "${rt}"`);
  const args = [
    "run", "--rm", "--pull=never", // fail fast when the image is absent — never pull, never reach out
    "--network=none", // hard isolation: zero egress from inside the probe
    "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "-v", `${repo}:/workspace:ro,Z`,
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m",
    "--read-only", "--pids-limit=64",
    "--memory=512m", "--cpus=1",
    "-w", "/workspace", SANDBOX_IMAGE,
    "node", "-e", PROBE_SCRIPT,
  ];
  return { cmd: rt, args };
}

/**
 * Run a BREAKIT audit. Options: { mode (must be "sandboxed"), engine?,
 * detectRuntime? (seam), execImpl? (seam) }. Returns { mode, engine, plan,
 * findings, receipt } where mode is "sandboxed" only when the container probe
 * actually produced a parsable envelope; otherwise "static". Never persists
 * artifacts in the workspace and never spawns without --network=none.
 */
export async function runBreakit(dir, opts = {}) {
  const mode = String(opts.mode || "sandboxed");
  if (!SANDBOX_MODES.includes(mode)) {
    throw new Error(`breakit-planner: unsupported mode "${mode}" — BREAKIT is sandbox-only (allowed: ${SANDBOX_MODES.join(", ")})`);
  }
  const engine = String(opts.engine || detectStack(dir) || "unknown");
  const plan = buildAttackPlan(dir, engine);
  const findings = staticScan(dir);
  const runtime = (opts.detectRuntime || detectRuntime)();
  let receipt = null;
  if (runtime) {
    try {
      const built = buildBreakitCommand(runtime, String(dir));
      const res = await (opts.execImpl || execSandbox)(built.cmd, built.args, { timeoutMs: 20_000 });
      let envelope = null;
      if (res.code === 0) {
        try { envelope = JSON.parse(String(res.stdout).trim()); } catch (err) { envelope = null; }
      }
      if (envelope && Array.isArray(envelope.findings)) {
        receipt = { isolated: true, runtime: String(runtime), exitCode: res.code, containerFindings: envelope.findings };
        for (const cf of envelope.findings) findings.push({ kind: "secret-scan", rule: "container-probe", file: cf.file, count: cf.hits });
      } else {
        receipt = { isolated: false, runtime: String(runtime), exitCode: res.code, fallback: "static" };
      }
    } catch (err) {
      receipt = { isolated: false, error: String((err && err.message) || err), fallback: "static" };
    }
  }
  const sandboxed = Boolean(receipt && receipt.isolated);
  return { mode: sandboxed ? "sandboxed" : "static", engine, plan, findings, receipt };
}
