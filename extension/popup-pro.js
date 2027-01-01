/**
 * Truncador — Simple/Pro mode UI + Pro drawer (popup-pro.js)
 *
 * Zero-dependency popup extension. Owns: mode switch, dismissible badge note,
 * 📌 Dock pin, 4-tab Pro drawer shell (Checkpoints/Bridge panels wired by
 * popup-checkpoints.js, Deck panel by popup-deck.js), STEP_CONFIG axes + locks, Critic stances, Roadmap,
 * VRAM-tier hardware presets + pipeline macros, [!AUTO_DECIDE] + ⚡ chip, Preview drawer. popup.js injects
 * helpers via init(deps); DOM via createElement/textContent — never innerHTML.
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
    const pro = mode === "pro", deck = mode === "deck"; // v0.6.1: Deck is a top-level mode, not a Pro sub-tab
    document.body.classList.toggle("mode-pro", pro);
    document.body.classList.toggle("mode-simple", mode === "simple");
    document.body.classList.toggle("mode-deck", deck);
    $("mode-simple").classList.toggle("active", mode === "simple");
    $("mode-pro").classList.toggle("active", pro);
    $("mode-deck").classList.toggle("active", deck);
    // Mutually exclusive views: exactly one of simple-view / pro-drawer / deck-view is shown.
    $("simple-view").hidden = mode !== "simple";
    $("pro-drawer").hidden = !pro;
    $("deck-view").hidden = !deck;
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

  // --- v0.7.0 pipeline macros: one-click locked axis combos (JS-built; popup.html is at ceiling) -----

  const PIPELINE_MACROS = {
    macroSafeRefactor: { label: "Safe Modular Refactor", persona: "Architect", mod: "Standard", depth: "Deep", microPass: { maxLines: 400, maxFiles: 4 } }, // v0.7.1: auto-attaches [!MICRO_PASS]
    macroBugHunt: { label: "Bug Hunt + Regression Test", persona: "Devils_Advocate", mod: "Adversarial", depth: "Exhaustive" },
    macroGameDev60: { label: "Game-Dev 60-FPS Check", persona: "Reviewer", mod: "Pragmatic_Ship", depth: "Standard" },
    macroBreakit: { label: "BREAKIT Sandbox Audit", persona: "Devils_Advocate", mod: "Adversarial", depth: "Exhaustive", breakit: { mode: "sandboxed" } }, // v0.7.2 🧨: auto-attaches [!BREAKIT]
  };

  function wireMacros() {
    const title = document.createElement("h3");
    title.dataset.i18n = "presets.macrosTitle"; title.textContent = "Pipeline Macros"; // English fallback; applyI18n localizes post-boot
    const row = document.createElement("div"); row.className = "row";
    for (const [key, combo] of Object.entries(PIPELINE_MACROS)) {
      const btn = document.createElement("button");
      btn.className = "chip"; btn.dataset.i18n = `presets.${key}`;
      btn.textContent = combo.label;
      btn.addEventListener("click", async () => {
        const axes = {};
        for (const axis of ["persona", "mod", "depth"]) axes[axis] = { value: combo[axis], locked: true };
        const v = P().validateStepAxes(axes);
        if (!v.valid) { D.setStatus($("preset-status"), D.t("presets.invalid", { values: v.errors.join(", ") }), true); return; }
        await patchDirectives((d) => { d.stepConfig = v.axes; d.microPass = combo.microPass || null; d.breakit = combo.breakit || null; });
        for (const [id, axis] of AXIS_SELECTS) { $(id).value = combo[axis]; $(LOCK_IDS[axis]).checked = true; }
        D.setStatus($("preset-status"), D.t("presets.applied"));
      });
      row.appendChild(btn);
    }
    $("preset-apply").parentElement.after(title, row); // macros sit between Apply and Co-Design Critic
  }

  // --- Hardware Auto-Configure presets (v0.7.0: universal VRAM tiers — brand-free) ------------------

  const HW_PRESETS = { off: null, "6gb-8gb": { maxTokens: 2048, maxLoc: 350 }, "12gb": { maxTokens: 4096, maxLoc: 350 },
    "16gb-24gb-plus": { maxTokens: 8192, maxLoc: 350 }, gamedev: { maxTokens: 4096, maxLoc: 350, gamedev: true }, // Game Dev → [!CONSTRAINTS] gamedev=strict
    rtx4070ti: { maxTokens: 4096, maxLoc: 350 }, pascal6gb: { maxTokens: 2048, maxLoc: 350 } }; // legacy aliases: old saved settings still resolve via popup.js hwBudget()
  const HW_LEGACY = { rtx4070ti: "12gb", pascal6gb: "6gb-8gb" }; // v0.6.x keys normalize to universal tiers on load
  const HW_CUSTOM_KEY = "custom";
  const applyHwVisibility = (preset) => { const row = $("hw-custom-row"); if (row) row.hidden = preset !== HW_CUSTOM_KEY; };

  async function saveHardware() {
    const preset = $("hw-preset").value;
    let budget = HW_PRESETS[preset] || null;
    if (preset === HW_CUSTOM_KEY) { const n = parseInt($("hw-custom-tokens").value, 10); budget = Number.isFinite(n) && n > 0 ? { maxTokens: n, maxLoc: 350 } : null; }
    await patchDirectives((d) => { d.hardware = { preset, customTokens: budget ? budget.maxTokens : null }; });
    applyHwVisibility(preset);
    D.setStatus($("hw-status"), D.t("hardware.applied", { tokens: budget ? budget.maxTokens : 0 }));
  }

  function wireHardware() {
    D.on("hw-preset", "change", saveHardware);
    D.on("hw-custom-tokens", "change", () => { if ($("hw-preset").value === HW_CUSTOM_KEY) saveHardware(); });
  }

  async function loadHardware() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const d = s.directives || {};
    const hw = d.hardware || {};
    const preset = HW_PRESETS[hw.preset] || hw.preset === HW_CUSTOM_KEY ? HW_LEGACY[hw.preset] || hw.preset : "off";
    $("hw-preset").value = preset;
    if (hw.customTokens) $("hw-custom-tokens").value = String(hw.customTokens);
    applyHwVisibility(preset);
    $("auto-decide-toggle").checked = Boolean(d.autoDecide);
  }

  // --- [!AUTO_DECIDE] toggle + ⚡ Pick Recommended chip ---------------------------------

  function wireAutoDecide() {
    D.on("auto-decide-toggle", "change", async () => {
      await patchDirectives((d) => { d.autoDecide = $("auto-decide-toggle").checked; });
      D.setStatus($("hw-status"), D.t("autodecide.saved"));
    });
    D.on("pick-recommended", "click", async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        await chrome.tabs.sendMessage(tab.id, { type: "truncador:auto-decide-chip", text: P().AUTO_DECIDE_CHIP_TEXT });
        D.setStatus($("hw-status"), D.t("autodecide.chipSent"));
      } catch (err) {
        D.setStatus($("hw-status"), D.t("site.denied"), true);
      }
    });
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
    if (new URLSearchParams(location.search).get("view") === "panel") {
      if (document.documentElement) document.documentElement.classList.add("panel-view"); // fluid ≤460px width (popup.css)
      $("dock-btn").hidden = true; return;
    }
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
    HW_PRESETS, // hardware token budgets (popup.js chunker + [!CONSTRAINTS] resolution)
    _PIPELINE_MACROS: PIPELINE_MACROS, // test seam (tests/micro-pass.test.js): macro axis combos + v0.7.1 microPass attach
    // Test seam (tests/dock.test.js): the exact handlers bound to #dock-btn / panel init.
    _dockOpen: dockOpen,
    _hideDockIfSidePanel: hideDockIfSidePanel,
    _activateDrawerTab: activateDrawerTab, // used by popup-checkpoints.js quick-capture handoff
    init(deps) {
      D = deps;
      fillPresetSelects();
      applyMode("simple"); // provisional until settings load
      wireSimple(); wirePreviewHandlers();
      wireDrawerTabs(); wirePresets();
      wireMacros();
      wireHardware(); wireAutoDecide();
      if (globalThis.TruncadorCheckpoints) globalThis.TruncadorCheckpoints.init(deps); // checkpoints + bridge panels
      if (globalThis.TruncadorDeck) globalThis.TruncadorDeck.init(deps); // Deck tab: Working Style Card + /deck cockpit
      if (globalThis.TruncadorBay) globalThis.TruncadorBay.init(deps); // v0.6.2 🔔 Notification Bay + topbar pills
      if (globalThis.TruncadorGrandLedger) globalThis.TruncadorGrandLedger.init(deps); // 👑 Grand Ledger merge/copy
      if (globalThis.TruncadorPopupVoice) globalThis.TruncadorPopupVoice.init(deps); // 🔊/⏹/🎤 voice co-director buttons
      D.on("mode-simple", "click", () => { applyMode("simple"); saveSettings({ mode: "simple" }); });
      D.on("mode-pro", "click", () => { applyMode("pro"); saveSettings({ mode: "pro" }); });
      D.on("mode-deck", "click", () => { applyMode("deck"); saveSettings({ mode: "deck" }); });
      D.on("note-dismiss", "click", () => { $("badge-note").hidden = true; saveSettings({ noteDismissed: true }); });
      D.on("dock-btn", "click", dockOpen);
      hideDockIfSidePanel();
      (async () => {
        const s = await D.getJson(D.SETTINGS_KEY, {});
        applyMode(s.mode || "simple");
        if (s.noteDismissed) $("badge-note").hidden = true;
        await Promise.all([loadSimple(), loadPresets(), loadHardware()]); // loadHardware also restores the AUTO_DECIDE toggle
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
