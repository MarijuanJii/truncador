/**
 * Truncador — monotonic capability envelope (runner/capability-envelope.mjs)
 * v0.6.0-dev Pass 1: the User Ceiling from ~/.config/truncador/policy.json
 * (0600, TRUNCADOR_POLICY_PATH override) intersected with each step's
 * requested envelope. Intersection is downward-only: an Architect — or a
 * Workhorse demoted via [!SHIFT_ROLE] — may narrow web/write/shell/readExtra
 * but can never widen past the ceiling. Per-session scratch dirs under the
 * system tmpdir are auto-provisioned rw (zero prompts) when allowTmp holds;
 * sibling /tmp paths stay blocked. checkBranchAndTreeGuard rejects autonomous
 * writes on protected branches (main/master) unless explicitly overridden.
 * Zero runtime npm dependencies (node:fs/os/path only).
 */

import { existsSync, readFileSync, statSync, realpathSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";

/** The locked-down defaults every missing policy field falls back to. */
export const DEFAULT_USER_CEILING = Object.freeze({
  web: false,
  allowTmp: true,
  extraReadDirs: [],
  blockedPaths: [".ssh", ".gnupg", ".env"],
  protectedBranches: ["main", "master"],
});

/** Role token a [!SHIFT_ROLE] directive may demote an Architect to. */
export const SHIFT_ROLE_DIRECTIVE = "[!SHIFT_ROLE]";

/** Sanitize a session id into a single safe tmpdir path segment. */
export function safeSessionId(id) {
  const clean = String(id == null ? "" : id).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  return clean || "anon";
}

/** Policy file location: TRUNCADOR_POLICY_PATH override, else the XDG default. */
export function policyPathFrom(env = process.env) {
  return String(env.TRUNCADOR_POLICY_PATH || "") || join(homedir(), ".config", "truncador", "policy.json");
}

function asStringArray(value) {
  return Array.isArray(value) ? value.map((v) => String(v)) : [];
}

/**
 * Load the User Ceiling. Missing file → frozen defaults (fail-safe, never
 * fail-open): a present-but-world/group-readable file is refused closed with
 * a chmod 600 hint instead of being trusted.
 */
export function loadUserCeiling(opts = {}) {
  const env = opts.env || process.env;
  const file = String(opts.policyPath || "") || policyPathFrom(env);
  if (!existsSync(file)) return { ...DEFAULT_USER_CEILING, extraReadDirs: [], source: "defaults", file };
  const mode = statSync(file).mode & 0o777;
  if (mode & 0o077) throw new Error(`POLICY_INSECURE_MODE: chmod 600 ${file} (found ${mode.toString(8)})`);
  let doc;
  try { doc = JSON.parse(readFileSync(file, "utf8")); } catch (err) {
    throw new Error(`POLICY_UNPARSEABLE: ${file}: ${String((err && err.message) || err)}`);
  }
  return {
    web: Boolean(doc.web),
    allowTmp: doc.allowTmp === undefined ? DEFAULT_USER_CEILING.allowTmp : Boolean(doc.allowTmp),
    extraReadDirs: asStringArray(doc.extraReadDirs),
    blockedPaths: asStringArray(doc.blockedPaths).length ? asStringArray(doc.blockedPaths) : [...DEFAULT_USER_CEILING.blockedPaths],
    protectedBranches: asStringArray(doc.protectedBranches).length ? asStringArray(doc.protectedBranches) : [...DEFAULT_USER_CEILING.protectedBranches],
    source: "file",
    file,
  };
}

/** True when `child` resolves strictly inside (or equal to) `parent`. */
function isInside(child, parent) {
  const rel = child === parent ? "" : child.startsWith(parent + sep) ? child.slice(parent.length + 1) : null;
  return rel != null && !rel.split(sep).includes("..");
}

/** Realpath a dir or drop it (never throws out of the intersection). */
function realOrNone(dir) {
  try { return realpathSync(String(dir)); } catch (err) { return null; }
}

/**
 * Monotonic downward-only intersection. `stepEnvelope` may request
 * { web, write, shell, readExtra[] }; the result can never grant more than
 * the User Ceiling allows and never more than the step itself asked for.
 * role === "workhorse" (the [!SHIFT_ROLE] demotion target) drops web+shell
 * outright; Architect keeps whatever the ceiling permits — widening is
 * structurally impossible because every field starts from the intersection.
 */
export function intersectStepEnvelope({ userCeiling, stepEnvelope = {}, sessionId = "anon", role = "architect" } = {}) {
  const ceiling = { ...DEFAULT_USER_CEILING, ...(userCeiling || {}) };
  const step = stepEnvelope && typeof stepEnvelope === "object" ? stepEnvelope : {};
  const denied = [];
  const capOf = (field) => (ceiling[field] === undefined ? true : Boolean(ceiling[field]));
  const workhorse = String(role || "") === "workhorse" || step.shiftedTo === "workhorse";

  let web = capOf("web") && Boolean(step.web) && !workhorse;
  let shell = capOf("shell") && Boolean(step.shell) && !workhorse;
  let write = capOf("write") && Boolean(step.write);
  if (workhorse && (step.web || step.shell)) denied.push("shift-role-workhorse-drops-web-and-shell");

  // readExtra: strict :ro subsets of the ceiling's extraReadDirs only.
  const allowedRoots = asStringArray(ceiling.extraReadDirs).map(realOrNone).filter(Boolean);
  const scratchRoot = join(tmpdir(), `truncador-${safeSessionId(sessionId)}`);
  let scratchReal = null; // realpath of the provisioned scratch (symlink-safe tmpdirs)
  if (ceiling.allowTmp) {
    try { mkdirSync(scratchRoot, { recursive: true }); scratchReal = realpathSync(scratchRoot); } catch (err) { /* best effort */ }
  }
  const tmpReal = realOrNone(tmpdir()) || tmpdir();
  const readExtra = [];
  const rejectedReadExtra = [];
  for (const raw of asStringArray(step.readExtra)) {
    const real = realOrNone(raw);
    if (!real) { rejectedReadExtra.push({ path: String(raw), reason: "UNRESOLVABLE" }); continue; }
    if (allowedRoots.some((root) => isInside(real, root))) { readExtra.push({ path: real, access: "ro" }); continue; } // ceiling wins
    const inTmp = isInside(real, tmpReal);
    if (inTmp && !(scratchReal && isInside(real, scratchReal))) { rejectedReadExtra.push({ path: raw, reason: "SIBLING_TMP_BLOCKED" }); continue; }
    rejectedReadExtra.push({ path: raw, reason: "OUTSIDE_CEILING" });
  }

  return {
    sessionId: String(sessionId || "anon"), role: workhorse ? "workhorse" : String(role || "architect"),
    web, write, shell, readExtra, rejectedReadExtra, denied,
    scratch: ceiling.allowTmp ? { path: scratchRoot, access: "rw" } : null,
  };
}

/**
 * Branch + tree guard for autonomous writes. Protected branches (main/master
 * by default) reject unless allowProtected overrides; an override still never
 * permits autonomous writes onto a dirty protected tree.
 */
export function checkBranchAndTreeGuard({ repoRoot = "", branch = "", dirty = false, allowProtected = false, protectedBranches } = {}) {
  const branches = Array.isArray(protectedBranches) && protectedBranches.length ? protectedBranches : DEFAULT_USER_CEILING.protectedBranches;
  const name = String(branch || "").trim();
  const isProtected = branches.includes(name);
  if (isProtected && !allowProtected) return { ok: false, error: "PROTECTED_BRANCH", branch: name, repoRoot: String(repoRoot || "") };
  if (isProtected && allowProtected && dirty) return { ok: false, error: "DIRTY_PROTECTED_TREE", branch: name, repoRoot: String(repoRoot || "") };
  return { ok: true, branch: name, dirty: Boolean(dirty), repoRoot: String(repoRoot || "") };
}
