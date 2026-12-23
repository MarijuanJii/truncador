/**
 * Truncador — background worker (background.js)
 *
 * MV3 service worker / Firefox event page. Zero dependencies.
 * Responsibilities:
 *  - Alt+T  → open the popup (Chromium) or toggle the sidebar (Firefox).
 *  - Alt+Shift+C → grab the last <pre><code> block from the active tab and
 *    copy it to the clipboard via the content script.
 *  - Receive passive context-size estimates from content.js and render a
 *    color-coded badge on the toolbar action (12k / 35k / 65k thresholds).
 */

"use strict";

importScripts("redactor.js");

const BADGE_THRESHOLDS = [
  { min: 65000, text: "65k+", color: "#d93025" }, // red   — context critical
  { min: 35000, text: "35k+", color: "#e8710a" }, // orange — start compressing
  { min: 12000, text: "12k+", color: "#f9ab00" }, // yellow — watch it
];

const DEFAULT_BADGE = { text: "", color: "#5f6368" };

/** Format an estimated token count for the badge (e.g. 42300 → "42k"). */
function formatBadge(tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return DEFAULT_BADGE;
  for (const t of BADGE_THRESHOLDS) {
    if (tokens >= t.min) return { text: t.text, color: t.color };
  }
  const k = Math.round(tokens / 1000);
  return { text: `${k}k`, color: "#188038" }; // green — comfortable
}

async function setBadge(tabId, tokens) {
  const badge = formatBadge(tokens);
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color: badge.color });
    await chrome.action.setBadgeText({ tabId, text: badge.text });
  } catch (err) {
    // Tab may have closed mid-update; ignore.
  }
}

/** Extract the last <pre><code> block text from a page via injected script. */
const GRAB_LAST_CODE_BLOCK = () => {
  const blocks = document.querySelectorAll("pre code, pre");
  if (blocks.length === 0) return null;
  const last = blocks[blocks.length - 1];
  // Prefer the inner <code> text when present to avoid wrapper chrome.
  const codeEl = last.querySelector ? last.querySelector("code") : null;
  return (codeEl || last).innerText || null;
};

// --- Commands -----------------------------------------------------------------

chrome.commands.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id == null) return;

  if (command === "open-popup") {
    // Firefox has no programmatic popup API — the sidebar_action handles it.
    if (typeof chrome.sidePanel !== "undefined" && chrome.action.openPopup) {
      try {
        await chrome.action.openPopup();
      } catch (err) {
        // openPopup requires a user gesture in some contexts; ignore.
      }
    }
  } else if (command === "grab-last-code-block") {
    let code = null;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: GRAB_LAST_CODE_BLOCK,
      });
      code = results && results[0] ? results[0].result : null;
    } catch (err) {
      // scripting may be unavailable on restricted pages (e.g. about:).
    }

    if (code == null) {
      await notify(tab.id, "No code block found", "Truncador could not find a <pre><code> block on this page.");
      return;
    }

    // Redact secrets before anything leaves the page.
    code = TruncadorRedactor.redact(code);

    // Copy through the content script so it runs in a user-gesture context.
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "truncador:copy", text: code });
      await notify(tab.id, "Copied last code block", `${code.length} chars (secrets redacted).`);
    } catch (err) {
      // Fallback: store for the popup to copy manually.
      await chrome.storage.local.set({ "truncador:lastGrab": { text: code, at: Date.now() } });
      await notify(tab.id, "Code block saved", "Clipboard write blocked — open Truncador to copy it.");
    }
  }
});

async function notify(tabId, title, message) {
  try {
    if (chrome.notifications) {
      await chrome.notifications.create(`truncador-${Date.now()}`, {
        type: "basic",
        iconUrl: undefined,
        title,
        message,
      });
    }
  } catch (err) {
    // Notifications permission is not requested in v0.1.0; best effort only.
  }
}

// --- Passive context badge ----------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "truncador:context-estimate") return;
  const tabId = sender.tab ? sender.tab.id : null;
  if (tabId == null) return;
  setBadge(tabId, msg.tokens);
});

// Clear the badge when navigating or closing tabs.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading") {
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});
