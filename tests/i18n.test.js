/**
 * Truncador — i18n pack tests (tests/i18n.test.js)
 *
 * Run with: node --test tests/i18n.test.js
 * Covers the 10-language localization pack: every bundle parses with the
 * exact 375-key English key set, {{var}} placeholders and [!DIRECTIVE]
 * tokens are preserved per key, Alt+Shift+K survives translation, no value
 * is empty; normalizeLang maps browser tags onto SUPPORTED_LANGS; the popup
 * switcher lists all ten native labels and is wired into popup.html before
 * popup.js; init() prefers the saved chrome.storage choice over navigator;
 * and the draft-flush shim keeps autosaved edits safe across a language
 * reload. Node has no DOM, so DOM behavior is asserted against the exported
 * pure functions with mocked globals.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync, existsSync } = require("node:fs");
const { join } = require("node:path");

const req = createRequire(__filename);
req("../extension/i18n.js");       // IIFE registers globalThis.TruncadorI18n (no DOM at load)
req("../extension/popup-i18n.js"); // IIFE registers TruncadorPopupI18n (boot skipped: no window in Node)
const I18n = globalThis.TruncadorI18n;
const PopupI18n = globalThis.TruncadorPopupI18n;

const EXT = join(__dirname, "..", "extension");
const LOCALES = join(EXT, "locales");

const LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];
const NATIVE_LABELS = [
  "English", "简体中文", "繁體中文", "Español", "Русский",
  "日本語", "한국어", "Deutsch", "Français", "Português (Brasil)",
];

const load = (l) => JSON.parse(readFileSync(join(LOCALES, `${l}.json`), "utf8"));
const en = load("en");
const enKeys = Object.keys(en);
const varsOf = (s) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(",");
const directivesOf = (s) => (String(s).match(/\[![A-Z_]+:?\]/g) || []).join(",");

/** Fake chrome.storage.local backed by a plain in-memory object. */
function fakeStore(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (obj) => { for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v); },
  };
}

test("SUPPORTED_LANGS lists exactly the ten shipped languages", () => {
  assert.deepEqual(I18n.SUPPORTED_LANGS, LANGS);
  for (const l of LANGS) assert.ok(existsSync(join(LOCALES, `${l}.json`)), `locales/${l}.json missing`);
});

test("every bundle has the exact 398-key English key set", () => {
  assert.equal(enKeys.length, 398); // 376 through v0.4.4 + 14 voice/ledger UI keys + 5 hint keys (v0.4.5 Pass 1) − lab.gridNote stub + deck/cockpit & ledger-note keys (v0.6.0-dev)
  for (const l of LANGS) {
    const keys = Object.keys(load(l));
    assert.equal(keys.length, 398, `${l} has ${keys.length} keys`);
    assert.deepEqual([...keys].sort(), [...enKeys].sort(), `${l} key set differs from en`);
  }
});

test("no locale value is empty", () => {
  for (const l of LANGS) {
    const bundle = load(l);
    for (const k of enKeys) assert.ok(String(bundle[k]).trim(), `${l}: "${k}" is empty`);
  }
});

test("{{var}} placeholders match English per key in every locale", () => {
  for (const l of LANGS.slice(1)) {
    const bundle = load(l);
    for (const k of enKeys) {
      assert.equal(varsOf(bundle[k]), varsOf(en[k]), `${l}: "${k}" vars differ`);
    }
  }
});

test("[!DIRECTIVE] tokens are preserved byte-identically in every locale", () => {
  const withDirectives = enKeys.filter((k) => directivesOf(en[k]));
  assert.ok(withDirectives.length > 0, "sanity: English bundle should contain directive tokens");
  for (const l of LANGS.slice(1)) {
    const bundle = load(l);
    for (const k of withDirectives) {
      assert.equal(directivesOf(bundle[k]), directivesOf(en[k]), `${l}: "${k}" directives differ`);
    }
  }
});

test("Alt+Shift+K survives translation wherever English uses it", () => {
  const altKeys = enKeys.filter((k) => String(en[k]).includes("Alt+Shift+K"));
  assert.ok(altKeys.length > 0, "sanity: English bundle should mention Alt+Shift+K");
  for (const l of LANGS.slice(1)) {
    const bundle = load(l);
    for (const k of altKeys) assert.ok(String(bundle[k]).includes("Alt+Shift+K"), `${l}: "${k}" lost it`);
  }
});

test("normalizeLang maps browser tags onto supported languages", () => {
  const cases = [
    ["en", "en"], ["EN", "en"], ["en-US", "en"], ["en-GB", "en"],
    ["zh-CN", "zh-CN"], ["zh-cn", "zh-CN"], ["zh_CN", "zh-CN"], ["zh", "zh-CN"],
    ["zh-TW", "zh-TW"], ["zh-tw", "zh-TW"], ["zh_TW", "zh-TW"], ["zh-HK", "zh-TW"],
    ["zh-MO", "zh-TW"], ["zh-Hant", "zh-TW"], ["zh-Hant-TW", "zh-TW"],
    ["es", "es"], ["es-419", "es"], ["es-MX", "es"],
    ["ru", "ru"], ["ru-RU", "ru"], ["ja", "ja"], ["ja-JP", "ja"],
    ["ko", "ko"], ["ko-KR", "ko"], ["de", "de"], ["de-AT", "de"],
    ["fr", "fr"], ["fr-CA", "fr"],
    ["pt-BR", "pt-BR"], ["pt", "pt-BR"], ["pt-PT", "pt-BR"], ["pt_BR", "pt-BR"],
    ["it", "en"], ["xx", "en"], ["", "en"], [undefined, "en"], [null, "en"],
  ];
  for (const [input, want] of cases) assert.equal(I18n.normalizeLang(input), want, `normalizeLang(${input})`);
  for (const l of LANGS) {
    assert.equal(I18n.normalizeLang(l), l);
    assert.equal(I18n.normalizeLang(l.toUpperCase()), l);
  }
});

test("popup switcher lists all ten codes with native self-names", () => {
  assert.deepEqual(PopupI18n.LANGS.map((x) => x.code), LANGS);
  assert.deepEqual(PopupI18n.LANGS.map((x) => x.label), NATIVE_LABELS);
});

test("popup.html loads popup-i18n.js before popup.js", () => {
  const html = readFileSync(join(EXT, "popup.html"), "utf8");
  const i18nTag = html.indexOf('src="popup-i18n.js"');
  const popupTag = html.indexOf('src="popup.js"');
  assert.ok(i18nTag !== -1, "popup.html must load popup-i18n.js");
  assert.ok(popupTag !== -1 && i18nTag < popupTag, "popup-i18n.js must run before popup.js");
});

test("savedLang() reads and normalizes the stored choice", async () => {
  globalThis.chrome = { storage: { local: { get: async () => ({ "truncador.lang": "de-DE" }) } } };
  assert.equal(await I18n.savedLang(), "de");
  globalThis.chrome = { storage: { local: { get: async () => ({}) } } };
  assert.equal(await I18n.savedLang(), null);
  delete globalThis.chrome;
  assert.equal(await I18n.savedLang(), null); // no chrome at all (Node/tests)
});

test("init() prefers the saved language over navigator.language", async () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { language: "fr-CA" }, configurable: true });
  globalThis.chrome = { storage: { local: { get: async () => ({ "truncador.lang": "ja" }) } } };
  try {
    const loader = async (l) => load(l);
    const i18n = await I18n.init(loader);
    assert.equal(i18n.lang, "ja");
    assert.equal(i18n.t("tab.profile"), load("ja")["tab.profile"]);
  } finally {
    delete globalThis.chrome;
    Object.defineProperty(globalThis, "navigator", nav);
  }
});

test("init() falls back to navigator.language when nothing is saved", async () => {
  const nav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { language: "fr-CA" }, configurable: true });
  delete globalThis.chrome;
  try {
    const i18n = await I18n.init(async (l) => load(l));
    assert.equal(i18n.lang, "fr");
  } finally {
    Object.defineProperty(globalThis, "navigator", nav);
  }
});

test("flushDraft() mirrors popup.js autosave: bumped revision, redacted text", async () => {
  globalThis.document = { getElementById: (id) => (id === "draft-vault" ? { value: "new edits" } : null) };
  globalThis.TruncadorRedactor = { redact: (v) => ({ redactedText: `redacted:${v}` }) };
  try {
    const store = fakeStore({ "truncador.draftVault": { text: "old", revision: 3, savedAt: 1 } });
    await PopupI18n.flushDraft(store);
    assert.equal(store.data["truncador.draftVault"].text, "redacted:new edits");
    assert.equal(store.data["truncador.draftVault"].revision, 4);
    // Unchanged textarea must not bump the revision again.
    globalThis.document = { getElementById: () => ({ value: "x" }) };
    globalThis.TruncadorRedactor = { redact: (v) => ({ redactedText: `redacted:${v}` }) };
    const same = fakeStore({ "truncador.draftVault": { text: "redacted:x", revision: 7, savedAt: 1 } });
    await PopupI18n.flushDraft(same);
    assert.equal(same.data["truncador.draftVault"].revision, 7);
  } finally {
    delete globalThis.document;
    delete globalThis.TruncadorRedactor;
  }
});

test("switchTo() persists the language and reloads even if the draft flush fails", async () => {
  let reloaded = false;
  globalThis.chrome = { storage: { local: fakeStore() } };
  globalThis.window = { location: { reload: () => { reloaded = true; } } };
  // No document/TruncadorRedactor mocks: flushDraft throws inside switchTo,
  // which must swallow it and still complete the switch.
  try {
    await PopupI18n.switchTo("ko");
    assert.equal(globalThis.chrome.storage.local.data["truncador.lang"], "ko");
    assert.ok(reloaded, "popup must reload after a language switch");
  } finally {
    delete globalThis.chrome;
    delete globalThis.window;
  }
});
