#!/usr/bin/env node
/**
 * Truncador — atomic release version bumper (scripts/bump-version.mjs)
 * v0.3.0-dev Pass 2: validates a SemVer target and updates all six
 * versioned files in lockstep — package.json, extension/manifest.json,
 * extension/popup.js, extension/protocol.js, runner/truncador-runner.mjs and
 * the popup.html version badge (v0.6.0-dev).
 * scripts/audit.mjs re-checks the same lockstep on every release (it imports
 * findVersionDrift from here) so any drift fails the audit immediately.
 * Usage: npm run bump -- 0.3.1   |   node scripts/bump-version.mjs 0.3.1-dev
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-z0-9.-]+)?$/;

/** The six files that must always carry the identical version string. */
export const VERSIONED_FILES = [
  { file: "package.json", pattern: /("version"\s*:\s*")([^"]+)(")/ },
  { file: "extension/manifest.json", pattern: /("version"\s*:\s*")([^"]+)(")/ },
  { file: "extension/popup.js", pattern: /(version:\s*")([^"]+)(")/ },
  { file: "extension/protocol.js", pattern: /(const VERSION = ")([^"]+)(")/ },
  { file: "runner/truncador-runner.mjs", pattern: /(RUNNER_VERSION = ")([^"]+)(")/ },
  { file: "extension/popup.html", pattern: /(<span class="version version-badge">v)([^<]+)(<\/span>)/ },
];

/** True for a valid SemVer target like "0.3.0" or "0.3.1-dev". */
export function validateSemVer(target) {
  return SEMVER_RE.test(String(target == null ? "" : target));
}

/** Read the version slot from one versioned file; null when absent. */
export function readVersionSlot(file, root = ROOT) {
  const entry = VERSIONED_FILES.find((e) => e.file === file);
  if (!entry) throw new Error(`bump-version: unversioned file "${file}"`);
  const m = entry.pattern.exec(readFileSync(join(root, entry.file), "utf8"));
  return m ? m[2] : null;
}

/** Version drift report vs package.json (empty array = perfect lockstep). */
export function findVersionDrift(root = ROOT) {
  const expected = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
  const drifts = [];
  for (const entry of VERSIONED_FILES) {
    const found = readVersionSlot(entry.file, root);
    if (found !== expected) drifts.push({ file: entry.file, found, expected });
  }
  return drifts;
}

/** Rewrite every version slot to `target` in one pass; throws on bad input. */
export function bumpVersion(target, root = ROOT) {
  if (!validateSemVer(target)) throw new Error(`bump-version: invalid SemVer "${target}"`);
  const updated = [];
  for (const entry of VERSIONED_FILES) {
    const full = join(root, entry.file);
    const text = readFileSync(full, "utf8");
    if (!entry.pattern.test(text)) throw new Error(`bump-version: no version slot found in ${entry.file}`);
    writeFileSync(full, text.replace(entry.pattern, `$1${target}$3`));
    updated.push(entry.file);
  }
  return { version: target, updated };
}

// --- CLI entry -------------------------------------------------------------------------------

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const res = bumpVersion(process.argv[2]);
    console.log(`bumped ${res.updated.length} files to v${res.version}:`);
    for (const f of res.updated) console.log(`  - ${f}`);
  } catch (err) {
    console.error(String((err && err.message) || err));
    process.exit(1);
  }
}
