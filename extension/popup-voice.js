/**
 * Truncador — popup voice controls (extension/popup-voice.js)
 * v0.4.5-dev Pass 1: Cross-Reality Voice Co-Director, popup side. Three buttons in the
 * Checkpoints panel talk to the active AI tab's content script over chrome.tabs messages:
 * 🔊 Voice Scan voices any [!SAY:] directives in the latest reply, ⏹ Stop cancels speech,
 * 🎤 Answer by Voice runs one-shot STT and injects the transcript as the user's answer
 * (closes the [!ASK_VOICE:] loop). Parsing/TTS/STT live in voice-director.js (content side);
 * this module only routes messages and reports status. Zero npm dependencies; DOM via
 * createElement/textContent — never innerHTML.
 */

"use strict";

(() => {
  let D = null; // deps injected by popup-pro.js init: $, on, t, setStatus
  const $ = (id) => document.getElementById(id); // same helper popup.js injects as D.$

  /** Send one message to the active tab's content script; throws when no tab listens. */
  async function sendToTab(msg) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) throw new Error("no-active-tab");
    return chrome.tabs.sendMessage(tab.id, msg);
  }

  const fail = (node) => D.setStatus(node, D.t("voice.unsupported"), true);

  function init(deps) {
    D = deps;
    const status = $("voice-status");

    D.on("voice-scan", "click", async () => {
      try {
        const r = await sendToTab({ type: "truncador:voice-scan" });
        if (!r || !r.ok) throw new Error("scan-failed");
        const msg = r.spoken > 0 ? D.t("voice.spoken", { count: r.spoken }) : D.t("voice.asks", { count: r.askVoiceCount });
        D.setStatus(status, msg);
      } catch (err) { fail(status); }
    });

    D.on("voice-stop", "click", async () => {
      try { await sendToTab({ type: "truncador:voice-stop" }); } catch (err) { /* tab may be gone */ }
      D.setStatus(status, "");
    });

    D.on("voice-ask", "click", async () => {
      try {
        const r = await sendToTab({ type: "truncador:voice-listen" });
        if (!r || !r.ok || !String(r.transcript || "").trim()) throw new Error("listen-failed");
        await sendToTab({ type: "truncador:insert-prompt", text: r.transcript, wrapFence: false, send: true });
        D.setStatus(status, D.t("voice.heard", { text: String(r.transcript).slice(0, 120) }));
      } catch (err) { fail(status); }
    });
  }

  // Test seam + popup-pro.js wiring point.
  globalThis.TruncadorPopupVoice = { init, sendToTab };
})();
