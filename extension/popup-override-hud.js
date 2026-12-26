/**
 * Truncador — AI Override HUD (popup-override-hud.js)
 * v0.2.2 Pass 2: persistent top-docked banner (never a modal) shown when an AI handoff overrides
 * saved baseline defaults ([!STATELESS]/[!CONSTRAINTS]/[!AUTO_DECIDE]/[!STEP_CONFIG]/[!NEXT_TURN_CONFIG]);
 * locked axes untouched; auto-revert on completion or crash-reopen. Zero deps, no dynamic HTML.
 */
(function (global) {
  "use strict";
  const STORAGE_KEY = "truncador_ai_override_state";
  const AXES = ["stateless", "constraints", "autoDecide", "stepConfig", "nextTurnConfig"];
  let env = null; // { store, t, settingsKey, sendKill } injected by init()
  let live = null; // in-memory state mirror
  let noticeTimer = null;
  /** Snapshot the user's saved baseline from settings (pure). */
  function captureBaseline(settings) {
    const d = (settings && settings.directives) || {};
    return { stateless: Boolean(d.stateless), constraints: d.constraints || null, autoDecide: Boolean(d.autoDecide),
      stepConfig: d.stepConfig || null, nextTurnConfig: d.nextTurnConfig || null, capturedAt: new Date().toISOString() };
  }
  /** Merge one AI axis over the baseline; locked sub-axes always win (pure). */
  function applyAxis(base, axis, ov) {
    if (ov === undefined) return base === undefined ? null : base;
    if (axis !== "stepConfig" || !ov || typeof ov !== "object") return ov;
    const merged = {};
    for (const k of new Set([...Object.keys(base || {}), ...Object.keys(ov)])) {
      const b = (base || {})[k];
      if (b && b.locked) merged[k] = b; // locked: AI cannot override
      else if (ov[k] !== undefined) merged[k] = ov[k];
      else if (b) merged[k] = b;
    }
    return merged;
  }
  /** AI values after overrides, honoring locks (pure). */
  function computeAiValues(baseline, overrides) {
    const out = {};
    for (const axis of AXES) out[axis] = applyAxis(baseline ? baseline[axis] : undefined, axis, overrides ? overrides[axis] : undefined);
    return out;
  }
  /** Baseline→AI diff chips for changed axes only (pure). */
  function diffOverrides(baseline, overrides) {
    const ai = computeAiValues(baseline, overrides), chips = [];
    for (const axis of AXES) {
      const from = baseline && baseline[axis] !== undefined ? baseline[axis] : null;
      if (JSON.stringify(from) !== JSON.stringify(ai[axis])) chips.push({ axis, from, to: ai[axis] });
    }
    return chips;
  }
  /** Build HUD state for an AI override; null when nothing effectively changed. */
  function applyAiOverrides(baseline, overrides) {
    const chips = diffOverrides(baseline, overrides);
    if (!chips.length) return null;
    return { active: true, baseline, aiValues: computeAiValues(baseline, overrides), chips, startedAt: new Date().toISOString(), completed: false };
  }
  /** Task finished → revert to the saved baseline snapshot (pure). */
  function autoRevertOnComplete(state) {
    return state && state.active ? { active: false, reverted: true, at: new Date().toISOString() } : null;
  }
  /** Popup reopened after crash/kill: an unfinished active override is orphaned. */
  function recoverOrphanedOverride(state) {
    return state && state.active && !state.completed ? { active: false, reverted: true, orphanRecovered: true, at: new Date().toISOString() } : null;
  }
  async function getRec(key) { // chrome.storage.local read helper
    if (!env || !env.store || !key) return null;
    const rec = await env.store.get(key); return (rec && rec[key]) || null;
  }
  async function persist(state) { // mirror in RAM, persist, repaint
    live = state;
    if (env && env.store) await env.store.set({ [STORAGE_KEY]: state });
    render();
  }
  /** Write baseline values back into saved settings.directives. */
  async function writeBaselineBack(b) {
    if (!b || !env || !env.store || !env.settingsKey) return;
    const s = (await getRec(env.settingsKey)) || {};
    const d = s.directives || {};
    d.stateless = Boolean(b.stateless); d.autoDecide = Boolean(b.autoDecide);
    if (b.constraints) d.constraints = b.constraints; else delete d.constraints;
    if (b.stepConfig) d.stepConfig = b.stepConfig;
    if (b.nextTurnConfig) d.nextTurnConfig = b.nextTurnConfig;
    s.directives = d;
    await env.store.set({ [env.settingsKey]: s });
  }
  /** Revert & Stop Now: restore baseline, disable AI auto-override, fire TRUNCADOR_KILL. */
  async function revertNow() {
    const st = live || (await getRec(STORAGE_KEY));
    if (st && st.baseline) await writeBaselineBack(st.baseline);
    await persist(autoRevertOnComplete(st) || { active: false });
    if (env && env.sendKill) { try { await env.sendKill(); } catch (err) {} }
  }
  /** Keep as New Baseline: promote AI values to baseline, dismiss banner. */
  async function keepAsNewBaseline() {
    const st = live || (await getRec(STORAGE_KEY));
    if (!st) return persist(null);
    await writeBaselineBack(Object.assign({}, st.baseline, st.aiValues, { capturedAt: new Date().toISOString() }));
    await persist({ active: false, promoted: true, at: new Date().toISOString() });
  }
  const fmt = (v) => (v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
  function text(tag, cls, str) { const n = document.createElement(tag); if (cls) n.className = cls; n.textContent = str; return n; }
  function button(id, label, cls, fn, hintKey) {
    const b = document.createElement("button");
    b.id = id; b.type = "button";
    if (cls) b.className = cls; b.textContent = label;
    if (hintKey) b.dataset.hintKey = hintKey;
    b.addEventListener("click", () => { fn(); }); return b;
  }
  /** Render (or clear) the persistent banner. No-op outside a DOM. */
  function render() {
    if (typeof document === "undefined" || !document.body) return;
    const old = document.getElementById("override-hud"); if (old) old.remove();
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    const st = live; if (!st) return;
    const t = (env && env.t) || ((k) => k);
    const bar = document.createElement("div");
    bar.id = "override-hud"; bar.className = "override-hud";
    bar.setAttribute("role", "status");
    if (st.active) {
      bar.append(text("strong", "override-hud-title", t("hud.title")), text("p", "override-hud-msg", t("hud.message")));
      const chips = document.createElement("div"); chips.className = "override-chips";
      for (const c of st.chips || []) chips.appendChild(text("span", "override-chip", `${c.axis}: ${fmt(c.from)} → ${fmt(c.to)}`));
      const row = document.createElement("div"); row.className = "override-actions";
      row.append(button("override-revert", t("hud.revertStop"), "kill", revertNow, "hint.hudRevert"), button("override-keep", t("hud.keepBaseline"), "", keepAsNewBaseline, "hint.hudKeep"));
      bar.append(chips, row);
    } else {
      bar.classList.add("reverted"); bar.appendChild(text("span", "", t("hud.reverted")));
      noticeTimer = setTimeout(() => { live = null; render(); }, 4000); // brief notice, then dismiss
    }
    document.body.prepend(bar); // top-docked, never a modal
  }
  const api = {
    STORAGE_KEY, AXES, captureBaseline, applyAxis, computeAiValues, diffOverrides,
    applyAiOverrides, autoRevertOnComplete, recoverOrphanedOverride, render, revertNow, keepAsNewBaseline,
    async init(deps) { // wire the HUD: recover orphaned overrides, then show banner if active
      env = Object.assign({ store: global.chrome && global.chrome.storage && global.chrome.storage.local }, deps || {});
      const st = await getRec(STORAGE_KEY);
      const recovered = recoverOrphanedOverride(st);
      if (recovered) { await writeBaselineBack(st.baseline); await persist(recovered); } else await persist(st);
    },
    async activate(overrides, baseline) { // apply an AI override set; shows the banner
      const base = baseline || (live && live.baseline) || (await getRec(STORAGE_KEY) || {}).baseline || captureBaseline((await getRec(env.settingsKey)) || {});
      const st = applyAiOverrides(base, overrides);
      if (st) await persist(st);
      return st;
    },
    async complete() { // task finished → auto-revert to baseline
      const st = live || (await getRec(STORAGE_KEY));
      const r = autoRevertOnComplete(st); if (r) { await writeBaselineBack(st.baseline); await persist(r); }
      return r;
    },
    async onSettingsSaved(settings) { // settings changed while idle → keep baseline fresh
      const st = live || (await getRec(STORAGE_KEY));
      if (!st || !st.active) await persist({ active: false, baseline: captureBaseline(settings), at: new Date().toISOString() });
    },
  };
  global.TruncadorOverrideHud = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);