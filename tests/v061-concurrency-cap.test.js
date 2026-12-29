/**
 * Truncador — v0.6.1 tests (tests/v061-concurrency-cap.test.js)
 * Covers: the hardware-aware computeMaxParallelSubagents calculator tiers
 * (scripts/tune.mjs), appendTailConstraints' optional max_parallel tail token,
 * protocol-primer CATALOG entries for max_parallel=N + subagent_checklist,
 * Deck's promotion to a top-level mode in popup.html / popup-pro.js, and the
 * Prompt Draft Vault "Clear Draft" handler exercised against an isolated
 * in-memory chrome.storage.local mock (fixtures never touch live storage).
 */

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const req = createRequire(__filename);
const ROOT = join(__dirname, "..");
const EXT = join(ROOT, "extension");
const src = (rel) => readFileSync(join(ROOT, rel), "utf8");

// --- 1. computeMaxParallelSubagents: VRAM tiers + sidecar/mesh scaling ------------------------

test("max_parallel calculator tiers", async () => {
  const { computeMaxParallelSubagents: cap } = await import("../scripts/tune.mjs");
  assert.equal(cap(), 1);                                  // no HW info → safest tier
  assert.equal(cap({ vramMb: 4096 }), 1);                  // ≤8 GiB → single slot
  assert.equal(cap({ vramMb: 8192, activeNodes: 1 }), 1);
  assert.equal(cap({ vramMb: 12_288, activeNodes: 1 }), 2); // ≤14 GiB local → 2 slots
  assert.equal(cap({ vramMb: 14_336, activeNodes: 1 }), 2); // tier boundary stays 2
  assert.equal(cap({ vramMb: 12_288, activeNodes: 2 }), 3); // sidecar VRAM joins → 3
  assert.equal(cap({ vramMb: 16_384, activeNodes: 1 }), 3); // >14 GiB → clamp(n+1, 3, 6)
  assert.equal(cap({ vramMb: 0, activeNodes: 3 }), 4);      // mesh of 3 → n + 1
  assert.equal(cap({ vramMb: 0, activeNodes: 9 }), 6);      // hard clamp at 6
});

// --- 2. appendTailConstraints appends max_parallel only when finite and > 0 --------------------

test("appendTailConstraints carries the fan-out cap", () => {
  const Guard = req("../extension/output-guard.js"); // module.exports seam (inert under Node)
  const out = Guard.appendTailConstraints("PROMPT", "SUMMARY", 4);
  assert.match(out, /^PROMPT\n\n\[!CONSTRAINTS\]\nSUMMARY\nmax_parallel=4\n$/);
  assert.ok(!Guard.appendTailConstraints("P", "S").includes("max_parallel"));
  assert.ok(!Guard.appendTailConstraints("P", "S", 0).includes("max_parallel"));
  assert.ok(!Guard.appendTailConstraints("P", "S", -2).includes("max_parallel"));
});

// --- 3. Protocol primer documents the v0.6.1 fan-out contract ----------------------------------

test("primer CATALOG ships max_parallel=N and subagent_checklist", () => {
  req("../extension/protocol-primer.js"); // IIFE registers globalThis.TruncadorPrimer (no DOM at load)
  const primer = globalThis.TruncadorPrimer;
  const tokens = primer.CATALOG.map((e) => e.token);
  assert.ok(tokens.includes("max_parallel=N"), "max_parallel token documented");
  assert.ok(tokens.includes("subagent_checklist"), "subagent_checklist token documented");
  const built = primer.build();
  assert.match(built, /RETRY_REQUIRED/); // timed-out child → retry, never parent completion
});

// --- 4. Deck is a top-level mode, not a Pro sub-tab ---------------------------------------------

test("Deck promoted to the mode switcher with its own view", () => {
  const html = src("extension/popup.html");
  assert.match(html, /<button id="mode-deck"/);
  assert.match(html, /<section id="deck-view" hidden>/);
  assert.ok(!html.includes("ptab-deck"), "old Pro deck sub-tab must be gone");
  const pro = src("extension/popup-pro.js");
  assert.match(pro, /D\.on\("mode-deck", "click", \(\) => \{ applyMode\("deck"\); saveSettings\(\{ mode: "deck" \}\); \}\)/);
  assert.match(pro, /deck = mode === "deck"/); // applyMode is three-way now
  assert.match(pro, /\$\("deck-view"\)\.hidden = !deck/);
});

// --- 5. Clear Draft runs against an isolated in-memory storage mock ------------------------------

/** Fake DOM + chrome.storage.local backed by a plain object; no HTML sinks exist to call. */
function bootPopup(seed) {
  const data = structuredClone(seed);
  const els = new Map();
  const mkEl = (id) => ({
    id, value: "", textContent: "", hidden: false, handlers: {}, style: {}, dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener(evt, fn) { this.handlers[evt] = fn; },
    setAttribute() {}, getAttribute: () => null, appendChild() {}, append() {}, remove() {}, select() {},
  });
  globalThis.document = {
    getElementById: (id) => { if (!els.has(id)) els.set(id, mkEl(id)); return els.get(id); },
    createElement: () => mkEl("tmp"), createTextNode: (s) => ({ s }),
    body: mkEl("body"), execCommand: () => true, addEventListener() {},
  };
  globalThis.chrome = {
    storage: { local: {
      get: async (k) => (k in data ? { [k]: data[k] } : {}),
      set: async (o) => Object.assign(data, o),
      remove: async (k) => { delete data[k]; },
    } },
    runtime: { sendMessage: async () => ({}) },
    tabs: { query: async () => [{ id: 1 }], sendMessage: async () => ({}) },
    i18n: { getUILanguage: () => "en" },
  };
  const I18n = req("../extension/i18n.js");
  const loadDisk = async (l) => JSON.parse(readFileSync(join(EXT, "locales", `${l}.json`), "utf8"));
  const origInit = I18n.init;
  I18n.init = () => origInit.call(I18n, loadDisk); // popup.js calls init() with no loader arg
  req("../extension/popup.js"); // self-executing IIFE wires every handler synchronously
  return { data, els };
}

test("Clear Draft wipes the textarea AND the saved draft (isolated storage)", async () => {
  const DRAFT = "truncador.draftVault";
  const { data, els } = bootPopup({ [DRAFT]: { text: "draft body", revision: 3, savedAt: 1 } });
  await new Promise((r) => setTimeout(r, 40)); // let boot promises (loadDraft + i18n) settle
  const ta = els.get("draft-vault");
  assert.equal(ta.value, "draft body"); // loadDraft restored it from the mock store
  assert.ok(els.get("clear-draft"), "popup.html ships #clear-draft");
  await els.get("clear-draft").handlers.click();
  assert.equal(ta.value, "");
  assert.equal(data[DRAFT], undefined); // removed → autosave cannot resurrect it
  assert.equal(els.get("draft-revision").textContent, "rev 0");
  assert.equal(els.get("draft-status").textContent, "Draft cleared.");
  for (const el of els.values()) clearTimeout(el._timer); // kill setStatus auto-clear timers
});