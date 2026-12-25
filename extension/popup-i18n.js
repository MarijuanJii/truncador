/**
 * Truncador — popup language switcher (popup-i18n.js)
 *
 * Builds the 10-language <select> at runtime inside <footer class="foot">
 * using createElement only (no HTML sinks, no popup.html change for the
 * control itself). On change it: flushes any pending draft edit to the same
 * storage key popup.js autosaves under (so the 1s debounce never eats
 * keystrokes), persists the choice to chrome.storage.local, then reloads the
 * popup so every module re-inits in the new language. i18n.init() gives the
 * saved choice precedence over navigator.language.
 */

(function (global) {
  "use strict";

  const LANG_KEY = "truncador.lang";
  const DRAFT_KEY = "truncador.draftVault";

  // Native self-names, in SUPPORTED_LANGS order — the selector lists all ten.
  const LANGS = [
    { code: "en", label: "English" },
    { code: "zh-CN", label: "简体中文" },
    { code: "zh-TW", label: "繁體中文" },
    { code: "es", label: "Español" },
    { code: "ru", label: "Русский" },
    { code: "ja", label: "日本語" },
    { code: "ko", label: "한국어" },
    { code: "de", label: "Deutsch" },
    { code: "fr", label: "Français" },
    { code: "pt-BR", label: "Português (Brasil)" },
  ];

  /**
   * Mirror popup.js saveDraft(): redact the textarea and store it under
   * DRAFT_KEY with a bumped revision. Best-effort — a storage hiccup here
   * must never block the language switch itself.
   */
  async function flushDraft(store) {
    const box = global.document.getElementById("draft-vault");
    if (!box || !global.TruncadorRedactor) return;
    const r = global.TruncadorRedactor.redact(box.value);
    const got = await store.get(DRAFT_KEY);
    const stored = (got && got[DRAFT_KEY]) || { revision: 0 };
    if (stored.text === r.redactedText) return; // nothing new since last save
    const revision = (stored.revision || 0) + 1;
    await store.set({ [DRAFT_KEY]: { text: r.redactedText, revision, savedAt: Date.now() } });
  }

  /** Persist the chosen language, flush the draft, then reload for a clean re-init. */
  async function switchTo(code) {
    const store = global.chrome.storage.local;
    await store.set({ [LANG_KEY]: code });
    try { await flushDraft(store); } catch (err) { /* switching wins over flushing */ }
    global.window.location.reload();
  }

  /** Build the globe + <select> wrapper and prepend it into footer.foot. */
  function buildSelector(foot, current) {
    const wrap = global.document.createElement("span");
    wrap.style.cssText = "display:flex;align-items:center;gap:6px;margin-bottom:6px";
    const globe = global.document.createElement("span");
    globe.textContent = "🌐";
    globe.setAttribute("aria-hidden", "true");
    const select = global.document.createElement("select");
    select.style.cssText = "font-size:11px;padding:2px 6px;border-radius:4px;" +
      "background:var(--panel);color:var(--text);border:1px solid var(--border)";
    for (const { code, label } of LANGS) {
      const opt = global.document.createElement("option");
      opt.value = code;
      opt.textContent = label;
      select.append(opt);
    }
    select.value = current;
    select.addEventListener("change", () => { switchTo(select.value).catch(() => {}); });
    wrap.append(globe, select);
    foot.prepend(wrap);
    return select;
  }

  /** Wire the selector into the footer once the popup DOM exists. */
  async function boot() {
    const foot = global.document.querySelector("footer.foot");
    if (!foot) return null;
    let lang = "en";
    try {
      const saved = await global.TruncadorI18n.savedLang();
      lang = saved || global.TruncadorI18n.normalizeLang(global.navigator.language);
    } catch (err) { /* keep the English default */ }
    return buildSelector(foot, lang);
  }

  const api = { LANGS, LANG_KEY, DRAFT_KEY, flushDraft, switchTo, buildSelector, boot };

  global.TruncadorPopupI18n = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // Auto-wire in the popup; stay inert under Node/tests (no document there).
  if (typeof document !== "undefined" && typeof window !== "undefined") {
    boot().catch(() => {}); // the switcher must never block popup boot
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
