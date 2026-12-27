/**
 * Truncador — content script (content.js): runs only on allowlisted AI hosts; zero dependencies.
 * Native-prototype value setter + bubbling InputEvent/insertText injection keeps framework state
 * (React/Vue/Angular) in sync; sessionStorage turn counter, 500ms SPA route watcher, MutationObserver
 * stream-completion detector, beforeunload crash-capture draft save. Message handlers: copy, capture
 * checkpoint/summary (Alt+Shift+C), insert/send [!CHECKPOINT] prompt (Alt+Shift+S), ⚡ auto-decide
 * chip, TRUNCADOR_KILL emergency halt (stops loops + red HALTED badge). All dynamic DOM uses
 * createElement/textContent — never innerHTML. Pass 2B: the HALTED badge renders inside a CLOSED
 * shadow root and window.postMessage is honored only for same-window events carrying this tab's
 * private crypto.getRandomValues session nonce — forged page/iframe messages are ignored.
 */

"use strict";

(() => {
  const ROUTE_POLL_MS = 500;
  const TURNS_KEY = "truncador:turns";
  const DRAFT_KEY = "truncador:draft";
  const redactor = globalThis.TruncadorRedactor || { redactString: (s) => s };
  const protocol = globalThis.TruncadorProtocol || null;
  const selectors = globalThis.TruncadorSelectors || null;
  const voice = globalThis.TruncadorVoiceDirector || null; // v0.4.5 Pass 1: Cross-Reality Voice Co-Director

  // --- Value injection --------------------------------------------------------

  /** Native prototype setter so React/Vue see the change as a real input. */
  function nativeSetValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : null;
    if (proto) {
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (desc && desc.set) {
        desc.set.call(el, value);
        return;
      }
    }
    el.value = value;
  }

  /** Inject text into the chat input using insertText / InputEvent. */
  function injectPrompt(text) {
    const input = selectors ? selectors.findInput(document) : document.querySelector("textarea");
    if (!input) return false;
    input.focus();
    if (input.isContentEditable) {
      // execCommand("insertText") keeps contenteditable frameworks in sync.
      let ok = false;
      try {
        ok = document.execCommand("insertText", false, text);
      } catch (err) {
        ok = false;
      }
      if (!ok) input.textContent = text;
    } else {
      nativeSetValue(input, text);
    }
    input.dispatchEvent(new InputEvent("input", {
      bubbles: true, composed: true, inputType: "insertText", data: text,
    }));
    return true;
  }

  /** Click the send button if we can find one. */
  function clickSend() {
    const btn = selectors ? selectors.findSendButton(document) : null;
    if (!btn) return false;
    btn.click();
    return true;
  }

  // --- Turn counter (sessionStorage) -------------------------------------------

  function getTurns() {
    const n = parseInt(sessionStorage.getItem(TURNS_KEY) || "0", 10);
    return Number.isFinite(n) ? n : 0;
  }

  function bumpTurns(delta) {
    sessionStorage.setItem(TURNS_KEY, String(Math.max(0, getTurns() + delta)));
    return getTurns();
  }

  // --- Emergency kill state (TRUNCADOR_KILL broadcast from worker/popup) ----------------

  let halted = false;
  let haltedHost = null; // retained HALTED host — a closed shadow root is invisible to getElementById

  /** Per-tab session nonce: only same-window postMessage events carrying it are honored. */
  const SESSION_NONCE = (() => {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  })();

  /** Red HALTED badge so the user sees why injections stopped (closed shadow: page scripts cannot tamper). */
  function showHaltedBadge() {
    if (haltedHost) return;
    const host = document.createElement("div");
    host.id = "truncador-halted";
    const shadow = typeof host.attachShadow === "function" ? host.attachShadow({ mode: "closed" }) : null;
    const b = document.createElement("div");
    b.textContent = "🛑 TRUNCADOR HALTED";
    b.style.cssText = "position:fixed;top:8px;right:8px;z-index:2147483647;background:#b00020;color:#fff;padding:4px 10px;border-radius:6px;font:600 12px sans-serif;pointer-events:none";
    (shadow || host).appendChild(b); // badge text lives inside the closed shadow when available
    haltedHost = host;
    document.body.appendChild(host);
  }

  // --- Alt+Shift+K emergency toggle (fallback when the command shortcut is unbound) ------

  document.addEventListener("keydown", (e) => {
    if (!e.altKey || !e.shiftKey || e.code !== "KeyK") return;
    e.preventDefault();
    try {
      chrome.runtime.sendMessage({ type: halted ? "truncador:resume" : "truncador:halt" });
    } catch (err) { /* extension context may be gone after reload */ }
  }, true);

  // --- SPA route watcher (500ms location.pathname poll) --------------------------

  let lastPath = location.pathname;
  setInterval(() => {
    if (halted) return; // kill switch stops the poller loop
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    bumpTurns(-getTurns()); // reset counter across conversation routes
    try {
      chrome.runtime.sendMessage({ type: "truncador:route-change", path: lastPath });
    } catch (err) {
      /* extension context may be gone after reload */
    }
  }, ROUTE_POLL_MS);

  // --- Stream-completion detector (MutationObserver) ------------------------------

  let wasStreaming = false;
  const observer = new MutationObserver(() => {
    if (halted || !selectors) return; // kill switch stops the stream-detection loop
    const streaming = selectors.isStreaming(document);
    if (wasStreaming && !streaming) {
      // Reply finished: count the turn and notify the worker for the badge.
      bumpTurns(1);
      try {
        chrome.runtime.sendMessage({ type: "truncador:turn-complete", turns: getTurns() });
      } catch (err) {
        /* ignore */
      }
    }
    wasStreaming = streaming;
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });

  // --- Same-window postMessage channel (Pass 2B nonce gate) ---------------------------
  // Pages and iframes share window.postMessage but NOT this isolated-world nonce, so
  // events from other sources or lacking SESSION_NONCE are dropped before any state change.

  window.addEventListener("message", (event) => {
    if (event.source !== window) return; // only same-window events — never pages/iframes
    const data = event.data;
    if (!data || typeof data !== "object" || data.nonce !== SESSION_NONCE) return;
    if (data.type === "truncador:halt") {
      halted = true;
      try { observer.disconnect(); } catch (err) {}
      showHaltedBadge();
    } else if (data.type === "truncador:resume") {
      halted = false;
      const badge = haltedHost; // closed-shadow host — getElementById can never see it
      haltedHost = null;
      if (badge) badge.remove();
    }
  });

  // --- Crash-capture draft save -----------------------------------------------------

  function saveDraft() {
    const input = selectors ? selectors.findInput(document) : null;
    const text = input ? (input.value != null ? input.value : input.textContent) : "";
    if (!text || !String(text).trim()) return;
    try {
      chrome.storage.local.set({
        [DRAFT_KEY]: { text: redactor.redactString(String(text)), savedAt: Date.now(), url: location.href },
      });
    } catch (err) {
      /* storage may be unavailable during teardown */
    }
  }
  window.addEventListener("beforeunload", saveDraft);

  // --- Checkpoint capture ------------------------------------------------------------

  function buildCheckpointSummary() {
    const latest = selectors ? selectors.findLatestAssistantText(document) : "";
    const head = `Truncador checkpoint — ${location.hostname}${location.pathname}`;
    const body = latest ? `Last assistant turn:\n${latest.slice(0, 4000)}` : "(no assistant turn captured)";
    return redactor.redactString(`${head}\nturns=${getTurns()}\n\n${body}`);
  }

  // --- Message handlers -----------------------------------------------------------------

  async function copyToClipboard(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) { /* fall back below */ }
    const ta = document.createElement("textarea"); // execCommand fallback for denied clipboard perms
    ta.value = text; ta.setAttribute("aria-hidden", "true");
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove(); return ok;
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "truncador:copy") {
      const text = redactor.redactString(typeof msg.text === "string" ? msg.text : "");
      copyToClipboard(text).then((ok) => sendResponse({ ok }));
      return true; // async response
    }

    if (msg.type === "truncador:capture-checkpoint") {
      const summary = buildCheckpointSummary();
      sendResponse({ ok: true, text: summary, turns: getTurns() });
      return false;
    }

    if (msg.type === "truncador:kill") {
      halted = true; // stop typing/click/observer loops until page reload
      try { observer.disconnect(); } catch (err) {}
      showHaltedBadge();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "truncador:resume") { // ▶ Resume broadcast — lift this tab's halt again
      halted = false;
      const badge = haltedHost; // closed-shadow host — getElementById can never see it
      haltedHost = null;
      if (badge) badge.remove();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "truncador:insert-prompt") {
      if (halted) { sendResponse({ ok: false, halted: true }); return false; }
      let text = typeof msg.text === "string" ? msg.text : "";
      if (protocol && msg.wrapFence) text = protocol.wrapSafeMarkdownFence(text);
      const ok = injectPrompt(text);
      if (ok && msg.send) clickSend();
      sendResponse({ ok });
      return false;
    }

    if (msg.type === "truncador:auto-decide-chip") { // ⚡ Pick Recommended chip text
      if (halted) { sendResponse({ ok: false, halted: true }); return false; }
      const chip = typeof msg.text === "string" && msg.text.trim()
        ? msg.text
        : protocol ? protocol.AUTO_DECIDE_CHIP_TEXT : "";
      sendResponse({ ok: injectPrompt(chip) });
      return false;
    }

    if (msg.type === "truncador:send-checkpoint") {
      if (halted) { sendResponse({ ok: false, halted: true }); return false; }
      const tag = protocol ? protocol.tagFor("CHECKPOINT") : "[!CHECKPOINT]";
      const ok = injectPrompt(tag);
      sendResponse({ ok, sent: ok && clickSend() });
      return false;
    }

    if (msg.type === "truncador:save-draft") {
      saveDraft();
      sendResponse({ ok: true });
      return false;
    }

    // --- v0.4.5 Pass 1: Cross-Reality Voice Co-Director -------------------------
    if (msg.type === "truncador:voice-scan") {
      if (halted || !voice) { sendResponse({ ok: false, halted: Boolean(halted), reason: halted ? "HALTED" : "UNSUPPORTED" }); return false; }
      const latest = selectors ? selectors.findLatestAssistantText(document) : "";
      const report = voice.scanAndVoice(String(latest || ""), { lang: typeof msg.lang === "string" ? msg.lang : "" });
      sendResponse({ ok: true, sayCount: report.sayCount, askVoiceCount: report.askVoiceCount, spoken: report.spoken });
      return false;
    }

    if (msg.type === "truncador:voice-stop") {
      if (voice) voice.stopSpeaking();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === "truncador:voice-listen") { // one-shot STT for [!ASK_VOICE:] answers
      if (halted || !voice) { sendResponse({ ok: false, halted: Boolean(halted), reason: halted ? "HALTED" : "UNSUPPORTED" }); return false; }
      voice.listen({ lang: typeof msg.lang === "string" ? msg.lang : "" }).then((r) => sendResponse(r));
      return true; // async response
    }
  });
})();
