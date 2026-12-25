/**
 * Truncador — lightweight i18n (i18n.js)
 *
 * Zero-dependency, dual-environment module. `t(key, vars)` resolves dotted
 * keys with English fallback; `applyI18n(root)` walks `[data-i18n]`
 * (textContent) and `[data-i18n-title]` (title) nodes. Canonical wire tags
 * ([!FOCUS:] etc.) are never localized — only human-facing UI labels.
 */

(function (global) {
  "use strict";

  const FALLBACK_LANG = "en";

  // The ten languages this build ships locale bundles for (locales/<lang>.json).
  const SUPPORTED_LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];

  function interpolate(text, vars) {
    if (!vars) return text;
    let out = String(text);
    for (const [name, value] of Object.entries(vars)) {
      out = out.split(`{{${name}}}`).join(String(value));
    }
    return out;
  }

  /**
   * Create an i18n instance. `fallback` is the English map used whenever a
   * key is missing from `messages`.
   */
  function createI18n(messages, fallback, lang) {
    const store = messages && typeof messages === "object" ? messages : {};
    const base = fallback && typeof fallback === "object" ? fallback : {};

    function t(key, vars) {
      let text = store[key];
      if (text == null) text = base[key];
      if (text == null) return key; // last resort: show the key itself
      return interpolate(text, vars);
    }

    /** Localize every [data-i18n] / [data-i18n-title] node under `root`. */
    function applyI18n(root) {
      const scope = root || (typeof document !== "undefined" ? document : null);
      if (!scope || !scope.querySelectorAll) return;
      for (const node of scope.querySelectorAll("[data-i18n]")) {
        node.textContent = t(node.getAttribute("data-i18n"));
      }
      for (const node of scope.querySelectorAll("[data-i18n-title]")) {
        node.setAttribute("title", t(node.getAttribute("data-i18n-title")));
      }
      for (const node of scope.querySelectorAll("[data-i18n-placeholder]")) {
        node.setAttribute("placeholder", t(node.getAttribute("data-i18n-placeholder")));
      }
    }

    return { lang: lang || FALLBACK_LANG, messages: store, t, applyI18n };
  }

  /** Normalize any browser language tag to one of SUPPORTED_LANGS. */
  function normalizeLang(tag) {
    const raw = String(tag || "").replace(/_/g, "-").trim();
    if (!raw) return FALLBACK_LANG;
    const exact = SUPPORTED_LANGS.find((l) => l.toLowerCase() === raw.toLowerCase());
    if (exact) return exact;
    const parts = raw.toLowerCase().split("-");
    const base = parts[0];
    const region = parts[1] || "";
    if (base === "zh") return ["tw", "hk", "mo", "hant"].includes(region) ? "zh-TW" : "zh-CN";
    if (base === "pt") return "pt-BR"; // the only Portuguese bundle we ship
    const baseHit = SUPPORTED_LANGS.find((l) => l.split("-")[0] === base);
    return baseHit || FALLBACK_LANG;
  }

  /** Read the user's saved language choice from chrome.storage.local, if any. */
  async function savedLang() {
    try {
      const store = typeof chrome !== "undefined" && chrome.storage ? chrome.storage.local : null;
      if (!store) return null;
      const got = await store.get("truncador.lang");
      const raw = got ? got["truncador.lang"] : null;
      return raw ? normalizeLang(raw) : null;
    } catch (err) {
      return null; // storage unavailable (tests, non-extension contexts)
    }
  }

  /**
   * Load a locale bundle. In the extension popup this fetches
   * locales/<lang>.json; in Node/tests pass `load` explicitly.
   */
  async function loadLocale(lang, load) {
    const loader =
      load ||
      (async (l) => {
        const res = await fetch(`locales/${l}.json`);
        if (!res.ok) throw new Error(`locale ${l} not found`);
        return res.json();
      });
    try {
      return await loader(lang);
    } catch (err) {
      if (lang === FALLBACK_LANG) throw err;
      return loader(FALLBACK_LANG);
    }
  }

  /** Build a fully-wired i18n instance: saved choice first, then browser language. */
  async function init(load) {
    const saved = await savedLang();
    const lang = saved || normalizeLang(
      typeof navigator !== "undefined" ? navigator.language : FALLBACK_LANG,
    );
    const fallback = await loadLocale(FALLBACK_LANG, load);
    const messages = lang === FALLBACK_LANG ? fallback : await loadLocale(lang, load);
    return createI18n(messages, fallback, lang);
  }

  const api = { FALLBACK_LANG, SUPPORTED_LANGS, createI18n, normalizeLang, savedLang, loadLocale, init };

  global.TruncadorI18n = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
