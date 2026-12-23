/**
 * Truncador — content script (content.js)
 *
 * Passive context observer + clipboard helper. Zero dependencies.
 *  - Periodically estimates the visible conversation length on AI chat tabs
 *    and reports token counts to the background worker for the badge.
 *  - Handles "truncador:copy" messages from the background worker (used by
 *    Alt+Shift+C) and writes text to the clipboard via navigator.clipboard,
 *    which runs in the page's user-gesture context.
 */

"use strict";

(() => {
  const ESTIMATE_INTERVAL_MS = 15000;
  // ~4 chars per token is a reasonable heuristic for English/code chat text.
  const CHARS_PER_TOKEN = 4;

  // Hosts we treat as AI chat surfaces worth measuring.
  const CHAT_HOST_PATTERNS = [
    /(^|\.)chatgpt\.com$/,
    /(^|\.)chat\.openai\.com$/,
    /(^|\.)claude\.ai$/,
    /(^|\.)gemini\.google\.com$/,
    /(^|\.)bard\.google\.com$/,
    /(^|\.)copilot\.(microsoft|github)\.com$/,
    /(^|\.)perplexity\.ai$/,
    /(^|\.)grok\.com$/,
    /(^|\.)x\.ai$/,
    /(^|\.)deepseek\.com$/,
    /(^|\.)poe\.com$/,
    /(^|\.)localhost$/,
    /(^|\.)127\.0\.0\.1$/,
  ];

  function isLikelyChatHost() {
    const host = location.hostname;
    return CHAT_HOST_PATTERNS.some((re) => re.test(host));
  }

  /** Select the main conversation container if we can identify one. */
  function findConversationRoot() {
    const selectors = [
      "main",
      "[role='main']",
      "div.chat-messages",
      "div[class*='conversation']",
      "div[class*='messages']",
      "body",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && (el.innerText || "").trim().length > 200) return el;
    }
    return null;
  }

  /** Estimate the token count of the visible conversation. */
  function estimateTokens() {
    const root = findConversationRoot();
    const text = root ? root.innerText : document.body ? document.body.innerText : "";
    if (!text) return 0;
    return Math.round(text.length / CHARS_PER_TOKEN);
  }

  let lastReported = -1;

  function reportEstimate() {
    if (document.visibilityState !== "visible") return;
    const tokens = estimateTokens();
    // Only report when the estimate changes meaningfully (>5% delta).
    if (lastReported >= 0 && Math.abs(tokens - lastReported) / Math.max(tokens, 1) < 0.05) {
      return;
    }
    lastReported = tokens;
    try {
      chrome.runtime.sendMessage({ type: "truncador:context-estimate", tokens });
    } catch (err) {
      // Extension context may be invalidated on reload; stop reporting.
    }
  }

  let timer = null;

  function startObserving() {
    if (timer != null) return;
    reportEstimate();
    timer = setInterval(reportEstimate, ESTIMATE_INTERVAL_MS);
  }

  function stopObserving() {
    if (timer == null) return;
    clearInterval(timer);
    timer = null;
  }

  // Only observe on likely AI chat hosts to stay passive and quiet.
  if (isLikelyChatHost()) startObserving();

  document.addEventListener("visibilitychange", () => {
    if (!isLikelyChatHost()) return;
    if (document.visibilityState === "visible") startObserving();
    else stopObserving();
  });

  // --- Clipboard helper ---------------------------------------------------------

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== "truncador:copy") return;

    const text = typeof msg.text === "string" ? msg.text : "";
    (async () => {
      try {
        await navigator.clipboard.writeText(text);
        sendResponse({ ok: true });
      } catch (err) {
        // Fallback: hidden textarea + execCommand (deprecated but reliable).
        let ok = false;
        try {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.setAttribute("aria-hidden", "true");
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand("copy");
          ta.remove();
        } catch (e) {
          ok = false;
        }
        sendResponse({ ok, fallback: true });
      }
    })();

    return true; // keep the message channel open for async sendResponse
  });
})();
