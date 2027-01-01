/**
 * Truncador — workspace path guard (runner/fs-guard.mjs)
 * v0.4.0-dev Pass 2B: one canonical gate every filesystem-touching runner route
 * goes through before it reads, writes or scans anything:
 *   - isSensitivePath()      — lexical denylist (.ssh/.gnupg/.aws/.kube dirs,
 *                              .config/truncador, .env*, *.pem, *.key, id_rsa*,
 *                              id_ed25519*) matched per path segment.
 *   - canonicalizePath()     — fs.realpathSync resolution of the deepest existing
 *                              ancestor plus any missing tail, so symlinked
 *                              folders resolve to their true location.
 *   - assertSafeWorkspacePath(rootDir, targetPath) — rejects denylist hits with
 *                              FORBIDDEN_PATH and symlink/".." containment escapes
 *                              with PATH_ESCAPE; returns the canonical target.
 * Zero runtime npm dependencies (node:fs + node:path only).
 */

import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const FORBIDDEN_PATH = "FORBIDDEN_PATH"; // denylist hit — never touch this path
export const PATH_ESCAPE = "PATH_ESCAPE"; // symlink or ".." resolved outside the workspace

/** Directory names that are never scanned, bootstrapped or written into. */
const SENSITIVE_DIRS = new Set([".ssh", ".gnupg", ".aws", ".kube"]);

/** Denied file-name shapes, tested against every path segment (dirs included). */
const SENSITIVE_FILE_RES = [
  /^\.env(?:\.|$)/i, // .env, .env.local, .env.production …
  /\.pem$/i, // certificate / private-key material
  /\.key$/i, // private keys
  /^id_rsa/, // SSH key pairs (id_rsa, id_rsa.pub)
  /^id_ed25519/,
];

/** Build a coded Error for denylist hits so routes can map it to a status. */
export function forbiddenPathError(detail) {
  const err = new Error(`${FORBIDDEN_PATH}: ${detail}`);
  err.code = FORBIDDEN_PATH;
  return err;
}

/** True when any segment of relOrAbsPath is denied (or the .config/truncador pair). */
export function isSensitivePath(relOrAbsPath) {
  const segs = String(relOrAbsPath || "").split(/[\\/]+/)
    .filter((s) => s && s !== "." && s !== "..");
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (SENSITIVE_DIRS.has(seg)) return true;
    if (seg === ".config" && segs[i + 1] === "truncador") return true;
    if (SENSITIVE_FILE_RES.some((re) => re.test(seg))) return true;
  }
  return false;
}

/**
 * Resolve target through symlinks WITHOUT creating anything: realpathSync the
 * deepest existing ancestor, then re-attach missing tail segments. A dangling
 * symlink in the chain is rejected — it could never be contained safely.
 */
export function canonicalizePath(target) {
  const raw = String(target || "");
  if (raw.includes("\u0000")) throw forbiddenPathError("NUL byte in path"); // truncation attack: never hand a NUL-tainted path to fs
  let cur = resolve(raw);
  const missing = [];
  while (cur !== dirname(cur) && !existsSync(cur)) {
    let st = null;
    try { st = lstatSync(cur); } catch (err) { /* genuinely absent — keep walking up */ }
    if (st && st.isSymbolicLink()) {
      const err = new Error(`${PATH_ESCAPE}: dangling symlink "${cur}"`);
      err.code = PATH_ESCAPE;
      throw err;
    }
    missing.unshift(basename(cur));
    cur = dirname(cur);
  }
  return join(realpathSync(cur), ...missing);
}

/**
 * Assert targetPath lives inside rootDir after canonicalization and that neither
 * touches the sensitive denylist. rootDir must already exist (realpathSync).
 * Returns the canonical absolute target path; throws FORBIDDEN_PATH / PATH_ESCAPE.
 */
export function assertSafeWorkspacePath(rootDir, targetPath) {
  const root = resolve(String(rootDir || ""));
  if (!root) throw new Error("fs-guard: rootDir is required");
  if (isSensitivePath(root)) throw forbiddenPathError(`workspace root "${root}"`);
  const canonRoot = realpathSync(root); // ENOENT when the root does not exist yet
  const raw = String(targetPath || "");
  const joined = isAbsolute(raw) ? raw : join(root, raw);
  if (isSensitivePath(joined)) throw forbiddenPathError(`path "${joined}"`);
  const canonTarget = canonicalizePath(joined);
  if (isSensitivePath(canonTarget)) throw forbiddenPathError(`resolved path "${canonTarget}"`);
  const rel = relative(canonRoot, canonTarget);
  if (rel !== "" && (rel === ".." || rel.startsWith(`..${sep}`))) {
    const err = new Error(`${PATH_ESCAPE}: "${joined}" resolves outside the workspace ("${canonTarget}")`);
    err.code = PATH_ESCAPE;
    throw err;
  }
  return canonTarget;
}
