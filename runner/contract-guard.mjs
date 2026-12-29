/**
 * Truncador — contract guard (runner/contract-guard.mjs)
 * v0.6.0-dev Pass 1: .truncador/contracts.json locks the tokens that must
 * keep their literal spelling across releases — HTTP routes, response keys,
 * and [!] protocol directives ([!API_LOCK] marks a directive as locked).
 * verifyContracts() is a pre-dispatch check: every locked token must still
 * appear verbatim in at least one source file, so a silent rename of a route,
 * a response key, or a directive fails loudly instead of breaking clients.
 * Zero runtime npm dependencies (node:fs/path only).
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Relative path of the lock file inside a repo root. */
export const CONTRACTS_FILE = join(".truncador", "contracts.json");
/** Directive token that marks contract-locked protocol surface. */
export const API_LOCK_DIRECTIVE = "[!API_LOCK]";
/** Source globs scanned for locked tokens (runner ESM + extension classic). */
const SOURCE_DIRS = [["runner", ".mjs"], ["extension", ".js"]];

/** Read + shape-validate .truncador/contracts.json. Throws on missing/bad. */
export function loadContracts({ repoRoot = process.cwd() } = {}) {
  const file = join(String(repoRoot || "."), CONTRACTS_FILE);
  if (!existsSync(file)) throw new Error(`CONTRACTS_MISSING: ${file}`);
  let doc;
  try { doc = JSON.parse(readFileSync(file, "utf8")); } catch (err) {
    throw new Error(`CONTRACTS_UNPARSEABLE: ${String((err && err.message) || err)}`);
  }
  for (const key of ["routes", "directives", "responseKeys"]) {
    if (!Array.isArray(doc[key])) throw new Error(`CONTRACTS_MALFORMED: "${key}" must be an array`);
  }
  return { routes: doc.routes.map(String), directives: doc.directives.map(String), responseKeys: doc.responseKeys.map(String) };
}

/** Collect { file, text } for every runner/*.mjs + extension/*.js source. */
export function collectSourceTexts({ repoRoot = process.cwd() } = {}) {
  const root = String(repoRoot || ".");
  const texts = [];
  for (const [dir, ext] of SOURCE_DIRS) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).sort()) {
      if (!name.endsWith(ext)) continue;
      try { texts.push({ file: `${dir}/${name}`, text: readFileSync(join(abs, name), "utf8") }); } catch (err) { /* unreadable file simply contributes nothing */ }
    }
  }
  return texts;
}

/** Every locked token of one contract kind, flattened as { kind, token }. */
function lockedTokens(contracts) {
  const out = [];
  for (const kind of ["routes", "directives", "responseKeys"]) {
    for (const token of contracts[kind] || []) out.push({ kind, token: String(token) });
  }
  return out;
}

/**
 * Breaking-rename detector: each locked token must appear verbatim in at
 * least one collected source text. Returns { ok, checked, violations } —
 * ok is false iff some locked route/key/directive vanished from the sources.
 */
export function verifyContracts({ contracts, sourceTexts } = {}) {
  const doc = contracts && Array.isArray(contracts.routes) ? contracts : { routes: [], directives: [], responseKeys: [] };
  const texts = Array.isArray(sourceTexts) ? sourceTexts : [];
  const violations = [];
  let checked = 0;
  for (const { kind, token } of lockedTokens(doc)) {
    checked += 1;
    if (!token) continue;
    const found = texts.some((t) => typeof t.text === "string" && t.text.includes(token));
    if (!found) violations.push({ kind, token });
  }
  return { ok: violations.length === 0, checked, violations };
}
