/**
 * Truncador — hint system tests (tests/hints.test.js)
 *
 * Run with: node --test tests/hints.test.js
 * Covers the 3-mode cycle (off → hover → always), storage persistence under
 * truncador_hint_mode, localized resolution of every referenced hint key in
 * both locales, and the top-right #kill-btn wiring in popup.html/popup.js.
 * Node has no DOM, so init() exercises its headless path; structure is
 * asserted against the source files directly.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const req = createRequire(__filename);
req("../extension/popup-hints.js"); // IIFE registers globalThis.TruncadorHints (no DOM at load)
req("../extension/i18n.js");        // IIFE registers globalThis.TruncadorI18n
const Hints = globalThis.TruncadorHints;
const I18n = globalThis.TruncadorI18n;

const ROOT = join(__dirname, "..");
const EXT = join(ROOT, "extension");

/** Fake chrome.storage.local backed by a plain in-memory object. */
function fakeStore(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (obj) => { for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v); },
  };
}

function loadLocale(name) {
  return JSON.parse(readFileSync(join(EXT, "locales", `${name}.json`), "utf8"));
}

/** Every hint key referenced from popup.html or extension JS sources. */
function referencedHintKeys() {
  const keys = new Set();
  const html = readFileSync(join(EXT, "popup.html"), "utf8");
  for (const m of html.matchAll(/data-hint-key="([^"]+)"/g)) keys.add(m[1]);
  for (const file of ["popup.js", "popup-checkpoints.js", "popup-override-hud.js"]) {
    const src = readFileSync(join(EXT, file), "utf8");
    for (const m of src.matchAll(/"hint\.[A-Za-z0-9]+"/g)) keys.add(m[0].slice(1, -1));
  }
  return [...keys].sort();
}

// --- Pure core ---------------------------------------------------------------------------

test("normalizeMode defaults invalid/missing values to hover", () => {
  assert.equal(Hints.normalizeMode("off"), "off");
  assert.equal(Hints.normalizeMode("hover"), "hover");
  assert.equal(Hints.normalizeMode("always"), "always");
  assert.equal(Hints.normalizeMode(undefined), "hover");
  assert.equal(Hints.normalizeMode("bogus"), "hover");
});

test("nextMode cycles off → hover → always → off", () => {
  assert.deepEqual(Hints.MODES, ["off", "hover", "always"]);
  assert.equal(Hints.nextMode("off"), "hover");
  assert.equal(Hints.nextMode("hover"), "always");
  assert.equal(Hints.nextMode("always"), "off");
  assert.equal(Hints.nextMode(undefined), "always"); // invalid normalizes to hover, then advances
});

// --- Storage persistence (headless init) ---------------------------------------------------

test("init defaults to hover and persists the mode under truncador_hint_mode", async () => {
  const store = fakeStore();
  const api = await Hints.init({ store, t: (k) => k });
  assert.equal(api.getMode(), "hover");
  assert.equal(store.data[Hints.STORE_KEY], undefined); // untouched until first write

  await api.setMode("always");
  assert.equal(api.getMode(), "always");
  assert.equal(store.data[Hints.STORE_KEY], "always");

  await api.cycle(); // always → off
  assert.equal(api.getMode(), "off");
  assert.equal(store.data[Hints.STORE_KEY], "off");
});

test("init restores a previously stored mode", async () => {
  const store = fakeStore({ [Hints.STORE_KEY]: "always" });
  const api = await Hints.init({ store, t: (k) => k });
  assert.equal(api.getMode(), "always");

  // Corrupt values fall back to the default without crashing.
  const bad = fakeStore({ [Hints.STORE_KEY]: "nope" });
  assert.equal((await Hints.init({ store: bad, t: (k) => k })).getMode(), "hover");
});

test("cycle walks the full off → hover → always → off loop", async () => {
  const api = await Hints.init({ store: fakeStore({ [Hints.STORE_KEY]: "off" }), t: (k) => k });
  assert.equal(api.getMode(), "off");
  await api.cycle();
  assert.equal(api.getMode(), "hover");
  await api.cycle();
  assert.equal(api.getMode(), "always");
  await api.cycle();
  assert.equal(api.getMode(), "off");
});

// --- Localized resolution ------------------------------------------------------------------

test("every referenced hint key resolves in BOTH locales with non-empty text", () => {
  const en = loadLocale("en");
  const zh = loadLocale("zh-CN");
  const keys = referencedHintKeys();
  assert.ok(keys.length >= 70, `expected the full control map, got ${keys.length} keys`);
  for (const k of keys) {
    assert.equal(typeof en[k], "string", `${k} missing from en.json`);
    assert.ok(en[k].trim().length > 0, `${k} empty in en.json`);
    assert.equal(typeof zh[k], "string", `${k} missing from zh-CN.json`);
    assert.ok(zh[k].trim().length > 0, `${k} empty in zh-CN.json`);
  }
});

test("pill label interpolates the mode name in both locales", () => {
  for (const name of ["en", "zh-CN"]) {
    const bundle = loadLocale(name);
    const i18n = I18n.createI18n(bundle, bundle, name);
    for (const mode of Hints.MODES) {
      const modeName = i18n.t(`hints.mode${mode[0].toUpperCase()}${mode.slice(1)}`);
      const label = i18n.t("hints.pillLabel", { mode: modeName });
      assert.ok(!label.includes("{{"), `${name}: unresolved placeholder in "${label}"`);
      assert.ok(label.includes(modeName), `${name}: mode name missing from "${label}"`);
    }
  }
});

// --- Top-right kill button wiring -----------------------------------------------------------

test("popup.html keeps #kill-btn inside the top bar and drops the old kill row", () => {
  const html = readFileSync(join(EXT, "popup.html"), "utf8");
  assert.match(html, /id="kill-btn"/);
  assert.doesNotMatch(html, /id="kill"/); // old standalone kill button removed

  // #kill-btn must sit inside the .topbar element (no scrolling required).
  const topbar = html.slice(html.indexOf('class="topbar"'));
  const end = topbar.indexOf("</header>");
  assert.ok(end > 0, "popup.html has no closing header for the top bar");
  assert.match(topbar.slice(0, end), /id="kill-btn"/);

  // Hints pill + relocated halted badge live in the same top bar.
  assert.match(html, /id="hints-pill"/);
  assert.match(topbar.slice(0, end), /id="halted-badge"/);
  assert.match(html, /<script src="popup-hints\.js"><\/script>/);
});

test("popup.js wires the click handler to killTruncador via #kill-btn", () => {
  const src = readFileSync(join(EXT, "popup.js"), "utf8");
  assert.match(src, /on\("kill-btn",\s*"click",\s*killTruncador\)/);
  assert.match(src, /dataset\.hintKey\s*=\s*"hint\.copyLastGrab"/);
  assert.match(src, /TruncadorHints/); // hints init guarded inside the i18n chain
});
