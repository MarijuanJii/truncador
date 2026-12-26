/**
 * Truncador — hint system tests (tests/hints.test.js)
 *
 * Run with: node --test tests/hints.test.js
 * Covers the 3-mode cycle (off → hover → always), storage persistence under
 * truncador_hint_mode, localized resolution of every referenced hint key in
 * both locales, the per-control .inline-hint routing for "always" mode, the
 * zero-layout-shift fixed footer banner, and the two-way #kill-btn toggle
 * (Halt <-> Resume) wiring across popup.html/popup.js/background.js.
 * Node has no DOM, so init() exercises its headless path; DOM behavior is
 * asserted against the pure planFor() router and the source files directly.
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

// --- Render plan: where hint text goes per mode -----------------------------------------------

test("planFor routes 'always' hints to per-control inline slots, never the banner", () => {
  const controls = [{ text: "hint a" }, { text: "" }, { text: "hint c" }];
  const plan = Hints.planFor("always", { controls, hoverText: "hovered" });
  assert.deepEqual(plan.bannerLines, [], "always mode must not concatenate hints into #hint-banner");
  // One slot per control, order preserved, empty hints kept as "" so the zip stays aligned.
  assert.deepEqual(plan.inlineHints, ["hint a", "", "hint c"]);
});

test("planFor keeps 'hover' to a single banner line with no inline hints", () => {
  const plan = Hints.planFor("hover", { controls: [{ text: "x" }], hoverText: "tip" });
  assert.deepEqual(plan.bannerLines, ["tip"]);
  assert.deepEqual(plan.inlineHints, []);
  const empty = Hints.planFor("hover", { controls: [], hoverText: "" });
  assert.deepEqual(empty.bannerLines, []);
});

test("planFor renders nothing in 'off' mode (invalid modes normalize to hover)", () => {
  const off = Hints.planFor("off", { controls: [{ text: "x" }], hoverText: "tip" });
  assert.deepEqual(off.bannerLines, []);
  assert.deepEqual(off.inlineHints, []);
  const bogus = Hints.planFor("bogus", { controls: [], hoverText: "tip" });
  assert.deepEqual(bogus.bannerLines, ["tip"]); // invalid → hover default
});

test("popup-hints.js renders .inline-hint blocks via textContent and clears them on mode switch", () => {
  const src = readFileSync(join(EXT, "popup-hints.js"), "utf8");
  assert.match(src, /className\s*=\s*"inline-hint"/);
  assert.match(src, /\.textContent\s*=\s*text/); // no dynamic HTML sinks
  assert.match(src, /querySelectorAll\("\.inline-hint"\)/); // clearInlineHints() removes them
  assert.doesNotMatch(src, /renderBanner\(visibleControls\(\)\.map\(hintOf\)\)/); // old always-mode dump gone
});

test("always mode skips compact bars (topbar/mode-switch/tabs/override) so they never stretch", () => {
  const src = readFileSync(join(EXT, "popup-hints.js"), "utf8");
  assert.match(src, /closest\(\s*"\.topbar-actions,\s*\.mode-switch,\s*\.pro-tabs,\s*\.override-actions"\s*\)/);
  // The skip must guard the insertion path: it precedes hint creation in renderInlineHints().
  const skip = src.indexOf('".topbar-actions, .mode-switch, .pro-tabs, .override-actions"');
  const create = src.indexOf('document.createElement("div")');
  assert.ok(skip > -1 && create > -1 && skip < create, "compact-bar skip must precede hint creation");
  // Flex-row controls get the hint after their parent row; stacked ones after the control.
  assert.match(src, /getComputedStyle\(parent\)\.display/);
  assert.match(src, /parent\.after\(hint\)/);
  assert.match(src, /control\.after\(hint\)/);
});

test("hover mode toggles body.hints-hover and always mode toggles body.hints-all", () => {
  const src = readFileSync(join(EXT, "popup-hints.js"), "utf8");
  assert.match(src, /classList\.toggle\("hints-hover",\s*state\.mode === "hover"\)/);
  assert.match(src, /classList\.toggle\("hints-all",\s*state\.mode === "always"\)/);
});

test("hint banner is an opaque high-contrast fixed footer; hover reserves room beneath it", () => {
  const css = readFileSync(join(EXT, "popup-pro.css"), "utf8");
  const banner = /\.hint-banner\s*\{[^}]*\}/s.exec(css);
  assert.ok(banner, "popup-pro.css has no .hint-banner rule");
  assert.match(banner[0], /position:\s*fixed/);
  assert.match(banner[0], /pointer-events:\s*none/);
  // Opaque solid surface — never transparent or alpha-blended.
  assert.match(banner[0], /background:\s*var\(--bg,\s*#13161f\)/);
  assert.doesNotMatch(banner[0], /background:\s*(transparent|rgba|hsla)/);
  assert.match(banner[0], /color:\s*var\(--fg,\s*#eef2ff\)/);
  assert.match(banner[0], /border:\s*1px solid var\(--border,\s*#2e3648\)/);
  assert.match(banner[0], /box-shadow:\s*0 -4px 14px rgba\(0, 0, 0, 0\.6\)/);
  assert.match(banner[0], /opacity:\s*1/);
  assert.match(banner[0], /z-index:\s*60/);
  assert.match(banner[0], /left:\s*8px/);
  assert.match(banner[0], /right:\s*8px/);
  assert.match(banner[0], /bottom:\s*8px/);
  assert.match(banner[0], /border-radius:\s*8px/);
  assert.match(banner[0], /padding:\s*6px 10px/);
  assert.match(banner[0], /font-size:\s*11\.5px/);
  assert.match(banner[0], /line-height:\s*1\.35/);
  // Hover mode reserves space so bottom controls are never hidden behind the footer.
  assert.match(css, /body\.hints-hover\s*\{\s*padding-bottom:\s*52px;\s*\}/);
});

test("inline hints are full-width blocks and 'all' mode wraps flex rows to keep width locked", () => {
  const css = readFileSync(join(EXT, "popup-pro.css"), "utf8");
  const hint = /\.inline-hint\s*\{[^}]*\}/s.exec(css);
  assert.ok(hint, "popup-pro.css has no .inline-hint rule");
  assert.match(hint[0], /display:\s*block/);
  assert.match(hint[0], /flex-basis:\s*100%/);
  assert.match(hint[0], /width:\s*100%/);
  assert.match(hint[0], /max-width:\s*100%/);
  assert.match(hint[0], /box-sizing:\s*border-box/);
  assert.match(hint[0], /margin:\s*3px 0 6px/);
  assert.match(hint[0], /font-size:\s*11px/);
  assert.match(hint[0], /line-height:\s*1\.35/);
  assert.match(hint[0], /color:\s*var\(--muted,\s*#9aa4b8\)/);
  assert.match(hint[0], /white-space:\s*normal/);
  assert.match(hint[0], /overflow-wrap:\s*anywhere/);
  assert.match(css, /body\.hints-all\s+\.row,\s*body\.hints-all\s+\.field\s*\{\s*flex-wrap:\s*wrap;\s*\}/);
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

// --- Two-way #kill-btn toggle (Halt <-> Resume) ------------------------------------------------

test("popup.js kill button toggles halt/resume off truncador_halted", () => {
  const src = readFileSync(join(EXT, "popup.js"), "utf8");
  assert.match(src, /HALTED_KEY\s*=\s*"truncador_halted"/);
  // Halt path: broadcast truncador:halt, persist the flag, show badge + ▶ Resume.
  assert.match(src, /type:\s*"truncador:halt"/);
  assert.match(src, /store\.set\(\{\s*\[HALTED_KEY\]:\s*true\s*\}\)/);
  // Resume path: broadcast truncador:resume and clear the stored flag.
  assert.match(src, /type:\s*"truncador:resume"/);
  assert.match(src, /store\.remove\(HALTED_KEY\)/);
  // Label + badge follow the flag in both directions.
  assert.match(src, /kill\.resume/);
  assert.match(src, /kill\.compact/);
  assert.match(src, /badge\.hidden\s*=\s*!halted/);
  assert.match(src, /classList\.toggle\("halted",\s*halted\)/);
  // Popup load syncs the UI from stored truncador_halted.
  assert.match(src, /syncHaltedUI/);
});

test("background.js handles truncador:halt and truncador:resume symmetrically", () => {
  const src = readFileSync(join(EXT, "background.js"), "utf8");
  assert.match(src, /HALTED_KEY\s*=\s*"truncador_halted"/);
  assert.match(src, /msg\.type === "truncador:halt"/);
  assert.match(src, /msg\.type === "truncador:resume"/);
  assert.match(src, /setHalted\(true\)/);   // halt persists the flag
  assert.match(src, /setHalted\(false\)/);  // resume clears storage + worker state
  assert.match(src, /type:\s*"truncador:resume"/); // resume broadcast to tabs
});

test("kill.resume and kill.resumed resolve in BOTH locales", () => {
  for (const name of ["en", "zh-CN"]) {
    const bundle = loadLocale(name);
    for (const key of ["kill.resume", "kill.resumed", "kill.compact"]) {
      assert.equal(typeof bundle[key], "string", `${name}: ${key} missing`);
      assert.ok(bundle[key].trim().length > 0, `${name}: ${key} empty`);
    }
  }
});

// --- Bubble-safe label/checkbox hover resolution --------------------------------------------

test("hover on a <label> or its child <span> resolves the keyed checkbox and shows the banner", async () => {
  // Minimal DOM stub: parent chains + closest(), mirroring what popup-hints needs.
  class N {
    constructor(tag, attrs = {}) { Object.assign(this, { tag, attrs, parent: null, children: [], hidden: false }); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    setAttribute(k, v) { this.attrs[k] = v; }
    set textContent(v) { this.children.length = 0; } // safe clear, like the real DOM
    appendChild(c) { c.parent = this; this.children.push(c); return c; }
    querySelector(sel) { return this.children.find((c) => sel === "[data-hint-key]" && c.hasAttribute("data-hint-key")) || null; }
    closest(sel) {
      for (let n = this; n; n = n.parent)
        if ((sel === "label" && n.tag === "label") || (sel === "[data-hint-key]" && n.hasAttribute("data-hint-key"))) return n;
      return null;
    }
  }
  const handlers = {};
  const body = new N("body");
  body.classList = { toggle() {} };
  global.document = {
    body, createElement: (tag) => new N(tag), createTextNode: (text) => ({ text }),
    getElementById: () => null, querySelectorAll: () => [],
    addEventListener: (evt, fn) => { (handlers[evt] ||= []).push(fn); },
  };
  global.MutationObserver = class { observe() {} };
  try {
    await Hints.init({ store: fakeStore(), t: (k) => k }); // default mode: hover
    const input = new N("input", { "data-hint-key": "hint.bridgeWrapfence" });
    const span = new N("span");
    const label = new N("label");
    label.appendChild(input); label.appendChild(span);
    label.control = input; // browsers expose the labeled control this way
    for (const target of [span, input]) { // child <span>, then the control itself
      for (const fn of handlers.mouseover) fn({ target });
      const banner = body.children.at(-1);
      assert.equal(banner.hidden, false, "banner must show while hovering a keyed checkbox row");
      assert.equal(banner.children.map((c) => c.text).join(""), "hint.bridgeWrapfence");
    }
    assert.equal(Hints.resolveHinted(span), input, "pure resolver maps label children to the keyed control");
    const html = readFileSync(join(EXT, "popup.html"), "utf8");
    for (const id of ["bridge-wrapfence", "bridge-sendnow", "stateless"])
      assert.match(html, new RegExp(`id="${id}"[^>]*data-hint-key="hint\\.`), `#${id} row must stay keyed`);
  } finally { delete global.document; delete global.MutationObserver; }
});
