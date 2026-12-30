/**
 * Truncador — /deck cockpit i18n (runner/deck/i18n.js)
 *
 * ES module loaded by app.js before first paint. Owns:
 *   - language detection (localStorage "truncador.deckLang" → navigator.languages → en),
 *   - bundle loading from the same-origin route /deck/locales/<lang>.json,
 *   - DOM hydration via data-i18n* attributes using textContent / setAttribute only
 *     (zero innerHTML, zero eval — deck CSP stays script-src 'self'),
 *   - populating and wiring the topbar <select id="lang"> language switcher.
 *
 * Attribute contract:
 *   data-i18n             → textContent
 *   data-i18n-title       → title attribute
 *   data-i18n-aria        → aria-label attribute
 *   data-i18n-placeholder → placeholder attribute
 *
 * The extension locale bundles are the single source of truth; keys resolve
 * through t() so dynamic app.js strings can reuse them too.
 */

export const LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];

/** Native labels are proper nouns — same list the popup switcher and tests use. */
const NATIVE_LABELS = [
  "English", "简体中文", "繁體中文", "Español", "Русский",
  "日本語", "한국어", "Deutsch", "Français", "Português (Brasil)",
];

const STORE_KEY = "truncador.deckLang";

let lang = "en";
let bundle = {};

/** Translate a key; falls back to the key itself so gaps are visible, never blank. */
export function t(key) {
  return Object.prototype.hasOwnProperty.call(bundle, key) ? String(bundle[key]) : key;
}

/** Saved choice wins; otherwise match navigator tags exactly, then by base tag. */
function detectLang() {
  let saved = null;
  try {
    saved = localStorage.getItem(STORE_KEY);
  } catch { /* private mode / blocked storage — fall through to navigator */ }
  if (LANGS.includes(saved)) return saved;
  const tags = Array.isArray(navigator.languages) ? navigator.languages : [navigator.language];
  for (const tag of tags) {
    const norm = String(tag || "").toLowerCase();
    const exact = LANGS.find((l) => l.toLowerCase() === norm);
    if (exact) return exact;
    const base = norm.split("-")[0];
    const partial = LANGS.find((l) => l.split("-")[0].toLowerCase() === base);
    if (partial) return partial;
  }
  return "en";
}

async function loadBundle(code) {
  const res = await fetch(`/deck/locales/${code}.json`);
  if (!res.ok) throw new Error(`locale ${code}: HTTP ${res.status}`);
  bundle = await res.json();
}

/** Re-apply the active bundle to every data-i18n* node (textContent only). */
function apply() {
  document.documentElement.lang = lang;
  for (const node of document.querySelectorAll("[data-i18n]")) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll("[data-i18n-title]")) node.setAttribute("title", t(node.dataset.i18nTitle));
  for (const node of document.querySelectorAll("[data-i18n-aria]")) node.setAttribute("aria-label", t(node.dataset.i18nAria));
  for (const node of document.querySelectorAll("[data-i18n-placeholder]")) node.setAttribute("placeholder", t(node.dataset.i18nPlaceholder));
}

function populateSelector(select) {
  LANGS.forEach((code, i) => {
    const opt = document.createElement("option");
    opt.value = code;
    opt.textContent = NATIVE_LABELS[i];
    select.appendChild(opt);
  });
  select.value = lang;
}

/** Detect language, load the bundle, hydrate the DOM, wire the switcher. */
export async function initI18n() {
  lang = detectLang();
  await loadBundle(lang);
  const select = document.getElementById("lang");
  if (select) {
    populateSelector(select);
    select.addEventListener("change", async () => {
      lang = LANGS.includes(select.value) ? select.value : "en";
      try {
        localStorage.setItem(STORE_KEY, lang);
      } catch { /* storage blocked — session-only choice */ }
      await loadBundle(lang);
      apply();
    });
  }
  apply();
}
