/**
 * Truncador — crash-resume step journal (runner/step-journal.mjs)
 * v0.6.0-dev Pass 2: persists atomic step states per session so a crashed or
 * restarted run resumes exactly where it stopped. Journal files live at
 * ~/.config/truncador/sessions/journal/<sessionId>.json (0600, env override —
 * the journal/ subdirectory keeps them clear of the shift-scheduler ledgers
 * that own sessions/<id>.json). Every step moves through the state machine
 * planned -> dispatched -> verified: PASS|FAIL and carries its idempotencyKey
 * plus the active [!LEASE] scopes it holds, so resume can tell what may be
 * re-dispatched and which leases are still pinned. Atomic tmp+rename writes;
 * zero runtime npm dependencies.
 */

import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const JOURNAL_DIR_DEFAULT = join(homedir(), ".config", "truncador", "sessions", "journal");
export const STEP_STATES = Object.freeze(["planned", "dispatched", "verified"]);
export const STEP_OUTCOMES = Object.freeze(["PASS", "FAIL"]);

/** Journal dir: TRUNCADOR_JOURNAL_DIR override, else sessions/journal under the config home. */
export function resolveJournalDir(env = process.env) {
  return String(env.TRUNCADOR_JOURNAL_DIR || JOURNAL_DIR_DEFAULT);
}

/** Sanitize a session id into a safe single path segment (mirrors shift-scheduler). */
const safeId = (id) => String(id || "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "session";

/** Legal transitions: planned → dispatched → verified (verified is terminal). */
function canTransition(from, to) {
  if (from === "planned") return to === "dispatched";
  if (from === "dispatched") return to === "verified";
  return false;
}

/**
 * Factory. Deps: { env, now, dir }. Returns the journal API: plan/dispatch/
 * verify/load/resume/activeLeases — all persisted atomically at 0600.
 */
export function createStepJournal(opts = {}) {
  const env = opts.env || process.env;
  const nowImpl = opts.now || (() => new Date().toISOString());
  const dir = String(opts.dir || resolveJournalDir(env));

  const journalFile = (sessionId) => join(dir, `${safeId(sessionId)}.json`);

  function load(sessionId) {
    try {
      const rec = JSON.parse(readFileSync(journalFile(sessionId), "utf8"));
      if (!rec || !Array.isArray(rec.steps)) return null;
      return rec;
    } catch (err) { return null; } // no journal yet — never a crash
  }

  function save(rec) {
    mkdirSync(dirname(journalFile(rec.sessionId)), { recursive: true });
    try { chmodSync(dirname(journalFile(rec.sessionId)), 0o700); } catch (err) { /* best effort */ }
    rec.updatedAt = nowImpl();
    const tmp = `${journalFile(rec.sessionId)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(rec, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, journalFile(rec.sessionId));
    return rec;
  }

  function mutate(sessionId, fn) {
    const rec = load(sessionId) || { sessionId: String(sessionId || ""), createdAt: nowImpl(), steps: [] };
    const out = fn(rec);
    save(rec);
    return out;
  }

  /** Register a planned atomic step (idempotent on idempotencyKey). */
  function plan(sessionId, step = {}) {
    const id = String(step.id || `step-${Date.now().toString(36)}`);
    return mutate(String(sessionId || ""), (rec) => {
      if (rec.steps.some((s) => s.id === id)) return { ok: false, error: "DUPLICATE_STEP", stepId: id };
      const key = String(step.idempotencyKey || "");
      if (key && rec.steps.some((s) => s.idempotencyKey === key)) { // same work, already journaled
        return { ok: true, stepId: rec.steps.find((s) => s.idempotencyKey === key).id, deduped: true };
      }
      rec.steps.push({ id, title: String(step.title || "").slice(0, 120), state: "planned", outcome: null,
        idempotencyKey: key, leaseScopes: (Array.isArray(step.leaseScopes) ? step.leaseScopes : []).map(String).slice(0, 8),
        plannedAt: nowImpl(), dispatchedAt: null, verifiedAt: null });
      return { ok: true, stepId: id };
    });
  }

  /** planned → dispatched; pins the step's [!LEASE] scopes in the journal. */
  function dispatch(sessionId, stepId) {
    const id = String(stepId || "");
    return mutate(String(sessionId || ""), (rec) => {
      const step = rec.steps.find((s) => s.id === id);
      if (!step) return { ok: false, error: "NO_STEP" };
      if (!canTransition(step.state, "dispatched")) return { ok: false, error: "BAD_TRANSITION", from: step.state };
      step.state = "dispatched";
      step.dispatchedAt = nowImpl();
      return { ok: true, stepId: id, state: step.state, leaseScopes: step.leaseScopes };
    });
  }

  /** dispatched → verified: PASS or FAIL (terminal). */
  function verify(sessionId, stepId, outcome) {
    const id = String(stepId || "");
    const result = outcome === "FAIL" ? "FAIL" : "PASS";
    return mutate(String(sessionId || ""), (rec) => {
      const step = rec.steps.find((s) => s.id === id);
      if (!step) return { ok: false, error: "NO_STEP" };
      if (!canTransition(step.state, "verified")) return { ok: false, error: "BAD_TRANSITION", from: step.state };
      step.state = "verified";
      step.outcome = result;
      step.verifiedAt = nowImpl();
      return { ok: true, stepId: id, outcome: result };
    });
  }

  /** Crash-resume view: unfinished steps in order + what may be re-dispatched. */
  function resume(sessionId) {
    const rec = load(String(sessionId || ""));
    if (!rec) return { ok: true, sessionId: String(sessionId || ""), pending: [], resumable: [] };
    const pending = rec.steps.filter((s) => s.state !== "verified");
    return { ok: true, sessionId: rec.sessionId, updatedAt: rec.updatedAt || null,
      pending: pending.map((s) => ({ id: s.id, state: s.state, idempotencyKey: s.idempotencyKey })),
      resumable: pending.filter((s) => s.state === "planned" || s.state === "dispatched").map((s) => s.id) };
  }

  /** [!LEASE] scopes still pinned by dispatched-but-unverified steps. */
  function activeLeases(sessionId) {
    const rec = load(String(sessionId || ""));
    if (!rec) return [];
    const scopes = new Set();
    for (const s of rec.steps) {
      if (s.state === "dispatched") for (const scope of s.leaseScopes || []) scopes.add(scope);
    }
    return [...scopes];
  }

  return { plan, dispatch, verify, load, resume, activeLeases, journalFile };
}
