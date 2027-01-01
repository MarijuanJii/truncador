/**
 * Truncador — zero-git project bootstrapper + Game Dev gate routes (runner/project-init.mjs)
 * v0.4.0-dev Pass 1: POST /project/init turns an empty folder into a tracked
 * game repo — git init, engine-specific .gitignore (godot | unity | unreal |
 * bevy | web), an initial GDD.md design-doc skeleton and the truncador-ai
 * working branch — without touching an existing repo or overwriting files.
 * POST /gamedev/check runs the deterministic static gate (gamedev-gate.mjs).
 * Zero runtime npm dependencies (node:fs + node:path + node:child_process);
 * execImpl is injectable for tests, audit is optional. Both routes inherit
 * the runner's HMAC auth — they are only reachable by secret holders.
 * Pass 2B hardening: every bootstrap target passes through fs-guard.mjs
 * (canonical realpath containment + sensitive denylist) and all automated git
 * calls run with -c core.hooksPath=/dev/null so repo hooks never execute.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { checkProject, detectEngine } from "./gamedev-gate.mjs";
import { indexApi } from "./api-index.mjs";
import { assertSafeWorkspacePath, canonicalizePath, forbiddenPathError, isSensitivePath } from "./fs-guard.mjs";

/** Automated git must never run repository hooks (supply-chain hardening). */
const GIT_NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

export const PROJECT_INIT_VERSION = "0.4.0-dev";
export const DEFAULT_BRANCH = "truncador-ai"; // AI-assisted work lands here, never on main
export const ENGINES = ["godot", "unity", "unreal", "bevy", "web"];

/** Engine-specific ignore lists — build artifacts only, sources stay tracked. */
export const GITIGNORES = {
  godot: "# Godot 4\n.godot/\nexport_presets.cfg\nexport/*.zip\n",
  unity: "# Unity\n/[Ll]ibrary/\n/[Tt]emp/\n/[Oo]bj/\n/[Bb]uild/\n/[Bb]uilds/\n/[Ll]ogs/\n/[Uu]ser[Ss]ettings/\n*.csproj\n*.sln\n/.vs/\n",
  unreal: "# Unreal\nBinaries/\nDerivedDataCache/\nIntermediate/\nSaved/\n.vs/\n.idea/\n*.sln\n",
  bevy: "# Rust / Bevy\n/target/\n",
  web: "# Web\nnode_modules/\ndist/\n.cache/\n",
};

/** Initial Game Design Document skeleton — every project starts with a written loop. */
export function gddTemplate(engine) {
  return [
    `# Game Design Document — ${engine}`,
    "",
    "## Concept",
    "- One-sentence pitch:",
    "- Player fantasy:",
    "",
    "## Core Loop",
    "1. (action)",
    "2. (feedback)",
    "3. (progression hook)",
    "",
    "## Systems",
    "- (list each system as its own ≤350-LOC script — the gate enforces this)",
    "",
    "## Tech Notes",
    "- Engine: " + engine,
    "- No per-frame allocations in hot loops (the gamedev gate flags them)",
    "- All res:// references must resolve on disk",
    "",
    "## Milestones",
    "- [ ] M0 — playable graybox core loop",
    "- [ ] M1 — art pass",
    "- [ ] M2 — audio + juice",
    "",
  ].join("\n");
}

/**
 * Bootstrap a project directory: { dir, engine ("auto" detects), branch,
 * execImpl }. Never overwrites .gitignore / GDD.md and never re-inits an
 * existing repo. Returns { ok, dir, engine, gitignore, gdd, created, skipped,
 * git: { initialized, branch, error } }.
 */
export function initProject({ dir, engine = "auto", branch = DEFAULT_BRANCH, execImpl = execFileSync } = {}) {
  const target = resolve(String(dir || "").trim());
  if (!target) throw new Error("project-init: dir is required");
  // fs-guard (pass 2B): canonicalize BEFORE mkdir so a symlinked folder can never
  // create files inside a sensitive tree; re-assert full containment once it exists.
  const canonTarget = canonicalizePath(target);
  if (isSensitivePath(canonTarget)) throw forbiddenPathError(`"${canonTarget}"`);
  mkdirSync(target, { recursive: true });
  assertSafeWorkspacePath(target, target);
  const detected = engine === "auto" || !engine ? detectEngine(target) : String(engine);
  const eng = ENGINES.includes(detected) ? detected : "web"; // unknown engine → web default
  const created = [];
  const skipped = [];
  const putIfAbsent = (name, body) => {
    const full = join(target, name);
    if (existsSync(full)) { skipped.push(name); return; }
    writeFileSync(full, body, "utf8");
    created.push(name);
  };
  putIfAbsent(".gitignore", GITIGNORES[eng]);
  putIfAbsent("GDD.md", gddTemplate(eng));

  const git = { initialized: false, branch: null, error: null };
  try {
    if (!existsSync(join(target, ".git"))) {
      execImpl("git", [...GIT_NO_HOOKS, "init"], { cwd: target });
      git.initialized = true;
    }
    try {
      execImpl("git", [...GIT_NO_HOOKS, "checkout", "-q", "-b", String(branch)], { cwd: target }); // unborn branch is fine
      git.branch = String(branch);
    } catch (err2) {
      git.branch = String(execImpl("git", [...GIT_NO_HOOKS, "rev-parse", "--abbrev-ref", "HEAD"], { cwd: target })).trim(); // branch exists — stay put
    }
  } catch (err) {
    git.error = String((err && err.message) || err); // files still bootstrapped — degrade, don't fail
  }
  return { ok: true, dir: target, engine: eng, gitignore: ".gitignore", gdd: "GDD.md", created, skipped, git };
}

/**
 * Route factory for truncador-runner.mjs: (pathname, rawBody) → { status, body }.
 * Handles POST /project/init, POST /gamedev/check and POST /project/api-index;
 * audit.append is awaited
 * when an AuditLog is supplied. execImpl flows into initProject for tests.
 */
export function createProjectRoutes({ audit = null, execImpl } = {}) {
  return async function handle(pathname, rawBody) {
    let payload = {};
    try { payload = JSON.parse(rawBody || "{}"); } catch (err) { return { status: 400, body: { error: "BAD_JSON" } }; }
    const dir = String((payload && payload.dir) || "").trim();
    if (!dir) return { status: 400, body: { error: "DIR_REQUIRED" } };
    if (pathname === "/project/init") {
      try {
        const rec = initProject({ dir, engine: payload.engine, branch: payload.branch, execImpl });
        if (audit) await audit.append({ type: "project-init", dir, engine: rec.engine, branch: rec.git.branch });
        return { status: 200, body: rec };
      } catch (err) { return { status: 400, body: { error: String((err && err.message) || err) } }; }
    }
    if (pathname === "/gamedev/check") {
      const report = checkProject(dir, { engine: payload.engine || null });
      if (audit) await audit.append({ type: "gamedev-check", dir, ok: report.ok, findings: report.findings.length });
      return { status: report.error ? 400 : 200, body: report };
    }
    if (pathname === "/project/api-index") { // v0.7.2: local [!API_REF] signature indexer — read-only, no network
      const block = indexApi(dir);
      if (audit) await audit.append({ type: "api-index", dir, chars: block.length });
      return { status: 200, body: { ok: true, dir, apiRef: block } };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  };
}
