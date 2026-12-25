/**
 * Truncador — Pause & Shelve store (runner/shelve-manager.mjs)
 * v0.2.3 Pass 2: persists shelved runs as one JSON record per run under
 * <dir>/<runId>.json — runId, cwd, active git HEAD SHA, Deep Save checkpoint,
 * remaining step queue. Resume re-verifies cwd + HEAD SHA before relaunching
 * OpenCode at the exact next step. Zero runtime npm dependencies (node:fs,
 * node:path, node:child_process); dir + execImpl are injectable for tests.
 */

import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

export const SHELVE_DIR_DEFAULT = join(dirname(fileURLToPath(import.meta.url)), "..", "shelved-runs");
const RUN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/; // no path separators, ≤64 chars
const SHA_RE = /^[0-9a-f]{7,64}$/i;
const MAX_QUEUE = 64;

/** Validate a runId (rejects path separators / traversal); returns the trimmed id. */
export function safeRunId(runId) {
  const id = String(runId == null ? "" : runId).trim();
  if (!RUN_ID_RE.test(id)) throw new Error(`shelve: invalid runId: ${runId}`);
  return id;
}

/** Current git HEAD SHA for cwd, or null (not a repo / git missing / timeout). */
export function gitHeadSha(cwd, execImpl = execFileSync) {
  try {
    const out = String(execImpl("git", ["rev-parse", "HEAD"],
      { cwd: String(cwd), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 })).trim();
    return SHA_RE.test(out) ? out.toLowerCase() : null;
  } catch (err) { return null; } // not a repo, or git unavailable — shelve still works
}

/**
 * Create the shelve store. Options: { dir, execImpl }. Returns
 * { dir, head, shelve, list, load, remove }.
 */
export function createShelveManager(opts = {}) {
  const dir = opts.dir || SHELVE_DIR_DEFAULT;
  const execImpl = opts.execImpl || execFileSync;

  const fileFor = (runId) => join(dir, `${safeRunId(runId)}.json`);
  const head = (cwd) => gitHeadSha(cwd, execImpl);

  /** Persist one shelved run record; returns the stored object. */
  function shelve({ runId, cwd, checkpoint = null, queue = [] } = {}) {
    const id = safeRunId(runId);
    const workdir = String(cwd == null ? "" : cwd).trim();
    if (!workdir) throw new Error("shelve: cwd is required");
    const rec = {
      runId: id, cwd: workdir, headSha: head(workdir), checkpoint: checkpoint || null,
      queue: (Array.isArray(queue) ? queue : []).filter(Boolean).slice(0, MAX_QUEUE).map((s) => String(s)),
      shelvedAt: new Date().toISOString(),
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(fileFor(id), JSON.stringify(rec, null, 2));
    return rec;
  }

  /** Summaries of every shelved run, newest first (corrupt records are skipped). */
  function list() {
    let names = [];
    try { names = readdirSync(dir).filter((n) => n.endsWith(".json")); } catch (err) { return []; }
    const out = [];
    for (const name of names) {
      try {
        const rec = JSON.parse(readFileSync(join(dir, name), "utf8"));
        const queue = Array.isArray(rec.queue) ? rec.queue : [];
        out.push({ runId: rec.runId, cwd: rec.cwd, headSha: rec.headSha || null, shelvedAt: rec.shelvedAt,
          stepsLeft: queue.length, nextStep: queue[0] || null });
      } catch (err) { /* skip corrupt records */ }
    }
    // Newest first; runId tie-break keeps same-millisecond records deterministic across filesystems.
  return out.sort((a, b) => String(b.shelvedAt).localeCompare(String(a.shelvedAt)) || String(b.runId).localeCompare(String(a.runId)));
  }

  /** Load one full record; throws when missing or unreadable. */
  function load(runId) {
    try { return JSON.parse(readFileSync(fileFor(runId), "utf8")); }
    catch (err) { throw new Error(`no shelved run: ${safeRunId(runId)}`); }
  }

  /** Remove a record (called by the runner after a successful resume). */
  function remove(runId) {
    try { rmSync(fileFor(runId), { force: true }); } catch (err) { /* already gone */ }
  }

  return { dir, head, shelve, list, load, remove };
}
