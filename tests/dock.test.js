/**
 * Truncador — 📌 Dock button tests (tests/dock.test.js)
 *
 * Run with: node --test tests/dock.test.js
 * Verifies the #dock-btn click handlers exposed by popup-pro.js: sidePanel.open
 * when available, and the chrome.windows.create("popup.html?view=panel") fallback
 * when sidePanel.open rejects or is unavailable (Brave/Chromium). Also covers
 * hideDockIfSidePanel() hiding the pin inside the ?view=panel fallback window.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
req("../extension/popup-pro.js"); // IIFE registers globalThis.TruncadorPopupPro (no DOM at load)
const Pro = globalThis.TruncadorPopupPro;

/** Stub the browser globals dockOpen()/hideDockIfSidePanel() touch; record every call. */
function stubEnv({ sidePanelOpen } = {}) {
  const calls = { setOptions: [], open: [], create: [], close: 0 };
  const btn = { hidden: false };
  globalThis.document = { getElementById: (id) => (id === "dock-btn" ? btn : null) };
  globalThis.window = { close: () => { calls.close += 1; } };
  globalThis.location = { search: "" };
  globalThis.chrome = {
    windows: {
      getCurrent: async () => [{ id: 7 }],
      create: async (opts) => { calls.create.push(opts); return { id: 9 }; },
    },
    runtime: {
      getURL: (p) => `chrome-extension://truncador/${p}`,
      getContexts: async () => [],
    },
    sidePanel: {
      setOptions: async (o) => { calls.setOptions.push(o); },
      open: async (o) => {
        calls.open.push(o);
        if (sidePanelOpen === "reject") throw new Error("sidePanel.open() may only be called in response to a user action");
      },
    },
  };
  return { calls, btn };
}

test("#dock-btn handler opens the side panel when chrome.sidePanel.open is available", async () => {
  const { calls } = stubEnv();
  await Pro._dockOpen();
  assert.deepEqual(calls.setOptions, [{ path: "popup.html", enabled: true }]);
  assert.deepEqual(calls.open, [{ windowId: 7 }]);
  assert.equal(calls.create.length, 0); // no fallback needed
  assert.equal(calls.close, 1); // transient popup closes only after the handoff opened
});

test("#dock-btn handler falls back to a persistent popup window when sidePanel.open rejects", async () => {
  const { calls } = stubEnv({ sidePanelOpen: "reject" });
  await Pro._dockOpen();
  assert.equal(calls.open.length, 1); // tried the side panel first
  assert.equal(calls.create.length, 1);
  const opts = calls.create[0];
  assert.equal(opts.url, "chrome-extension://truncador/popup.html?view=panel");
  assert.equal(opts.type, "popup");
  assert.equal(opts.width, 420);
  assert.equal(opts.height, 760);
  assert.equal(calls.close, 1); // fallback window opened before the popup closed
});

test("#dock-btn handler falls back when chrome.sidePanel is unavailable (Brave quirk)", async () => {
  const { calls } = stubEnv();
  delete globalThis.chrome.sidePanel;
  await Pro._dockOpen();
  assert.equal(calls.open.length, 0);
  assert.equal(calls.create.length, 1);
  assert.ok(calls.create[0].url.endsWith("popup.html?view=panel"));
  assert.equal(calls.close, 1);
});

test("hideDockIfSidePanel() hides #dock-btn inside the ?view=panel fallback window", async () => {
  const { btn } = stubEnv();
  globalThis.location = { search: "?view=panel" };
  await Pro._hideDockIfSidePanel();
  assert.equal(btn.hidden, true);
});

test("hideDockIfSidePanel() keeps #dock-btn visible in a normal popup with no side panel", async () => {
  const { btn } = stubEnv();
  await Pro._hideDockIfSidePanel();
  assert.equal(btn.hidden, false);
});
