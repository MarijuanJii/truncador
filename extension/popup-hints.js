/**
 * Truncador — universal localized hint system (extension/popup-hints.js)
 *
 * Every interactive control carries data-hint-key="<locale key>". The 💡 pill
 * cycles the display mode off → hover → always → off; the choice persists in
 * chrome.storage.local under truncador_hint_mode (default "hover").
 *   - off:    no hints.
 *   - hover:  the fixed footer banner shows one hint while pointer/focus is on
 *             a control (out of flow → zero layout shift on hover).
 *   - always: a .inline-hint block renders after each visible [data-hint-key]
 *             control's row (compact bars skipped); the banner stays empty.
 * All DOM is built with createElement + textContent (no dynamic HTML sinks).
 */

"use strict";

(function (global) {
  const MODES = ["off", "hover", "always"];
  const STORE_KEY = "truncador_hint_mode";
  const MODE_LABEL_KEY = { off: "hints.modeOff", hover: "hints.modeHover", always: "hints.modeAll" };

  /** Invalid or missing values fall back to the default mode. */
  function normalizeMode(mode) {
    return MODES.includes(mode) ? mode : "hover";
  }

  /** Cycle order: off → hover → always → off. */
  function nextMode(mode) {
    return MODES[(MODES.indexOf(normalizeMode(mode)) + 1) % MODES.length];
  }

  /**
   * Pure per-mode render plan — the single source of truth for where hint text
   * goes. "always" yields one inline slot per control (never concatenated into
   * the banner); "hover" yields a single banner line; "off" yields nothing.
   * Exported so tests can assert the routing without a DOM.
   */
  function planFor(mode, opts) {
    const o = opts || {};
    const controls = o.controls || [];
    if (normalizeMode(mode) === "always") {
      return { bannerLines: [], inlineHints: controls.map((c) => (c && c.text) || "") };
    }
    if (normalizeMode(mode) === "hover") {
      return { bannerLines: o.hoverText ? [o.hoverText] : [], inlineHints: [] };
    }
    return { bannerLines: [], inlineHints: [] };
  }

  /**
   * Bubble-safe resolution of the hinted control for an event target: a direct
   * [data-hint-key] ancestor/self, else the wrapping <label>'s labeled control
   * (when keyed), else a keyed descendant inside that label. Lets hovering
   * anywhere on a checkbox row (label text, span, padding) show its hint.
   */
  function resolveHinted(target) {
    if (!target || typeof target.closest !== "function") return null;
    const label = target.closest("label");
    return target.closest("[data-hint-key]") ||
      (label && (label.control?.hasAttribute("data-hint-key")
        ? label.control
        : label.querySelector("[data-hint-key]")));
  }

  async function init({ store, t }) {
    const state = { mode: "hover", pill: null, banner: null, hoverEl: null };

    try {
      const got = await store.get(STORE_KEY);
      state.mode = normalizeMode(got[STORE_KEY]);
    } catch (err) {
      state.mode = "hover";
    }

    const hasDom = typeof document !== "undefined" && !!document.body;

    const api = {
      getMode: () => state.mode,
      setMode: async (mode) => {
        state.mode = normalizeMode(mode);
        try { await store.set({ [STORE_KEY]: state.mode }); } catch (err) {}
        if (hasDom) refresh();
      },
      cycle: () => api.setMode(nextMode(state.mode)),
    };

    // Headless (tests / non-popup contexts): storage + cycle only, no DOM.
    if (!hasDom) return api;

    function renderPill() {
      if (state.pill) state.pill.textContent = t("hints.pillLabel", { mode: t(MODE_LABEL_KEY[state.mode]) });
    }

    function hintOf(el) {
      const key = el.getAttribute("data-hint-key");
      return key ? t(key) : "";
    }

    function visibleControls() {
      return [...document.querySelectorAll("[data-hint-key]")].filter((el) => el.offsetParent !== null);
    }

    /** Rebuild the banner from textContent only; hides it when there is nothing to show. */
    function renderBanner(lines) {
      if (!state.banner) return;
      state.banner.textContent = ""; // safe clear, no dynamic HTML sinks
      const uniq = [...new Set(lines.filter(Boolean))];
      for (const line of uniq) state.banner.appendChild(document.createTextNode(line));
      state.banner.hidden = state.mode === "off" || uniq.length === 0;
    }

    /** Remove every .inline-hint node (mode switches away from "always"). */
    function clearInlineHints() {
      for (const node of document.querySelectorAll(".inline-hint")) node.remove();
    }

    /** "always" mode: one <div class="inline-hint"> per control — inserted after
     *  the control's parent row when it sits in a flex row (so the hint wraps to
     *  its own full-width line), otherwise directly after the control. Controls
     *  inside compact horizontal bars are skipped so those rows never stretch. */
    function renderInlineHints(controls, texts) {
      clearInlineHints();
      if (state.mode !== "always") return;
      controls.forEach((control, i) => {
        const text = texts[i];
        if (!text || !control.after) return;
        if (control.closest &&
            control.closest(".topbar-actions, .mode-switch, .pro-tabs, .override-actions")) return;
        const hint = document.createElement("div");
        hint.className = "inline-hint";
        hint.textContent = text; // safe: textContent only, no dynamic HTML sinks
        const parent = control.parentElement;
        const inFlexRow = parent && /flex/.test(getComputedStyle(parent).display || "");
        if (inFlexRow) parent.after(hint);
        else control.after(hint);
      });
    }

    /** Keep body.hints-hover / body.hints-all in sync so CSS can reserve footer
     *  room (hover) and wrap flex rows for full-width inline hints (always). */
    function syncBodyModeClasses() {
      document.body.classList.toggle("hints-hover", state.mode === "hover");
      document.body.classList.toggle("hints-all", state.mode === "always");
    }

    function refresh() {
      renderPill();
      syncBodyModeClasses();
      const controls = state.mode === "always" ? visibleControls() : [];
      const plan = planFor(state.mode, {
        controls: controls.map((c) => ({ text: hintOf(c) })),
        hoverText: state.hoverEl ? hintOf(state.hoverEl) : "",
      });
      renderBanner(plan.bannerLines);
      renderInlineHints(controls, plan.inlineHints);
    }

    state.pill = document.getElementById("hints-pill");
    if (state.pill) state.pill.addEventListener("click", () => api.cycle());

    state.banner = document.createElement("div");
    state.banner.id = "hint-banner";
    state.banner.className = "hint-banner";
    state.banner.setAttribute("role", "note");
    state.banner.hidden = true;
    // Docked at the end of <body>; CSS pins it as a fixed footer bar so showing
    // or hiding a hint never shifts page layout.
    document.body.appendChild(state.banner);

    // Hover/focus delegation on the BUBBLING mouseover + focusin events (plain
    // mouseenter never reaches document): one hint at a time while mode is
    // "hover". Labels and their child spans resolve to the keyed control.
    for (const evt of ["mouseover", "focusin"]) {
      document.addEventListener(evt, (ev) => {
        const el = resolveHinted(ev.target);
        if (el && state.mode === "hover") { state.hoverEl = el; renderBanner([hintOf(el)]); }
      });
    }
    for (const evt of ["mouseout", "focusout"]) {
      document.addEventListener(evt, () => {
        if (state.mode !== "hover" || !state.hoverEl) return;
        state.hoverEl = null;
        renderBanner([]);
      });
    }

    // Keep the "always" inline hints fresh as controls appear/disappear. Records
    // targeting our own banner or .inline-hint nodes are skipped so re-rendering
    // cannot loop.
    const isOwnNode = (n) =>
      n === state.banner ||
      !!(state.banner && state.banner.contains(n)) ||
      !!(n.classList && n.classList.contains("inline-hint"));
    const observer = new MutationObserver((records) => {
      if (state.mode !== "always") return;
      for (const rec of records) {
        if (isOwnNode(rec.target)) continue;
        refresh();
        break;
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });

    refresh();
    return api;
  }

  const api = { MODES, STORE_KEY, normalizeMode, nextMode, planFor, resolveHinted, init };
  global.TruncadorHints = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
