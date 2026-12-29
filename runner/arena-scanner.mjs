/**
 * Truncador — arena scanner + safe doctor repair (runner/arena-scanner.mjs)
 * v0.6.0-dev Pass 2: backs POST /project/scan (stack/framework detection from
 * package.json + marker files, matched against Skill Cartridge `stack` fields)
 * and POST /doctor/repair (only provably safe fixes: create missing config
 * dirs at 0700, chmod 0600 on over-permissive secret/archive/journal files,
 * sweep stale *.tmp crash debris, and probe the runner port — reported, never
 * killed). No shell sinks anywhere: fs/net built-ins only. Zero runtime npm
 * dependencies.
 */

import { connect } from "node:net";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_DIR_DEFAULT = join(homedir(), ".config", "truncador");
export const PORT_PROBE_TIMEOUT_MS = 400;

/** Config root: TRUNCADOR_CONFIG_DIR override, else ~/.config/truncador. */
export function resolveConfigDir(env = process.env) {
  return String(env.TRUNCADOR_CONFIG_DIR || CONFIG_DIR_DEFAULT);
}

/** package.json dependency → stack token map (first match wins per dep). */
const DEP_STACKS = [
  [/^react(-dom)?$/, "react"], [/^next$/, "next"], [/^vue$/, "vue"], [/^nuxt$/, "nuxt"],
  [/^svelte$/, "svelte"], [/^@angular\/core$/, "angular"], [/^express$/, "node"],
  [/^electron$/, "electron"], [/^typescript$/, "typescript"],
];

/** Marker file → stack token (checked in order; all matches are kept). */
const MARKER_STACKS = [
  ["Cargo.toml", "rust"], ["go.mod", "go"], ["pyproject.toml", "python"],
  ["requirements.txt", "python"], ["Gemfile", "ruby"], ["pom.xml", "java"],
  ["build.gradle", "jvm"], ["build.gradle.kts", "jvm"], ["composer.json", "php"],
  ["tsconfig.json", "typescript"], ["deno.json", "deno"], [".git", "git"],
];

/**
 * Detect the project stack from repoRoot: package.json deps/devDeps plus
 * marker files. Returns { name, stack: [tokens], signals: [{file, detail}] }.
 */
export function detectProject({ repoRoot } = {}) {
  const root = String(repoRoot || process.cwd());
  const stack = new Set();
  const signals = [];
  let name = "";
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    name = String(pkg.name || "");
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    for (const [dep, version] of Object.entries(deps)) {
      for (const [re, token] of DEP_STACKS) {
        if (re.test(dep)) { stack.add(token); signals.push({ file: "package.json", detail: `${dep}@${version} → ${token}` }); break; }
      }
    }
  } catch (err) { /* no package.json — marker files still count */ }
  for (const [marker, token] of MARKER_STACKS) {
    if (existsSync(join(root, marker))) { stack.add(token); signals.push({ file: marker, detail: `marker → ${token}` }); }
  }
  return { name: name.slice(0, 80), stack: [...stack].sort(), signals };
}

/**
 * Match Skill Cartridges against a detected stack. A cartridge matches when
 * any of its whitespace/comma/plus-separated `stack` tokens appears in the
 * detected stack (case-insensitive). Invalid cartridges are skipped.
 */
export function matchCartridges({ stack = [], cartridges = [] } = {}) {
  const detected = new Set(stack.map((s) => String(s).toLowerCase()));
  const matched = [];
  for (const c of Array.isArray(cartridges) ? cartridges : []) {
    if (!c || typeof c !== "object" || !c.name || !c.stack) continue; // validateCartridge guards the wire path
    const tokens = String(c.stack).toLowerCase().split(/[\s,+/]+/).filter(Boolean);
    const hits = tokens.filter((t) => detected.has(t));
    if (hits.length) matched.push({ name: String(c.name).slice(0, 80), stack: String(c.stack).slice(0, 120), matchedOn: hits });
  }
  return matched;
}

/** Scan a repo root and return project facts + matching cartridges. */
export function scanProject({ repoRoot, cartridges = [] } = {}) {
  const project = detectProject({ repoRoot });
  return { ok: true, project, matchedCartridges: matchCartridges({ stack: project.stack, cartridges }) };
}

/** Sensitive files that must never be group/world readable (0600). */
function sensitiveFiles(configDir) {
  const out = [];
  const flat = ["runner.secret", "architect-archive.jsonl", "playbook.md", "policy.json"];
  for (const f of flat) out.push(join(configDir, f));
  for (const sub of ["sessions", join("sessions", "journal")]) {
    const dir = join(configDir, sub);
    try { for (const entry of readdirSync(dir)) if (entry.endsWith(".json")) out.push(join(dir, entry)); } catch (err) { /* missing dir */ }
  }
  return out;
}

/**
 * Apply the safe repair set to configDir. Returns [{ name, status, detail }]
 * with status "fixed" | "skipped". Never deletes anything but *.tmp debris.
 */
export function runSafeRepairs({ configDir, env = process.env } = {}) {
  const dir = String(configDir || resolveConfigDir(env));
  const repairs = [];
  for (const sub of ["", "sessions", join("sessions", "journal")]) { // 1) missing config dirs → 0700
    const target = sub ? join(dir, sub) : dir;
    if (!existsSync(target)) {
      mkdirSync(target, { recursive: true, mode: 0o700 });
      repairs.push({ name: `config-dir:${sub || "."}`, status: "fixed", detail: `created ${target} (0700)` });
    } else { repairs.push({ name: `config-dir:${sub || "."}`, status: "skipped", detail: "already present" }); }
  }
  for (const file of sensitiveFiles(dir)) { // 2) over-permissive secrets → 0600
    try {
      const mode = statSync(file).mode;
      if (mode & 0o077) {
        chmodSync(file, 0o600);
        repairs.push({ name: `file-mode:${file.slice(dir.length + 1)}`, status: "fixed", detail: "chmod 0600" });
      }
    } catch (err) { /* absent file — nothing to fix */ }
  }
  const sweep = (d) => { // 3) stale *.tmp crash debris from atomic writes
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch (err) { return 0; }
    let swept = 0;
    for (const e of entries) {
      const full = join(d, e.name);
      if (e.isDirectory()) swept += sweep(full);
      else if (e.name.endsWith(".tmp")) { rmSync(full, { force: true }); swept += 1; }
    }
    return swept;
  };
  const swept = sweep(dir);
  repairs.push({
    name: "tmp-debris", status: swept ? "fixed" : "skipped",
    detail: swept ? `removed ${swept} stale .tmp file(s)` : "none found",
  });
  return repairs;
}

/** Probe whether something listens on the runner port. Reported, never killed. */
export function probeRunnerPort({ env = process.env } = {}) {
  const url = String(env.TRUNCADOR_RUNNER_URL || "http://127.0.0.1:4815");
  const match = /:(\d+)/.exec(url);
  const port = match ? Number(match[1]) : 4815;
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    const done = (listening) => { socket.destroy(); resolve({ port, listening }); };
    socket.setTimeout(PORT_PROBE_TIMEOUT_MS);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/** Write a repair report as JSON (0600) for auditability. */
export function writeRepairReport({ configDir, report }) {
  const file = join(String(configDir || resolveConfigDir()), "last-repair.json");
  writeFileSync(file, JSON.stringify(report, null, 2), { mode: 0o600 });
  try { chmodSync(file, 0o600); } catch (err) { /* best effort */ }
  return file;
}
