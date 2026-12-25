/**
 * Truncador — Deep Save checkpoint schema (popup-deepsave.js)
 * v0.2.2 Pass 2: structured, redacted ≤1,200-token snapshot of working state:
 * Goal & Done Criteria · Active Step & Role Config · Files Modified & LOC Counts ·
 * Interface & Contract Map · Open Bugs / Last Sentinel Verdict · Next Single Action.
 * Zero deps; pure core + storage seam; TruncadorRedactor runs before anything persists.
 */

"use strict";

(() => {
  const DEEPSAVE_KEY = "truncador.deepSave";
  const MAX_TOKENS = 1200;
  const CHARS_PER_TOKEN = 3.6; // same cheap estimate as chunker.js / popup-checkpoints.js
  const SECTIONS = ["goal", "stepConfig", "files", "interfaces", "bugs", "nextAction"];
  const MAX_HISTORY = 50;

  const estimateTokens = (text) => Math.ceil(String(text == null ? "" : text).length / CHARS_PER_TOKEN);
  const str = (v, max = 400) => String(v == null ? "" : v).slice(0, max).trim();
  const list = (v, max = 8) => (Array.isArray(v) ? v : []).filter(Boolean).slice(0, max).map((x) => str(x, 200));

  /** Build the Deep Save schema from raw working-state input (pure). */
  function buildDeepSave(input) {
    const i = input || {};
    return {
      version: 2,
      savedAt: new Date().toISOString(),
      goal: { statement: str(i.goal), doneCriteria: list(i.doneCriteria) },
      stepConfig: { activeStep: str(i.activeStep, 160), persona: str(i.persona, 80), mod: str(i.mod, 80), depth: str(i.depth, 40) },
      files: (Array.isArray(i.files) ? i.files : []).slice(0, 20).map((f) => ({
        path: str(f && f.path, 160), added: Number(f && f.added) || 0,
        changed: Number(f && f.changed) || 0, removed: Number(f && f.removed) || 0, loc: Number(f && f.loc) || 0,
      })),
      interfaces: list(i.interfaces, 12),
      bugs: { open: list(i.bugs, 8), lastSentinelVerdict: str(i.lastSentinelVerdict, 200) },
      nextAction: str(i.nextAction, 300),
    };
  }

  /** Flatten a Deep Save to text (token counting + clipboard copy). */
  function deepSaveText(ds) {
    const d = ds || {};
    const g = d.goal || {}, s = d.stepConfig || {}, b = d.bugs || {};
    const lines = [`[!DEEP_SAVE] v${d.version || 2} @ ${d.savedAt || ""}`];
    lines.push(`GOAL: ${g.statement || "—"}`);
    if (g.doneCriteria && g.doneCriteria.length) lines.push(`DONE:\n${g.doneCriteria.map((c) => `  - ${c}`).join("\n")}`);
    lines.push(`STEP: ${s.activeStep || "—"} | persona=${s.persona || "—"} mod=${s.mod || "—"} depth=${s.depth || "—"}`);
    for (const f of d.files || []) lines.push(`FILE: ${f.path} (+${f.added}/~${f.changed}/-${f.removed}, ${f.loc} LOC)`);
    for (const it of d.interfaces || []) lines.push(`API: ${it}`);
    if (b.open && b.open.length) lines.push(`BUGS:\n${b.open.map((x) => `  - ${x}`).join("\n")}`);
    lines.push(`SENTINEL: ${b.lastSentinelVerdict || "—"}`);
    lines.push(`NEXT: ${d.nextAction || "—"}`);
    return lines.join("\n");
  }

  /** Enforce the ≤1,200-token budget by trimming lowest-priority entries first. */
  function clampDeepSave(ds) {
    const out = JSON.parse(JSON.stringify(ds || {}));
    let guard = 1000;
    while (estimateTokens(deepSaveText(out)) > MAX_TOKENS && guard-- > 0) {
      if ((out.files || []).length) out.files.pop();
      else if ((out.interfaces || []).length) out.interfaces.pop();
      else if (((out.bugs || {}).open || []).length) out.bugs.open.pop();
      else if ((out.goal.doneCriteria || []).length) out.goal.doneCriteria.pop();
      else if (out.nextAction) out.nextAction = out.nextAction.slice(0, -40);
      else break;
    }
    return out;
  }

  /** Redact + clamp + persist one Deep Save record; returns the stored object. */
  async function saveDeepSave(input, deps) {
    const d = deps || {};
    const store = d.store || (globalThis.chrome && globalThis.chrome.storage && globalThis.chrome.storage.local);
    const redactor = globalThis.TruncadorRedactor;
    let ds = clampDeepSave(buildDeepSave(input));
    if (redactor && typeof redactor.redactDeep === "function") ds = redactor.redactDeep(ds).value;
    ds.id = `ds-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    if (store) {
      const rec = await store.get(DEEPSAVE_KEY);
      const all = (rec && rec[DEEPSAVE_KEY]) || [];
      all.push(ds);
      while (all.length > MAX_HISTORY) all.shift();
      await store.set({ [DEEPSAVE_KEY]: all });
    }
    return ds;
  }

  /** Latest persisted Deep Save checkpoint (or null when history is empty). */
  async function latestDeepSave(deps) {
    const d = deps || {};
    const store = d.store || (globalThis.chrome && globalThis.chrome.storage && globalThis.chrome.storage.local);
    if (!store) return null;
    const rec = await store.get(DEEPSAVE_KEY);
    const all = (rec && rec[DEEPSAVE_KEY]) || [];
    return all.length ? all[all.length - 1] : null;
  }

  /**
   * v0.2.3 Auto-AI reconciliation: when auto-run stops, merge the pinned pre-run
   * Environment & Invariants/Goal (checkpoint `snapshotId`) with the post-run
   * verified state (latest checkpoint). No pinned snapshot → clean rollback.
   * Returns { merged, rolledBack }.
   */
  async function reconcileAutoRunCheckpoint(deps) {
    const d = deps || {};
    const store = d.store || (globalThis.chrome && globalThis.chrome.storage && globalThis.chrome.storage.local);
    if (!store) return { merged: null, rolledBack: true };
    const rec = await store.get(DEEPSAVE_KEY);
    const all = ((rec && rec[DEEPSAVE_KEY]) || []).slice();
    const pre = d.snapshotId ? all.find((x) => x && x.id === d.snapshotId) : null;
    if (!pre) return { merged: null, rolledBack: true }; // clean rollback path
    const post = all[all.length - 1] || pre;
    const merged = clampDeepSave({
      version: 2, savedAt: new Date().toISOString(), id: `ds-${Date.now()}-merge`,
      goal: { statement: str(pre.goal && pre.goal.statement), doneCriteria: list(pre.goal && pre.goal.doneCriteria) },
      stepConfig: post.stepConfig || {}, files: post.files || [], interfaces: post.interfaces || [],
      bugs: post.bugs || { open: [], lastSentinelVerdict: "" }, nextAction: str(post.nextAction, 300),
    });
    all.push(merged);
    while (all.length > MAX_HISTORY) all.shift();
    await store.set({ [DEEPSAVE_KEY]: all });
    return { merged, rolledBack: false };
  }

  const api = {
    DEEPSAVE_KEY, MAX_TOKENS, SECTIONS, estimateTokens, buildDeepSave, deepSaveText,
    clampDeepSave, saveDeepSave, latestDeepSave, reconcileAutoRunCheckpoint,
  };
  globalThis.TruncadorDeepSave = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
