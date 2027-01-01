/**
 * Truncador — background worker (background.js)
 *
 * MV3 service worker / Firefox event page. Zero dependencies.
 *  - Alt+Shift+C → capture the latest checkpoint/summary from the active tab
 *    via tabs.sendMessage, with a chrome.scripting.executeScript fallback so
 *    it works even before a content script reload.
 *  - Alt+Shift+S → inject + send a [!CHECKPOINT] prompt (same fallback).
 *  - Alt+Shift+K / 🛑 → emergency kill switch: broadcast TRUNCADOR_KILL to all
 *    tabs so content.js stops typing/click/observer loops; ▶ Resume clears the
 *    truncador_halted flag (storage + worker state) and broadcasts truncador:resume.
 *  - 📸 Snap Tab → activeTab + scripting.executeScript extraction of the active
 *    page's title/URL/selection, redacted at the boundary before the popup sees it.
 *  - Snooze (15m | This Tab | Off) via chrome.alarms; badge suppressed while
 *    snoozed. Passive context estimates still drive the color-coded badge.
 */

"use strict";

importScripts("redactor.js", "protocol.js", "fence.js", "tab-orchestrator.js");

// Pass 2: primary/shadow tab tracking, [!LEASE]-isolated cloud slots, and the
// 👑 Grand Ledger rollover trigger. Pure state machine — no chat text inside.
const tabOrchestrator = TruncadorTabOrchestrator.createTabOrchestrator({});

const BADGE_THRESHOLDS = [
  { min: 65000, text: "65k+", color: "#d93025" }, // red   — context critical
  { min: 35000, text: "35k+", color: "#e8710a" }, // orange — start compressing
  { min: 12000, text: "12k+", color: "#f9ab00" }, // yellow — watch it
];

const DEFAULT_BADGE = { text: "", color: "#5f6368" };
const SNOOZE_ALARM = "truncador-snooze";
const SNOOZE_KEY = "truncador.snooze";
const HALTED_KEY = "truncador_halted";

// Worker-side mirror of the stored halted flag (kept in sync by setHalted).
let haltedState = false;
chrome.storage.local.get(HALTED_KEY)
  .then((d) => { haltedState = Boolean(d[HALTED_KEY]); })
  .catch(() => {});

/** Format an estimated token count for the badge (e.g. 42300 → "42k"). */
function formatBadge(tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return DEFAULT_BADGE;
  for (const t of BADGE_THRESHOLDS) {
    if (tokens >= t.min) return { text: t.text, color: t.color };
  }
  return { text: `${Math.round(tokens / 1000)}k`, color: "#188038" };
}

async function setBadge(tabId, tokens) {
  const snooze = await getSnoozeState();
  if (snooze.active && (!snooze.tabId || snooze.tabId === tabId)) return;
  const badge = formatBadge(tokens);
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color });
    await chrome.action.setBadgeText({ tabId, text: badge.text });
  } catch (err) {
    /* tab may have closed mid-update */
  }
}

async function getSnoozeState() {
  try {
    const data = await chrome.storage.local.get(SNOOZE_KEY);
    const s = data[SNOOZE_KEY];
    if (!s) return { active: false };
    if (s.until && Date.now() >= s.until) return { active: false };
    return { active: true, tabId: s.tabId || null, until: s.until || null };
  } catch (err) {
    return { active: false };
  }
}

/**
 * Deliver a message to the active tab's content script. If nothing is
 * listening (e.g. before a content-script reload), inject content.js via
 * chrome.scripting and retry once.
 */
async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return { ok: false, error: "no-active-tab" };

  const attempt = async () => chrome.tabs.sendMessage(tab.id, message);
  try {
    return { ok: true, response: await attempt(), tabId: tab.id };
  } catch (err) {
    // Fallback: (re)inject the content script stack, then retry.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["redactor.js", "protocol.js", "selectors.js", "content.js"],
      });
    } catch (injectErr) {
      return { ok: false, error: "inject-failed" };
    }
    try {
      return { ok: true, response: await attempt(), tabId: tab.id };
    } catch (err2) {
      return { ok: false, error: "message-failed" };
    }
  }
}

// --- Emergency kill switch -------------------------------------------------------

/** Broadcast TRUNCADOR_KILL to every tab with a content script (Alt+Shift+K / 🛑). */
async function broadcastKill() {
  const tabs = await chrome.tabs.query({});
  let sent = 0;
  for (const tab of tabs) {
    if (tab.id == null) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "truncador:kill" });
      sent += 1;
    } catch (err) {
      /* tab without a content script — nothing to halt */
    }
  }
  return { ok: true, sent };
}

/** Persist + mirror the halted flag; single source of truth for #kill-btn state. */
async function setHalted(value) {
  haltedState = Boolean(value);
  try { await chrome.storage.local.set({ [HALTED_KEY]: haltedState }); } catch (err) {}
  return { ok: true, halted: haltedState };
}

/** ▶ Resume: tell every tab the halt is lifted (content scripts ignore unknown types). */
async function broadcastResume() {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (tab.id == null) continue;
    try { await chrome.tabs.sendMessage(tab.id, { type: "truncador:resume" }); } catch (err) {}
  }
}

/** 📸 Snap Tab: extract title/URL/selection from the active tab via activeTab + scripting. */
async function snapActiveTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) return { ok: false, error: "no-active-tab" };
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        title: document.title || "",
        url: location.href,
        selection: window.getSelection ? String(window.getSelection()) : "",
      }),
    });
    const snap = results && results[0] ? results[0].result : null;
    if (!snap) return { ok: false, error: "no-result" };
    // Pass 2B: neutralize directive look-alikes in scraped page text BEFORE redacting, so a
    // hostile page cannot smuggle [!STEP_CONFIG] / ::CONSTRAINTS / @trunc: tokens downstream.
    const inert = (s) => TruncadorFence.neutralizeUntrustedDirectives(String(s == null ? "" : s));
    const safe = TruncadorRedactor.redactDeep({
      title: inert(snap.title), url: snap.url, selection: inert(snap.selection),
    }).value;
    return { ok: true, title: safe.title, url: safe.url, selection: safe.selection };
  } catch (err) {
    return { ok: false, error: "snap-failed" };
  }
}

// --- Commands -----------------------------------------------------------------

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-popup") {
    try {
      if (chrome.action.openPopup) await chrome.action.openPopup();
    } catch (err) {
      /* openPopup requires a user gesture in some contexts */
    }
    return;
  }

  if (command === "capture-checkpoint") {
    const result = await sendToActiveTab({ type: "truncador:capture-checkpoint" });
    const text = result.ok && result.response ? result.response.text : null;
    if (!text) return;
    // v0.7.0: page DOM text is untrusted — scrub invisible/BiDi/tag chars BEFORE
    // redacting, then redact again at the boundary before clipboard/storage.
    const safe = TruncadorRedactor.redactString(TruncadorFence.stripInvisibleUnicode(text));
    try {
      await chrome.tabs.sendMessage(result.tabId, { type: "truncador:copy", text: safe });
    } catch (err) {
      await chrome.storage.local.set({ "truncador:lastGrab": { text: safe, at: Date.now() } });
    }
    return;
  }

  if (command === "send-checkpoint") {
    await sendToActiveTab({ type: "truncador:send-checkpoint" });
    return;
  }

  if (command === "kill-switch") { // Alt+Shift+K — same broadcast as the 🛑 button
    await setHalted(true);
    await broadcastKill();
  }
});

// --- Popup ↔ worker messages ------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return;

  if (msg.type === "truncador:context-estimate" && sender.tab) {
    setBadge(sender.tab.id, msg.tokens);
    return;
  }

  if (msg.type === "truncador:turn-complete" && sender.tab) {
    // Rolling checkpoints are driven by the popup settings; just refresh badge.
    setBadge(sender.tab.id, msg.estimatedTokens || 0);
    return;
  }

  if (msg.type === "truncador:snooze") {
    handleSnooze(msg.mode).then(sendResponse);
    return true; // async
  }

  if (msg.type === "truncador:snooze-state") {
    getSnoozeState().then(sendResponse);
    return true;
  }

  if (msg.type === "truncador:halt" || msg.type === "truncador:kill") { // 🛑 popup button → halt every tab
    setHalted(true).then(broadcastKill).then(sendResponse);
    return true; // async
  }

  if (msg.type === "truncador:resume") { // ▶ Resume — clear halted in storage + worker state
    setHalted(false).then(broadcastResume).then(() => ({ ok: true, halted: false })).then(sendResponse);
    return true; // async
  }

  if (msg.type === "truncador:snap-tab") { // 📸 Snap Tab extraction request
    snapActiveTab().then(sendResponse);
    return true; // async
  }

  if (msg.type === "truncador:tab-orchestrator") { // Pass 2 tab/slot/ledger control
    try {
      sendResponse({ ok: true, result: tabOrchestrator.handle(msg.action, msg.payload || {}) });
    } catch (err) {
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    }
  }
});

async function handleSnooze(mode) {
  if (mode === "off") {
    await chrome.storage.local.remove(SNOOZE_KEY);
    await chrome.alarms.clear(SNOOZE_ALARM);
    return { ok: true, active: false };
  }
  if (mode === "tab") {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await chrome.storage.local.set({ [SNOOZE_KEY]: { tabId: tab ? tab.id : null } });
    return { ok: true, active: true, tabId: tab ? tab.id : null };
  }
  // Default: 15-minute snooze via chrome.alarms.
  const until = Date.now() + 15 * 60 * 1000;
  await chrome.storage.local.set({ [SNOOZE_KEY]: { until } });
  await chrome.alarms.create(SNOOZE_ALARM, { when: until });
  return { ok: true, active: true, until };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SNOOZE_ALARM) {
    chrome.storage.local.remove(SNOOZE_KEY).catch(() => {});
  }
});

// --- Badge lifecycle ---------------------------------------------------------------

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabOrchestrator.forgetTab(tabId); // Pass 2: promote shadow / free its slots
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});
