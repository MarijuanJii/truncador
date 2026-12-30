/**
 * Truncador — 🔔 Notification Bay (popup-bay.js, v0.6.2)
 *
 * Zero-dependency popup module (browser global + Node export). Owns:
 *  - the always-visible topbar Bridge + Runner status pills (own lightweight
 *    unsigned /health probe — any HTTP response, even 401, proves the runner
 *    is up; only a fetch rejection means offline),
 *  - the 🔔 bell badge with unread count, mirrored into chrome.storage.local
 *    (`truncador.bay`) so the count survives popup reloads,
 *  - the Notification Bay drawer: chronological events (milestones, permission
 *    requests, Architect escalations, [!CROSS_NOTE] ideas, Sentinel verdicts)
 *    with context actions — 1-click Approve Once / Always Allow / Deny for
 *    permissions and an inline Reply-to-Architect box that injects into the
 *    active session through the signed POST /session/cmd seam.
 * DOM is built with createElement/textContent only (no dynamic HTML); all
 * runner traffic goes through the unsigned loopback /deck/bay endpoints or
 * TruncadorRunnerClient when a signature is required.
 */

"use strict";

(() => {
  const BAY_STORE_KEY = "truncador.bay"; // chrome.storage.local mirror of the ring
  const HEALTH_EVERY_MS = 10_000; // topbar pill refresh cadence
  const BAY_EVERY_MS = 5_000; // bell badge / drawer refresh cadence
  const DEFAULT_BASE = "http://127.0.0.1:4815";
  const KIND_ICON = { milestone: "🎯", permission: "🔐", escalation: "🚨", "cross-note": "📌", sentinel: "🛡️" };

  let D = null; // deps injected by popup-pro.js init(): $, on, t, store, getJson, SETTINGS_KEY
  let fetchImpl = null; // injectable for tests
  let drawerOpen = false;
  let lastEvents = [];

  const t = (key, vars) => (D && D.t ? D.t(key, vars) : key);
  const $ = (id) => document.getElementById(id);
  const doFetch = (...args) => (fetchImpl || globalThis.fetch)(...args);

  /** Runner base URL from settings.autoAi.url (same source popup-bridge.js uses). */
  async function runnerBase() {
    try {
      const s = await D.getJson(D.SETTINGS_KEY, {});
      return String(((s.autoAi || {}).url) || DEFAULT_BASE).replace(/\/$/, "");
    } catch (err) { return DEFAULT_BASE; }
  }

  // --- Topbar pills -------------------------------------------------------------------------

  async function pollPills() {
    const base = await runnerBase();
    let online = false;
    try { await doFetch(`${base}/health`, { method: "GET" }); online = true; } catch (err) { online = false; }
    const rPill = $("runner-pill");
    if (rPill) {
      rPill.textContent = online ? "🛰️ ●" : "🛰️ ○";
      rPill.className = `status-pill ${online ? "status-on" : "status-off"}`;
      rPill.title = online ? "Runner online (127.0.0.1:4815)" : "Runner offline"; // v0.6.2: any HTTP answer (incl. 401) means online
    }
    let armed = false;
    try { armed = Boolean(((await D.getJson(D.SETTINGS_KEY, {})).autoAi || {}).enabled); } catch (err) { armed = false; }
    const bPill = $("bridge-pill");
    if (bPill) {
      bPill.textContent = armed ? "🌉 ●" : "🌉 ○";
      bPill.className = `status-pill ${armed ? "status-on" : "status-off"}`;
    }
  }

  // --- Bell badge + storage mirror -----------------------------------------------------------

  async function refreshBay() {
    const base = await runnerBase();
    let data = null;
    try { const res = await doFetch(`${base}/deck/bay`); data = await res.json(); } catch (err) { data = null; }
    const events = (data && Array.isArray(data.events)) ? data.events : [];
    const unread = (data && Number(data.unread)) || 0;
    lastEvents = events;
    try { await D.store.set({ [BAY_STORE_KEY]: { events: events.slice(-50), unread } }); } catch (err) { /* storage full */ }
    const badge = $("bay-badge");
    if (badge) { badge.textContent = String(unread); badge.hidden = unread === 0; }
    if (drawerOpen) renderList();
    return { events, unread };
  }

  // --- Drawer (createElement/textContent only) ------------------------------------------------

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  }

  function timeLabel(ev) {
    try { return new Date(Number(ev.at) || Date.now()).toLocaleTimeString(); } catch (err) { return ""; }
  }

  function actionButton(label, cls, onClick) {
    const b = el("button", cls || "chip", label);
    b.addEventListener("click", onClick);
    return b;
  }

  async function postDone(id, actions) {
    const base = await runnerBase();
    try {
      // v0.6.2 Vector A: the bay mutation seam is HMAC-gated — sign via the
      // shared client when a secret is configured (same pattern as replies).
      const RC = globalThis.TruncadorRunnerClient;
      let s = {};
      try { s = await D.getJson(D.SETTINGS_KEY, {}); } catch (err) { s = {}; }
      const secret = String(((s.autoAi || {}).secret) || "");
      if (RC && RC.createClient && secret) {
        await RC.createClient({ url: base, secret }).call("POST", "/deck/bay/done", { id, actions });
      } else {
        await doFetch(`${base}/deck/bay/done`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, actions }),
        });
      }
    } catch (err) { /* runner offline — badge retries on next poll */ }
    await refreshBay();
  }

  /** Reply-to-Architect: signed POST /session/cmd into the active auto-AI session. */
  async function replyToArchitect(text) {
    const RC = globalThis.TruncadorRunnerClient;
    if (!RC || !RC.createClient) return false;
    let s = {};
    try { s = await D.getJson(D.SETTINGS_KEY, {}); } catch (err) { s = {}; }
    const auto = s.autoAi || {};
    if (!auto.secret || !auto.sessionId) return false;
    const client = RC.createClient({ url: String(auto.url || DEFAULT_BASE), secret: String(auto.secret) });
    await client.call("POST", "/session/cmd", { sessionId: String(auto.sessionId), cmd: text });
    return true;
  }

  // --- v0.6.2 ETA post-mortem ------------------------------------------------------------------
  // The runner journals estMinutes; the popup mirrors the run clock locally so a
  // completed run can report its top delay counters when it overran the estimate.

  const ETA_STORE_KEY = "truncador.eta";
  const DELAY_COUNTERS = ["compactions", "sentinelRetries", "subagentWaves", "permissionWaits"];
  const memEtaStore = new Map(); // fallback when chrome.storage is absent (headless tests)

  async function etaGet() {
    try { if (D && D.store) return (await D.store.get(ETA_STORE_KEY)) || {}; } catch (err) { /* fall through */ }
    return memEtaStore.has(ETA_STORE_KEY) ? memEtaStore.get(ETA_STORE_KEY) : {};
  }

  async function etaSet(rec) {
    try { if (D && D.store) { await D.store.set({ [ETA_STORE_KEY]: rec }); return; } } catch (err) { /* fall through */ }
    memEtaStore.set(ETA_STORE_KEY, rec);
  }

  async function etaRemove() {
    try { if (D && D.store) { await D.store.remove(ETA_STORE_KEY); return; } } catch (err) { /* fall through */ }
    memEtaStore.delete(ETA_STORE_KEY);
  }

  /** Record run start: startedAt + deterministic estMinutes (default 5 min/step-ish). */
  async function beginRunEta(estMinutes = 10, stepCount = 0) {
    const est = Number.isFinite(Number(estMinutes)) ? Number(estMinutes) : 5 + 3 * Math.max(0, Number(stepCount) || 0);
    const rec = { startedAt: Date.now(), estMinutes: est, counters: Object.fromEntries(DELAY_COUNTERS.map((c) => [c, 0])) };
    await etaSet(rec);
    return rec;
  }

  /** Bump one delay counter (compactions, sentinelRetries, subagentWaves, permissionWaits). */
  async function bumpDelay(name, by = 1) {
    const key = String(name || "");
    if (!DELAY_COUNTERS.includes(key)) return { ok: false, error: "UNKNOWN_COUNTER" };
    const rec = await etaGet();
    rec.counters = rec.counters || {};
    rec.counters[key] = (Number(rec.counters[key]) || 0) + Math.max(1, Number(by) || 1);
    await etaSet(rec);
    return { ok: true, counter: key, value: rec.counters[key] };
  }

  /** On completion: elapsedMin - estMinutes; when over, log/return top 1–2 delay counters. */
  async function finishRunEta() {
    const rec = await etaGet();
    if (!rec || !rec.startedAt) return { ok: false, error: "NO_RUN" };
    const elapsedMin = (Date.now() - Number(rec.startedAt)) / 60_000;
    const estMin = Number(rec.estMinutes) || 0;
    const overrun = elapsedMin - estMin;
    await etaRemove();
    if (overrun <= 0) return { ok: true, elapsedMin: Number(elapsedMin.toFixed(2)), estMinutes: estMin, overran: false, topDelays: [] };
    const top = Object.entries(rec.counters || {}).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]).slice(0, 2);
    const lines = top.map(([name, value]) => `eta overrun +${overrun.toFixed(1)}min: ${name} ×${value}`);
    for (const line of lines) console.info(`[truncador] ${line}`); // delay post-mortem log
    return { ok: true, elapsedMin: Number(elapsedMin.toFixed(2)), estMinutes: estMin, overrunMin: Number(overrun.toFixed(2)), overran: true, topDelays: lines };
  }

  function renderDetail(host, ev) {
    host.textContent = "";
    host.append(el("h3", "bay-detail-title", `${KIND_ICON[ev.kind] || "🔔"} ${ev.title}`));
    if (ev.detail) host.append(el("p", "bay-detail-body", ev.detail));
    host.append(el("p", "bay-detail-time", timeLabel(ev)));
    const row = el("div", "row bay-actions");
    if (ev.kind === "permission" && !ev.done) {
      row.append(actionButton(t("bay.approveOnce"), "primary", () => postDone(ev.id, ["approve-once"])));
      row.append(actionButton(t("bay.alwaysAllow"), "", () => postDone(ev.id, ["always-allow"])));
      row.append(actionButton(t("bay.deny"), "cp-delete", () => postDone(ev.id, ["deny"])));
    } else if (ev.kind === "escalation" && !ev.done) {
      const box = el("textarea", "bay-reply");
      box.rows = 3; box.placeholder = t("bay.replyPlaceholder");
      row.append(actionButton(t("bay.send"), "primary", async () => {
        const text = box.value.trim();
        if (!text) return;
        await replyToArchitect(text);
        await postDone(ev.id, ["replied"]);
      }));
      host.append(box);
    } else if (!ev.done) {
      row.append(actionButton(t("bay.done"), "", () => postDone(ev.id, [])));
    }
    host.append(row);
  }

  function renderList() {
    const list = $("bay-list");
    if (!list) return;
    list.textContent = "";
    if (!lastEvents.length) { list.append(el("p", "hint", t("bay.empty"))); return; }
    for (const ev of lastEvents.slice().reverse()) { // chronological, newest first
      const item = el("div", `bay-item${ev.done ? " bay-done" : ""}`);
      item.append(el("span", "bay-icon", KIND_ICON[ev.kind] || "🔔"));
      const main = el("div", "bay-main");
      main.append(el("span", "bay-title", ev.title));
      main.append(el("span", "bay-time", timeLabel(ev)));
      item.append(main);
      item.addEventListener("click", () => renderDetail($("bay-detail"), ev));
      list.append(item);
    }
  }

  function ensureDrawer() {
    if ($("bay-overlay")) return;
    const overlay = el("div", "bay-overlay"); overlay.id = "bay-overlay";
    const panel = el("div", "bay-panel");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    const head = el("div", "bay-head");
    head.append(el("h2", "", t("bay.title")));
    const close = actionButton("✕", "cp-delete", closeDrawer);
    head.append(close);
    const body = el("div", "bay-body");
    const list = el("div", "bay-list"); list.id = "bay-list";
    const detail = el("div", "bay-detail"); detail.id = "bay-detail";
    body.append(list, detail);
    panel.append(head, body);
    overlay.append(panel);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) closeDrawer(); });
    document.body.appendChild(overlay);
  }

  function openDrawer() { ensureDrawer(); drawerOpen = true; renderList(); refreshBay(); }
  function closeDrawer() { drawerOpen = false; const o = $("bay-overlay"); if (o) o.remove(); }

  // --- Init ----------------------------------------------------------------------------------

  globalThis.TruncadorBay = {
    BAY_STORE_KEY, KIND_ICON, ETA_STORE_KEY, DELAY_COUNTERS, // test seams
    pollPills, refreshBay, openDrawer, closeDrawer, replyToArchitect,
    beginRunEta, bumpDelay, finishRunEta,
    init(deps) {
      D = deps;
      fetchImpl = deps.fetchImpl || null;
      D.on("bay-bell", "click", () => (drawerOpen ? closeDrawer() : openDrawer()));
      pollPills(); refreshBay();
      setInterval(pollPills, HEALTH_EVERY_MS);
      setInterval(refreshBay, BAY_EVERY_MS);
    },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.TruncadorBay;
})();
