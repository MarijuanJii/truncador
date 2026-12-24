/**
 * Truncador — Simple/Pro mode UI + Pro drawer (popup-pro.js)
 *
 * Zero-dependency popup extension. Owns: the mode switch (Simple default,
 * Pro opt-in), the dismissible preview badge note, the embedded scratchpad
 * bridge, the 📌 Dock pin, the 4-tab Pro drawer (Presets / Checkpoints / Bridge / Lab), the
 * STEP_CONFIG preset controls with axis locks, Co-Design Critic stances,
 * Roadmap toggle, [!CADENCE:] Working Style Card, Preview drawer wiring,
 * snooze and site-enable. popup.js injects its helpers via init(deps);
 * all DOM updates use createElement/textContent — never innerHTML.
 */

"use strict";

(() => {
  let D = null; // deps injected by popup.js: $, on, el, t, setStatus, copyText, getJson, store, buildPayload, handoffStatus, SETTINGS_KEY
  const P = () => globalThis.TruncadorProtocol;
  const $ = (id) => document.getElementById(id); // same helper popup.js injects as D.$

  const saveSettings = async (patch) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    Object.assign(s, patch);
    await D.store.set({ [D.SETTINGS_KEY]: s });
    return s;
  };

  const patchDirectives = async (fn) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const d = s.directives || {};
    fn(d);
    await saveSettings({ directives: d });
  };

  // --- Mode switch (Simple default / Pro opt-in) ---------------------------------

  function applyMode(mode) {
    const pro = mode === "pro";
    document.body.classList.toggle("mode-pro", pro);
    document.body.classList.toggle("mode-simple", !pro);
    $("mode-simple").classList.toggle("active", !pro);
    $("mode-pro").classList.toggle("active", pro);
    const sv = $("simple-view");
    const pd = $("pro-drawer");
    if (sv) sv.hidden = pro;
    if (pd) pd.hidden = !pro;
    // Mutually exclusive views: exactly one of simple-view / pro-drawer is shown.
    $("simple-view").hidden = pro;
    $("pro-drawer").hidden = !pro;
  }

  // --- Preview Raw Payload drawer --------------------------------------------------

  async function openPreview() {
    const p = await D.buildPayload();
    $("preview-payload").textContent = p.redactedText; // textContent only, never innerHTML
    $("preview-stats").textContent = p.redactionCount > 0
      ? D.t("preview.stats", { count: p.redactionCount, rules: p.matchedRules.join(", ") })
      : D.t("preview.clean");
    $("preview-overlay").hidden = false;
  }

  async function injectPayload(text) {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const inject = s.inject || {};
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.tabs.sendMessage(tab.id, {
      type: "truncador:insert-prompt", text,
      wrapFence: inject.wrapFence !== false, send: Boolean(inject.sendNow),
    });
  }

  // --- Simple mode controls ----------------------------------------------------------

  function wireSimple() {
    D.on("simple-target", "change", () => saveSettings({ targetAi: $("simple-target").value }));
    D.on("simple-depth", "change", () => {
      $("cp-depth").value = $("simple-depth").value;
      saveSettings({ simpleDepth: $("simple-depth").value });
    });
    // Scratchpad mirrors into the Draft Vault; popup.js owns the debounced redacted autosave.
    let timer = null;
    D.on("simple-scratch", "input", () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        $("draft-vault").value = $("simple-scratch").value;
        $("draft-vault").dispatchEvent(new Event("input"));
      }, 300);
    });
    D.on("simple-preview", "click", openPreview);
    D.on("simple-copy-inject", "click", async () => {
      const p = await D.buildPayload();
      const ok = await D.copyText(p.redactedText);
      let injected = false;
      try { await injectPayload(p.redactedText); injected = true; } catch (err) {}
      if (!ok) D.setStatus($("simple-status"), D.t("checkpoints.clipboardBlocked"), true);
      else if (injected) D.setStatus($("simple-status"), D.t("simple.injected", { target: $("simple-target").value }));
      else D.setStatus($("simple-status"), D.t("simple.copied"));
    });
  }

  async function loadSimple() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    if (s.targetAi) $("simple-target").value = s.targetAi;
    if (s.simpleDepth) { $("simple-depth").value = s.simpleDepth; $("cp-depth").value = s.simpleDepth; }
  }

  // --- Pro drawer: tab switching -------------------------------------------------------

  function activateDrawerTab(name) {
    for (const b of document.querySelectorAll(".pro-tab")) {
      const on = b.dataset.ptab === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    }
    for (const p of document.querySelectorAll(".pro-panel")) p.classList.toggle("active", p.id === `ptab-${name}`);
  }

  function wireDrawerTabs() {
    for (const btn of document.querySelectorAll(".pro-tab")) {
      btn.addEventListener("click", () => activateDrawerTab(btn.dataset.ptab));
    }
  }

  // --- Presets panel: STEP_CONFIG axes + locks, CRITIQUE, ROADMAP -----------------------

  const AXIS_SELECTS = [["preset-persona", "persona"], ["preset-mod", "mod"], ["preset-depth", "depth"]];
  const LOCK_IDS = { persona: "lock-persona", mod: "lock-mod", depth: "lock-depth" };

  function fillPresetSelects() {
    for (const [id, axis] of AXIS_SELECTS) {
      const sel = $(id);
      for (const value of P().STEP_ENUMS[axis]) {
        const opt = document.createElement("option");
        opt.value = value; opt.textContent = value;
        sel.appendChild(opt);
      }
    }
  }

  async function loadPresets() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const d = s.directives || {};
    for (const [id, axis] of AXIS_SELECTS) {
      const a = d.stepConfig && d.stepConfig[axis];
      if (a) { $(id).value = a.value; $(LOCK_IDS[axis]).checked = Boolean(a.locked); }
    }
    $("critique-stance").value = d.critique || "";
    $("roadmap-toggle").checked = Boolean(d.roadmap);
  }

  function wirePresets() {
    D.on("preset-apply", "click", async () => {
      const axes = {};
      for (const [id, axis] of AXIS_SELECTS) axes[axis] = { value: $(id).value, locked: $(LOCK_IDS[axis]).checked };
      const v = P().validateStepAxes(axes);
      if (!v.valid) { D.setStatus($("preset-status"), D.t("presets.invalid", { values: v.errors.join(", ") }), true); return; }
      await patchDirectives((d) => { d.stepConfig = v.axes; });
      D.setStatus($("preset-status"), D.t("presets.applied"));
    });
    D.on("critique-stance", "change", async () => {
      await patchDirectives((d) => { d.critique = $("critique-stance").value || null; });
    });
    D.on("roadmap-toggle", "change", async () => {
      await patchDirectives((d) => { d.roadmap = $("roadmap-toggle").checked; });
    });
  }

  // --- Quick-capture panel (drawer > Checkpoints) ------------------------------------------

  function wireQuickCapture() {
    D.on("qc-depth", "change", () => {
      $("cp-depth").value = $("qc-depth").value;
      saveSettings({ simpleDepth: $("qc-depth").value });
    });
    D.on("qc-capture-scratch", "click", () => {
      const scratch = $("simple-scratch").value.trim();
      if (scratch) $("cp-added").value = scratch.slice(0, 2000);
      activateDrawerTab("checkpoints");
      $("cp-name").focus();
      D.setStatus($("qc-status"), D.t("qcp.captured"));
    });
  }

  // --- Bridge panel: inject options, snooze, site enable --------------------------------------

  async function snooze(mode, statusKey, vars) {
    const res = await chrome.runtime.sendMessage({ type: "truncador:snooze", mode });
    D.setStatus($("snooze-status"), res && res.active ? (vars ? D.t(statusKey, vars) : D.t(statusKey)) : D.t("snooze.cleared"));
  }

  function wireBridge() {
    const saveInject = () => saveSettings({ inject: { wrapFence: $("bridge-wrapfence").checked, sendNow: $("bridge-sendnow").checked } });
    D.on("bridge-target", "change", () => { $("simple-target").value = $("bridge-target").value; saveSettings({ targetAi: $("bridge-target").value }); });
    D.on("bridge-wrapfence", "change", saveInject);
    D.on("bridge-sendnow", "change", saveInject);
    D.on("snooze-15m", "click", () => snooze("15m", "snooze.active", { time: new Date(Date.now() + 15 * 60 * 1000).toLocaleTimeString() }));
    D.on("snooze-tab", "click", () => snooze("tab", "snooze.tabActive"));
    D.on("snooze-off", "click", () => snooze("off", "snooze.cleared"));
    D.on("enable-site", "click", async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const url = new URL(tab.url); const origin = `${url.protocol}//${url.host}/*`;
        const granted = await chrome.permissions.request({ origins: [origin] });
        D.setStatus($("site-status"), granted ? D.t("site.enabled", { origin }) : D.t("site.denied"), !granted);
      } catch (err) {
        D.setStatus($("site-status"), D.t("site.denied"), true);
      }
    });
  }

  async function loadBridge() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    if (s.targetAi) $("bridge-target").value = s.targetAi;
    const inject = s.inject || {};
    $("bridge-wrapfence").checked = inject.wrapFence !== false;
    $("bridge-sendnow").checked = Boolean(inject.sendNow);
  }

  // --- Lab panel: [!CADENCE:] Working Style Card -----------------------------------------------

  function updateCadenceCount() {
    $("cadence-count").textContent = `${P().countTokens($("cadence-card").value)} / ${P().CADENCE_MAX_TOKENS}`;
  }

  function wireLab() {
    D.on("cadence-card", "input", updateCadenceCount);
    D.on("cadence-save", "click", async () => {
      const card = P().clampCadence($("cadence-card").value);
      await patchDirectives((d) => { d.cadence = { enabled: $("cadence-enable").checked, card }; });
      $("cadence-card").value = card;
      updateCadenceCount();
      D.setStatus($("cadence-status"), D.t("lab.cadenceSaved", { tokens: P().countTokens(card) }));
    });
  }

  async function loadLab() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const cad = (s.directives || {}).cadence || {};
    $("cadence-enable").checked = Boolean(cad.enabled);
    $("cadence-card").value = cad.card || "";
    updateCadenceCount();
  }

  // --- Dock: one-click pin to the persistent side panel / sidebar -------------------------------

  /** Open a persistent Truncador surface; Brave/Chromium falls back to a popup window. */
  async function dockOpen() {
    // Register the panel path first so sidePanel.open() has an enabled target (Brave/Chromium).
    try {
      if (chrome.sidePanel && typeof chrome.sidePanel.setOptions === "function") {
        await chrome.sidePanel.setOptions({ path: "popup.html", enabled: true });
      }
    } catch (err) {}
    let opened = false;
    try {
      if (chrome.sidePanel && typeof chrome.sidePanel.open === "function") {
        const [win] = await chrome.windows.getCurrent();
        await chrome.sidePanel.open({ windowId: win.id }); // user gesture still active here
        opened = true;
      } else if (globalThis.browser && browser.sidebarAction && typeof browser.sidebarAction.open === "function") {
        await browser.sidebarAction.open();
        opened = true;
      }
    } catch (err) {}
    if (!opened) {
      // sidePanel.open missing or rejected → persistent popup window before closing this one.
      try {
        await chrome.windows.create({
          url: chrome.runtime.getURL("popup.html?view=panel"),
          type: "popup", width: 420, height: 760,
        });
        opened = true;
      } catch (err) {}
    }
    if (opened) window.close(); // transient popup hands off to the persistent panel
  }

  async function hideDockIfSidePanel() {
    // The ?view=panel fallback window IS the persistent panel: hide the pin there too.
    if (new URLSearchParams(location.search).get("view") === "panel") { $("dock-btn").hidden = true; return; }
    const rts = [chrome.runtime, globalThis.browser && browser.runtime].filter(Boolean);
    for (const rt of rts) {
      if (typeof rt.getContexts !== "function") continue; // no detection API: keep the button visible
      try {
        const ctx = await rt.getContexts({ contextTypes: ["SIDE_PANEL"] });
        if (ctx && ctx.length) { $("dock-btn").hidden = true; return; }
      } catch (err) {}
    }
  }

  // --- Init -----------------------------------------------------------------------------------

  globalThis.TruncadorPopupPro = {
    // Test seam (tests/dock.test.js): the exact handlers bound to #dock-btn / panel init.
    _dockOpen: dockOpen,
    _hideDockIfSidePanel: hideDockIfSidePanel,
    init(deps) {
      D = deps;
      fillPresetSelects();
      applyMode("simple"); // provisional until settings load
      wireSimple(); wirePreviewHandlers(); wireDrawerTabs(); wirePresets();
      wireQuickCapture(); wireBridge(); wireLab();
      D.on("mode-simple", "click", () => { applyMode("simple"); saveSettings({ mode: "simple" }); });
      D.on("mode-pro", "click", () => { applyMode("pro"); saveSettings({ mode: "pro" }); });
      D.on("note-dismiss", "click", () => { $("badge-note").hidden = true; saveSettings({ noteDismissed: true }); });
      D.on("dock-btn", "click", dockOpen);
      hideDockIfSidePanel();
      (async () => {
        const s = await D.getJson(D.SETTINGS_KEY, {});
        applyMode(s.mode || "simple");
        if (s.noteDismissed) $("badge-note").hidden = true;
        await Promise.all([loadSimple(), loadPresets(), loadBridge(), loadLab()]);
      })();
    },
  };

  function wirePreviewHandlers() {
    D.on("preview-open", "click", openPreview);
    D.on("preview-close", "click", () => { $("preview-overlay").hidden = true; });
    D.on("preview-copy", "click", async () => { D.handoffStatus(await D.copyText($("preview-payload").textContent)); });
    D.on("preview-inject", "click", async () => {
      try {
        await injectPayload($("preview-payload").textContent);
        D.setStatus($("handoff-status"), D.t("draft.copied"));
      } catch (err) {
        D.setStatus($("handoff-status"), D.t("site.denied"), true);
      }
    });
  }
})();
