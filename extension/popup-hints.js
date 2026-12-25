/**
 * Truncador — universal localized hint system (extension/popup-hints.js)
 *
 * Every interactive control carries data-hint-key="<locale key>". The 💡 pill
 * cycles the display mode off → hover → always → off; the choice persists in
 * chrome.storage.local under truncador_hint_mode (default "hover").
 *   - off:    no hints.
 *   - hover:  banner shows one hint while pointer/focus is on a control.
 *   - always: banner lists hints for every currently visible control.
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

    function refresh() {
      renderPill();
      if (state.mode === "off") { state.hoverEl = null; renderBanner([]); return; }
      if (state.mode === "always") { renderBanner(visibleControls().map(hintOf)); return; }
      renderBanner(state.hoverEl ? [hintOf(state.hoverEl)] : []);
    }

    state.pill = document.getElementById("hints-pill");
    if (state.pill) state.pill.addEventListener("click", () => api.cycle());

    state.banner = document.createElement("div");
    state.banner.id = "hint-banner";
    state.banner.className = "hint-banner";
    state.banner.setAttribute("role", "note");
    state.banner.hidden = true;
    const topbar = document.querySelector(".topbar");
    if (topbar && topbar.nextSibling) topbar.after(state.banner);
    else document.body.prepend(state.banner);

    // Hover/focus delegation: one hint at a time while mode is "hover".
    for (const evt of ["mouseover", "focusin"]) {
      document.addEventListener(evt, (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest("[data-hint-key]") : null;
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

    // Keep the "always" list fresh as controls appear/disappear. Records that
    // target our own banner are skipped so toggling banner.hidden cannot loop.
    const observer = new MutationObserver((records) => {
      if (state.mode !== "always") return;
      for (const rec of records) {
        if (rec.target === state.banner || state.banner.contains(rec.target)) continue;
        refresh();
        break;
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });

    refresh();
    return api;
  }

  const api = { MODES, STORE_KEY, normalizeMode, nextMode, init };
  global.TruncadorHints = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
