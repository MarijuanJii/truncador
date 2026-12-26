/**
 * Truncador — AI chat DOM selectors (selectors.js)
 *
 * Language-agnostic input / send-button / stream-status selectors for the
 * strict allowlist (chatgpt.com, claude.ai, gemini.google.com,
 * chat.deepseek.com) plus generic fallbacks for localhost and custom
 * optional origins. Every selector degrades gracefully: if a site changes
 * its markup, findInput()/findSendButton() fall back to generic probes.
 */

(function (global) {
  "use strict";

  // Generic probes used when no site profile matches (localhost/custom).
  const GENERIC = {
    input: [
      'textarea[placeholder]',
      'textarea',
      'div[contenteditable="true"]',
      '[contenteditable="true"]',
      'input[type="text"]',
    ],
    send: [
      'button[type="submit"]',
      'button[aria-label*="send" i]',
      'button[aria-label*="发送" i]',
      'form button:not([type="button"])',
    ],
    streaming: [
      '[data-testid*="stop"]',
      'button[aria-label*="stop" i]',
      'button[aria-label*="停止" i]',
      '.result-streaming',
      '[class*="streaming"]',
      '[class*="loading"][class*="dot"]',
    ],
  };

  const SITE_PROFILES = [
    {
      id: "chatgpt",
      match: /(^|\.)((chatgpt|chat)\.openai\.com|chatgpt\.com)$/,
      input: ['#prompt-textarea[contenteditable="true"]', 'textarea[prompt-textarea]'],
      send: ['button[data-testid="send-button"]', 'button[aria-label*="Send prompt" i]'],
      streaming: ['button[data-testid="stop-button"]', '.result-streaming'],
    },
    {
      id: "claude",
      match: /(^|\.)claude\.ai$/,
      input: ['fieldset div[contenteditable="true"]', 'div[contenteditable="true"]', "textarea"],
      send: ['button[aria-label*="Send" i]', 'button[aria-label*="发送" i]', 'fieldset button[type="submit"]'],
      streaming: ['button[aria-label*="Stop" i]', '[data-test="stop-button"]', '.loading-wait'],
    },
    {
      id: "gemini",
      match: /(^|\.)gemini\.google\.com$/,
      input: ['rich-textarea .ql-editor[contenteditable="true"]', 'textarea.ql-editor', 'div[contenteditable="true"]'],
      send: ['button.send-button-container button', 'button[aria-label*="Send" i]'],
      streaming: ['button[aria-label*="Stop" i]', '.response-loading-error, .streaming'],
    },
    {
      id: "deepseek",
      match: /(^|\.)chat\.deepseek\.com$/,
      input: ['#chat-input', 'textarea[placeholder]', "textarea"],
      send: ['div[role="button"]:not([disabled]) svg', 'button[type="submit"]'],
      streaming: ['span.cursor-dot', '[class*="generating"]'],
    },
  ];

  /** Resolve the site profile for a hostname (null → generic fallback). */
  function getSiteProfile(hostname) {
    const host = String(hostname || "");
    return SITE_PROFILES.find((p) => p.match.test(host)) || null;
  }

  function firstMatch(selectors, doc) {
    const root = doc || (typeof document !== "undefined" ? document : null);
    if (!root) return null;
    for (const sel of selectors) {
      let el = null;
      try {
        el = root.querySelector(sel);
      } catch (err) {
        continue; // invalid selector on this engine — skip
      }
      if (el) return el;
    }
    return null;
  }

  /** Best-effort chat input element for the current page. */
  function findInput(doc) {
    const profile = getSiteProfile(typeof location !== "undefined" ? location.hostname : "");
    const lists = profile
      ? [profile.input, GENERIC.input]
      : [GENERIC.input];
    for (const list of lists) {
      const el = firstMatch(list, doc);
      if (el && !el.disabled) return el;
    }
    return null;
  }

  /** Best-effort send button for the current page. */
  function findSendButton(doc) {
    const profile = getSiteProfile(typeof location !== "undefined" ? location.hostname : "");
    const lists = profile ? [profile.send, GENERIC.send] : [GENERIC.send];
    for (const list of lists) {
      const el = firstMatch(list, doc);
      if (el && !el.disabled) return el;
    }
    return null;
  }

  /** True while the assistant appears to be streaming a reply. */
  function isStreaming(doc) {
    const profile = getSiteProfile(typeof location !== "undefined" ? location.hostname : "");
    const lists = profile ? [profile.streaming, GENERIC.streaming] : [GENERIC.streaming];
    return lists.some((list) => firstMatch(list, doc) != null);
  }

  /** Text of the latest assistant message (used for checkpoint capture). */
  function findLatestAssistantText(doc) {
    const root = doc || document;
    const candidates = [
      '[data-message-author-role="assistant"]',
      ".message-assistant",
      '[class*="assistant"] [class*="message"]',
      "article",
    ];
    for (const sel of candidates) {
      let nodes;
      try {
        nodes = root.querySelectorAll(sel);
      } catch (err) {
        continue;
      }
      if (nodes.length) {
        const last = nodes[nodes.length - 1];
        const text = (last.innerText || last.textContent || "").trim();
        if (text) return text;
      }
    }
    return "";
  }

  const api = {
    GENERIC,
    SITE_PROFILES,
    getSiteProfile,
    findInput,
    findSendButton,
    isStreaming,
    findLatestAssistantText,
  };

  global.TruncadorSelectors = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
