/**
 * Truncador — v0.6.2 git isolation + micro-checkpoints (runner/git-isolation.mjs)
 *
 * Two safety nets so an autonomous run can never quietly dirty the trunk:
 *   1. Branch/worktree isolation — before a multi-step run the runner creates
 *      `truncador/run-<id>` (or a linked worktree under .worktrees/) and runs
 *      the step there, so `dev`/`main` stay pristine until a human merges.
 *   2. Pre-commit micro-checkpoints — every Sentinel PASS takes a lightweight
 *      checkpoint ref (`refs/truncador/checkpoint/<stepId>`); a failed run can
 *      roll back to the last good step with one `git reset --hard <ref>`.
 *
 * Zero npm deps: only child_process.execFile (never shell:true) and node:fs.
 */

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const pexec = promisify(execFile);

/** Git-safe branch suffix: letters/digits/./_/- only (git check-ref-format). */
export function safeBranchName(id) {
  const clean = String(id || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return `truncador/run-${clean.slice(0, 48) || "run"}`;
}

/** Checkpoint ref for a step: stable, namespaced, never collides with branches. */
export function checkpointRef(stepId) {
  const clean = String(stepId || "").replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 64);
  return `refs/truncador/checkpoint/${clean || "step"}`;
}

/** Lightweight git plumbing wrapper — throws a plain Error on failure. */
export function createGitIsolation(opts = {}) {
  const repoRoot = opts.repoRoot || process.cwd();
  const worktreeBase = opts.worktreeBase || join(repoRoot, ".worktrees");
  const enabled = opts.enabled !== false;

  async function git(args, cwd) {
    const { stdout } = await pexec("git", args, { cwd: cwd || repoRoot, maxBuffer: 4 * 1024 * 1024 });
    return String(stdout).trim();
  }

  async function isRepo() {
    try { await git(["rev-parse", "--is-inside-work-tree"]); return true; } catch (err) { return false; }
  }

  /**
   * Isolate a run: create (or reuse) branch `branch` from `base`, optionally as
   * a linked worktree at `.worktrees/<branch>` so concurrent runs never fight
   * over one working tree. Returns { branch, cwd, created }.
   */
  async function isolateRun(runId, base = "HEAD", opts2 = {}) {
    if (!enabled || !(await isRepo())) return { branch: null, cwd: repoRoot, created: false };
    const branch = safeBranchName(runId);
    let created = false;
    try { await git(["rev-parse", "--verify", `refs/heads/${branch}`]); } catch (err) {
      await git(["branch", branch, base]); created = true;
    }
    if (!opts2.worktree) return { branch, cwd: repoRoot, created };
    const dir = join(worktreeBase, branch.replace(/\//g, "-"));
    if (!existsSync(dir)) {
      mkdirSync(worktreeBase, { recursive: true });
      await git(["worktree", "add", "--detach", dir, branch]);
    }
    return { branch, cwd: dir, created };
  }

  /** Micro-checkpoint on Sentinel PASS: tag the current tree with a stable ref. */
  async function checkpoint(stepId) {
    if (!enabled || !(await isRepo())) return null;
    const ref = checkpointRef(stepId);
    try { await git(["update-ref", ref, "HEAD"]); return ref; } catch (err) { return null; }
  }

  /** Roll back the working tree to the last checkpoint for stepId. */
  async function rollbackTo(stepId) {
    if (!enabled || !(await isRepo())) return false;
    const ref = checkpointRef(stepId);
    try { await git(["rev-parse", "--verify", ref]); } catch (err) { return false; }
    await git(["reset", "--hard", ref]);
    return true;
  }

  /** List known checkpoints newest-first as [{ stepId, ref, sha }]. */
  async function listCheckpoints() {
    if (!enabled || !(await isRepo())) return [];
    let out = "";
    try { out = await git(["for-each-ref", "--format=%(refname)%09%(objectname)", "refs/truncador/checkpoint/"]); } catch (err) { return []; }
    return out.split("\n").filter(Boolean).map((line) => {
      const [ref, sha] = line.split("\t");
      return { stepId: ref.replace("refs/truncador/checkpoint/", ""), ref, sha };
    });
  }

  /** Remove a run worktree + delete its branch (called after merge or discard). */
  async function cleanupRun(runId) {
    if (!enabled || !(await isRepo())) return false;
    const branch = safeBranchName(runId);
    const dir = join(worktreeBase, branch.replace(/\//g, "-"));
    try {
      await git(["worktree", "remove", "--force", dir]);
      rmSync(dir, { recursive: true, force: true });
    } catch (err) { /* worktree may not exist */ }
    try { await git(["branch", "-D", branch]); return true; } catch (err) { return false; }
  }

  return { isRepo, isolateRun, checkpoint, rollbackTo, listCheckpoints, cleanupRun, safeBranchName, checkpointRef };
}
