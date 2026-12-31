/** Truncador — Auto-AI Orchestrator bridge (popup-bridge.js). v0.2.3 Pass 4: 🤖 card arms bounded Architect
 * dispatch verified via Sentinel, launches cwd-pinned opencode sessions, Runner Online/Off pill + ⏹/📋/▶ controls,
 * and mirrors the /health model to storage for the copilot pill. DOM only. */

"use strict";

(() => {
  const SETTINGS_KEY = "truncador.settings";
  const RC = globalThis.TruncadorRunnerClient || {};
  const DEFAULT_URL = RC.DEFAULT_URL || "http://127.0.0.1:4815";
  const SLASH_CMDS = ["/new", "/compact", "/undo", "/status"];
  const CMD_HINT = { "/new": "hint.autoaiCmdNew", "/compact": "hint.autoaiCmdCompact",
    "/undo": "hint.autoaiCmdUndo", "/status": "hint.autoaiCmdStatus" };
  const DEFAULTS = { enabled: false, cwd: "", sessionId: null, preAutoDeepSnapshot: null, url: DEFAULT_URL, secret: "" };
  const HEALTH_EVERY_MS = 5000;
  const MODEL_KEY = "truncador_model"; // health.model mirror — the copilot model pill reads this
  const START_CMD = "cd ~/truncador && npm run runner"; // ▶ Start Runner fallback copy target

  let env = null, i18n = null, state = null; // injected store; own i18n instance; settings.autoAi mirror per DEFAULTS
  let lastModel = ""; const views = []; // /health model echo (storage write on change); mounted cards: Simple + Pro Bridge

  const t = (key, vars) => (i18n ? i18n.t(key, vars) : key);
  const client = () => RC.createClient({ url: state.url, secret: state.secret });
  const runnerAddr = () => { try { return new URL(state.url).host; } catch (err) { return state.url; } };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls; if (text != null) n.textContent = text;
    return n;
  }

  function btn(label, cls, hintKey, onClick) {
    const b = el("button", cls, label);
    b.type = "button"; b.dataset.hintKey = hintKey;
    b.addEventListener("click", onClick);
    return b;
  }

  function input(type, cls, phKey, hintKey, onCh) {
    const n = el("input", cls);
    n.type = type; n.placeholder = t(phKey);
    n.dataset.hintKey = hintKey; n.addEventListener("change", onCh);
    return n;
  }

  const getSettings = async () => ((await env.store.get(SETTINGS_KEY)) || {})[SETTINGS_KEY] || {};

  /** Read-modify-write truncador.settings so popup.js fields are never clobbered. */
  async function saveAutoAi(patch) {
    Object.assign(state, patch);
    const s = await getSettings();
    s.autoAi = state;
    await env.store.set({ [SETTINGS_KEY]: s });
  }

  /** Arm: pin the latest Deep Save as pre-run snapshot; HUD banner only on a real diff. */
  async function armAutoAi() {
    const ds = globalThis.TruncadorDeepSave;
    const latest = ds && ds.latestDeepSave ? await ds.latestDeepSave({ store: env.store }) : null;
    await saveAutoAi({ enabled: true, preAutoDeepSnapshot: latest ? latest.id : null });
    const hud = globalThis.TruncadorOverrideHud;
    if (hud && hud.activate) await hud.activate({ autoDecide: true }, hud.captureBaseline(await getSettings()));
    return t("autoai.armed");
  }

  /** Disarm / Revert & Stop Now: merge pinned pre-run goal with post-run verified state. */
  async function disarmAutoAi() {
    const snap = state.preAutoDeepSnapshot;
    await saveAutoAi({ enabled: false, sessionId: null });
    const hud = globalThis.TruncadorOverrideHud; if (hud && hud.complete) await hud.complete();
    const ds = globalThis.TruncadorDeepSave;
    if (!ds || !ds.reconcileAutoRunCheckpoint) return t("autoai.stopped");
    const r = await ds.reconcileAutoRunCheckpoint({ store: env.store, snapshotId: snap });
    await saveAutoAi({ preAutoDeepSnapshot: null });
    return r.rolledBack ? t("autoai.rolledBack") : t("autoai.merged");
  }

  async function toggleAutoAi() {
    setStatus(state.enabled ? await disarmAutoAi() : await armAutoAi(), false); refresh();
  }

  const fail = (err) => setStatus(t("autoai.failed", { error: String((err && err.message) || err) }), true);

  async function launchSession(cwdValue) {
    try {
      const cwd = String(cwdValue == null ? state.cwd : cwdValue).trim();
      await saveAutoAi({ cwd });
      const rec = await client().call("POST", "/session/launch", { cwd });
      if (rec.error) throw new Error(rec.error);
      await saveAutoAi({ sessionId: rec.sessionId });
      setStatus(rec.warning ? t("autoai.launchedWarn", { id: rec.sessionId, warning: rec.warning })
        : t("autoai.launched", { id: rec.sessionId, pid: rec.pid }), false);
    } catch (err) { fail(err); }
  }

  async function sendSlash(cmd) {
    if (!state.sessionId) return setStatus(t("autoai.noSession"), true);
    try {
      const rec = await client().call("POST", "/session/cmd", { sessionId: state.sessionId, cmd });
      if (rec.error) throw new Error(rec.error);
      setStatus(t("autoai.cmdSent", { cmd }), false);
    } catch (err) { fail(err); }
  }

  /** ⏸ Shelve Run: persist cwd + git HEAD SHA + Deep Save checkpoint + queue; runner stops the session. */
  async function shelveRun(cwdValue) {
    try {
      const cwd = String(cwdValue == null ? state.cwd : cwdValue).trim();
      if (!cwd) return setStatus(t("autoai.shelveNoCwd"), true);
      await saveAutoAi({ cwd });
      const ds = globalThis.TruncadorDeepSave;
      const latest = ds && ds.latestDeepSave ? await ds.latestDeepSave({ store: env.store }) : null;
      const rec = await client().call("POST", "/run/shelve", {
        runId: `run-${Date.now()}`, cwd, sessionId: state.sessionId,
        checkpoint: latest || null, queue: Array.isArray(state.queue) ? state.queue : [],
      });
      if (rec.error) throw new Error(rec.error);
      await saveAutoAi({ sessionId: null }); // the runner cleanly stopped the session for us
      setStatus(t("autoai.shelved", { id: rec.runId, steps: rec.stepsLeft }), false);
    } catch (err) { fail(err); }
  }

  /** ▶ Resume Shelved: newest shelved run → restore its Deep Save, relaunch at the exact next step. */
  async function resumeShelved() {
    try {
      const list = await client().call("GET", "/run/shelved", null);
      const runs = Array.isArray(list.runs) ? list.runs : [];
      if (!runs.length) return setStatus(t("autoai.noShelved"), true);
      const rec = await client().call("POST", "/run/resume", { runId: runs[0].runId });
      if (rec.error === "GIT_HEAD_MISMATCH") {
        return setStatus(t("autoai.headMismatch", { expected: rec.expected, actual: rec.actual }), true);
      }
      if (rec.error) throw new Error(rec.error);
      const ds = globalThis.TruncadorDeepSave;
      if (rec.checkpoint && ds && ds.saveDeepSave) await ds.saveDeepSave(rec.checkpoint, { store: env.store });
      await saveAutoAi({ cwd: rec.cwd, sessionId: rec.session ? rec.session.sessionId : null });
      setStatus(t("autoai.resumed", { id: rec.runId, step: rec.nextStep || "—" }), false);
    } catch (err) { fail(err); }
  }

  /** v0.6.3: one native-messaging round trip to com.truncador.runner; rejects when no host is registered. */
  function sendNative(cmd) {
    return new Promise((resolve, reject) => {
      const rt = globalThis.chrome && chrome.runtime;
      if (!rt || typeof rt.sendNativeMessage !== "function") return reject(new Error("NO_NATIVE_MESSAGING"));
      rt.sendNativeMessage("com.truncador.runner", { cmd }, (reply) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message || "NATIVE_ERROR")); else resolve(reply || {});
      });
    });
  }

  /** Nudge popup-bay's 🛰️ pill to repaint now instead of waiting for its 10s poll. */
  function refreshRunnerPill() {
    try { const bay = globalThis.TruncadorBay; if (bay && bay.pollPills) bay.pollPills(); } catch (err) { /* next poll repaints */ }
  }

  /** ⏹ Stop Runner: native host SIGTERMs the runner PID; without a host, fall back to POST /shutdown. */
  async function stopRunner() {
    try {
      const reply = await sendNative("stop");
      if (reply && reply.ok) { setStatus(t("autoai.runnerStopped"), false); refreshRunnerPill(); return; }
      throw new Error((reply && reply.error) || "STOP_FAILED");
    } catch (err) {
      try { await client().call("POST", "/shutdown", {}); setStatus(t("autoai.runnerStopping"), false); }
      catch (err2) { fail(err2); }
    }
  }

  /** 📋 Copy Start Cmd: hand the user the exact terminal line to boot the runner. */
  async function copyStartCmd() {
    const c = globalThis.TruncadorCopilot || {}; const ok = c.copyText ? await c.copyText(START_CMD) : false;
    setStatus(ok ? t("autoai.startCmdCopied") : START_CMD, !ok);
  }

  /** ▶ Start Runner: v0.6.3 one-click via the native host; on lastError copy the start command + setup hint. */
  async function startRunner() {
    try {
      const reply = await sendNative("start");
      if (reply && reply.running) { setStatus(t("autoai.runnerStarted"), false); refreshRunnerPill(); return; }
      throw new Error((reply && reply.error) || "NOT_RUNNING");
    } catch (err) {
      await copyStartCmd(); // no native host (or start failed): clipboard fallback + "npm run setup" hint toast
    }
  }

  /** Card UI — built twice (Simple view + Pro → Bridge); shared state, per-view refs. */
  function buildCard() {
    const title = btn("", "autoai-toggle", "hint.autoaiToggle", () => toggleAutoAi());
    const pill = el("span", "autoai-pill autoai-off");
    const head = el("div", "autoai-head"); head.append(title, pill);
    const cwd = input("text", "autoai-cwd", "autoai.cwdPlaceholder", "hint.autoaiCwd",
      () => saveAutoAi({ cwd: cwd.value.trim() }));
    const launch = btn(t("autoai.launch"), "primary", "hint.autoaiLaunch", () => launchSession(cwd.value));
    const bar = el("div", "row autoai-slash");
    for (const cmd of SLASH_CMDS) bar.appendChild(btn(cmd, "", CMD_HINT[cmd], () => sendSlash(cmd)));
    const life = el("div", "row autoai-life");
    life.append(btn(t("autoai.shelve"), "", "hint.autoaiShelve", () => shelveRun(cwd.value)),
      btn(t("autoai.resume"), "", "hint.autoaiResume", () => resumeShelved()));
    const rPill = el("span", "autoai-pill autoai-off"); const rBar = el("div", "row autoai-life");
    rBar.append(rPill, btn(t("autoai.stopRunner"), "", "hint.stopRunner", () => stopRunner()),
      btn(t("autoai.copyStartCmd"), "", "hint.copyStartCmd", () => copyStartCmd()),
      btn(t("autoai.startRunner"), "", "hint.startRunner", () => startRunner()));
    const url = input("text", "autoai-url", "autoai.urlPlaceholder", "hint.autoaiUrl",
      () => saveAutoAi({ url: url.value.trim() || DEFAULT_URL }));
    const secret = input("password", "autoai-secret", "autoai.secretPlaceholder", "hint.autoaiSecret",
      () => saveAutoAi({ secret: secret.value.trim() }));
    const status = el("span", "status autoai-status"); status.setAttribute("role", "status");
    const root = el("div", "autoai-card");
    root.append(head, el("label", "", t("autoai.cwd")), cwd, launch, bar, life, rBar, url, secret, status);
    return { root, refs: { title, pill, rPill, cwd, url, secret, status } };
  }

  function setStatus(msg, isError) {
    for (const v of views) {
      v.refs.status.textContent = msg || ""; v.refs.status.classList.toggle("error", Boolean(isError));
    }
  }

  /** Repaint every mounted card from shared state. */
  function refresh() {
    for (const v of views) {
      const word = state.enabled ? t("autoai.armedWord") : t("autoai.offWord");
      v.refs.title.textContent = `${t("autoai.title")}: ${word}`;
      v.refs.cwd.value = state.cwd || ""; v.refs.url.value = state.url || DEFAULT_URL;
      v.refs.secret.value = state.secret || "";
    }
  }

  /** v0.6.2: the always-visible topbar 🌉 pill mirrors this exact health state. popup-bay.js no longer
   * writes it, so the header pill and the Deck tab Bridge pill can never desync again. */
  function paintTopBridgePill(ok, addr) {
    if (typeof document === "undefined" || !document.getElementById) return; // headless: tests only
    const p = document.getElementById("bridge-pill");
    if (!p) return;
    p.textContent = ok ? "🌉 ●" : "🌉 ○";
    p.className = `status-pill ${ok ? "status-on" : "status-off"}`;
    p.title = ok ? t("autoai.pillOn", { addr }) : t("autoai.pillOff");
  }

  /** Live pills: signed GET /health → Bridge Connected + Runner Online/Off; mirrors the model to storage.
   * v0.6.2: ANY HTTP response (200 or 401) means the runner is online — a 401 only means the pasted
   * secret does not match, and the pill then points at ~/.config/truncador/runner.secret. */
  async function pollHealth() {
    let health = null; try { health = await client().health(); } catch (err) { health = null; }
    const answered = Boolean(health); // any HTTP answer = runner up; a thrown fetch = offline
    const unauthorized = answered && health.__status === 401;
    const ok = Boolean(health && health.ok), addr = runnerAddr(), model = String((health && health.model) || "");
    if (model !== lastModel) { lastModel = model; env.store.set({ [MODEL_KEY]: model }); }
    paintTopBridgePill(ok, addr); // topbar 🌉 pill: same state the Deck pills get below
    for (const v of views) {
      v.refs.pill.textContent = ok ? t("autoai.pillOn", { addr }) : t("autoai.pillOff");
      v.refs.rPill.textContent = answered
        ? `🟢 Runner: Online (${addr})${unauthorized ? " (401 — paste secret from ~/.config/truncador/runner.secret)" : ""}`
        : "⚪ Runner: Off";
      v.refs.pill.className = `autoai-pill ${ok ? "autoai-on" : "autoai-off"}`;
      v.refs.rPill.className = `autoai-pill ${answered ? "autoai-on" : "autoai-off"}`;
    }
  }

  function mount() {
    if (typeof document === "undefined" || !document.getElementById) return; // headless: tests only
    for (const id of ["deck-controls"]) {
      const host = document.getElementById(id);
      if (!host) continue;
      const card = buildCard(); views.push(card);
      host.appendChild(card.root); // Deck tab: orchestrator + runner controls below the cockpit button
    }
  }

  /** Boot: load settings + own i18n, mount cards, start health polling. */
  async function boot(deps = {}) {
    env = Object.assign({ store: globalThis.chrome && globalThis.chrome.storage.local }, deps);
    state = Object.assign({}, DEFAULTS, (await getSettings()).autoAi || {});
    try { i18n = globalThis.TruncadorI18n ? await TruncadorI18n.init(deps.i18nLoad) : null; }
    catch (err) { i18n = null; } // labels fall back to raw keys; the card still works
    mount(); refresh();
    pollHealth(); if (views.length) setInterval(pollHealth, HEALTH_EVERY_MS);
  }

  const api = { SETTINGS_KEY, DEFAULT_URL, SLASH_CMDS, boot, armAutoAi, disarmAutoAi, shelveRun, resumeShelved, stopRunner, startRunner };
  globalThis.TruncadorBridge = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // Popup context: self-mount once the DOM is parsed (scripts sit at end of <body>).
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("simple-view")) boot().catch(() => {});
})();