/**
 * Truncador — AI Override HUD tests (tests/override-hud.test.js)
 *
 * Run with: node --test tests/override-hud.test.js
 * Covers baseline capture, baseline→AI diff chips, locked-axis protection,
 * auto-revert on completion, crash-reopen orphan recovery, Revert & Stop Now
 * (baseline restore + TRUNCADOR_KILL), and Keep as New Baseline promotion.
 * render() is a no-op without a DOM, so the fake store drives all assertions.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
req("../extension/popup-override-hud.js"); // IIFE registers globalThis.TruncadorOverrideHud (no DOM at load)
const Hud = globalThis.TruncadorOverrideHud;

const SETTINGS_KEY = "truncador.settings";

/** Fake chrome.storage.local backed by a plain in-memory object. */
function fakeStore(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: async (k) => ({ [k]: data[k] }),
    set: async (obj) => { for (const [k, v] of Object.entries(obj)) data[k] = structuredClone(v); },
  };
}

function baseSettings() {
  return { directives: { stateless: false, autoDecide: true, constraints: null } };
}

// --- Pure core -------------------------------------------------------------------------

test("captureBaseline snapshots the saved directive defaults", () => {
  const b = Hud.captureBaseline({ directives: { stateless: true, autoDecide: false, constraints: "stay terse", stepConfig: { persona: "QA" } } });
  assert.equal(b.stateless, true);
  assert.equal(b.autoDecide, false);
  assert.equal(b.constraints, "stay terse");
  assert.deepEqual(b.stepConfig, { persona: "QA" });
  assert.ok(typeof b.capturedAt === "string" && b.capturedAt.length > 0);
});

test("applyAiOverrides produces baseline→AI diff chips only for changed axes", () => {
  const base = Hud.captureBaseline(baseSettings());
  const st = Hud.applyAiOverrides(base, { stateless: true });
  assert.ok(st && st.active === true);
  assert.equal(st.chips.length, 1);
  assert.deepEqual(
    { axis: st.chips[0].axis, from: st.chips[0].from, to: st.chips[0].to },
    { axis: "stateless", from: false, to: true }
  );
  // Overrides identical to the baseline → no banner state at all.
  assert.equal(Hud.applyAiOverrides(base, { stateless: false }), null);
});

test("locked stepConfig sub-axes always win over AI overrides", () => {
  const base = { stepConfig: { persona: { locked: true, value: "Architect" }, mod: { value: "concise" } } };
  const ai = Hud.computeAiValues(base, { stepConfig: { persona: { value: "Hacker" }, mod: { value: "verbose" } } });
  assert.deepEqual(ai.stepConfig.persona, { locked: true, value: "Architect" }); // 🔒 lock holds
  assert.equal(ai.stepConfig.mod.value, "verbose"); // unlocked sub-axis follows the AI
});

test("autoRevertOnComplete only reverts an active override", () => {
  const r = Hud.autoRevertOnComplete({ active: true });
  assert.deepEqual({ active: r.active, reverted: r.reverted }, { active: false, reverted: true });
  assert.equal(Hud.autoRevertOnComplete(null), null);
  assert.equal(Hud.autoRevertOnComplete({ active: false }), null);
});

test("recoverOrphanedOverride flags unfinished overrides from a crashed session", () => {
  const r = Hud.recoverOrphanedOverride({ active: true, completed: false });
  assert.ok(r && r.orphanRecovered === true && r.active === false && r.reverted === true);
  assert.equal(Hud.recoverOrphanedOverride({ active: true, completed: true }), null); // finished cleanly
  assert.equal(Hud.recoverOrphanedOverride(null), null);
});

// --- Storage-backed lifecycle -------------------------------------------------------------

test("activate() falls back to the settings-captured baseline; complete() reverts it", async () => {
  const store = fakeStore({ [SETTINGS_KEY]: baseSettings() });
  await Hud.init({ store, t: (k) => k, settingsKey: SETTINGS_KEY, sendKill: async () => {} });
  const st = await Hud.activate({ stateless: true }); // no explicit baseline → captured from settings
  assert.ok(st && st.active === true);
  assert.equal(st.chips[0].to, true);
  const reverted = await Hud.complete(); // task finished → auto-revert to baseline
  assert.equal(reverted.reverted, true);
  assert.equal(store.data[SETTINGS_KEY].directives.stateless, false); // baseline written back
  assert.equal(store.data[Hud.STORAGE_KEY].reverted, true);
});

test("Revert & Stop Now restores the baseline and fires TRUNCADOR_KILL", async () => {
  let kills = 0;
  const store = fakeStore({ [SETTINGS_KEY]: baseSettings() });
  await Hud.init({ store, t: (k) => k, settingsKey: SETTINGS_KEY, sendKill: async () => { kills += 1; } });
  await Hud.activate({ autoDecide: false });
  await Hud.revertNow();
  assert.equal(kills, 1); // TRUNCADOR_KILL fired exactly once
  assert.equal(store.data[SETTINGS_KEY].directives.autoDecide, true); // baseline restored
  assert.equal(store.data[Hud.STORAGE_KEY].active, false);
});

test("Keep as New Baseline promotes the AI values into saved settings", async () => {
  const store = fakeStore({ [SETTINGS_KEY]: baseSettings() });
  await Hud.init({ store, t: (k) => k, settingsKey: SETTINGS_KEY, sendKill: async () => {} });
  await Hud.activate({ stateless: true });
  await Hud.keepAsNewBaseline();
  assert.equal(store.data[SETTINGS_KEY].directives.stateless, true); // promoted to baseline
  assert.equal(store.data[Hud.STORAGE_KEY].promoted, true);
  assert.equal(store.data[Hud.STORAGE_KEY].active, false); // banner dismissed
});

test("crash-reopen: init() recovers an orphaned override and restores the baseline", async () => {
  const settings = baseSettings();
  const orphan = {
    active: true, completed: false,
    chips: [{ axis: "stateless", from: false, to: true }],
    aiValues: { stateless: true },
    baseline: Hud.captureBaseline(settings),
  };
  const store = fakeStore({ [SETTINGS_KEY]: settings, [Hud.STORAGE_KEY]: orphan });
  await Hud.init({ store, t: (k) => k, settingsKey: SETTINGS_KEY, sendKill: async () => {} });
  const st = store.data[Hud.STORAGE_KEY];
  assert.equal(st.active, false);
  assert.equal(st.orphanRecovered, true); // brief "Reverted to baseline defaults" notice state
  assert.equal(store.data[SETTINGS_KEY].directives.stateless, false); // baseline intact after recovery
});

test("onSettingsSaved keeps the idle baseline fresh but never clobbers an active override", async () => {
  const store = fakeStore({ [SETTINGS_KEY]: baseSettings() });
  await Hud.init({ store, t: (k) => k, settingsKey: SETTINGS_KEY, sendKill: async () => {} });
  await Hud.onSettingsSaved({ directives: { stateless: true } }); // idle → snapshot refreshed
  assert.equal(store.data[Hud.STORAGE_KEY].baseline.stateless, true);
  await Hud.activate({ stateless: false }); // real diff vs the fresh baseline → banner active
  assert.equal(store.data[Hud.STORAGE_KEY].active, true);
  const before = store.data[Hud.STORAGE_KEY];
  await Hud.onSettingsSaved({ directives: { stateless: false } }); // active → ignored
  assert.equal(store.data[Hud.STORAGE_KEY], before);
});
