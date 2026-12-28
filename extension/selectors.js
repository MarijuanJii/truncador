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

  // --- Selector Doctor (v0.6.0-dev Pass 2) -------------------------------------
  // Captures a REDACTED structural skeleton — tag names, role/data-testid
  // values constrained to structural character sets, attribute NAMES only — so
  // zero chat text ever leaves the page. Then generates a ready-to-copy patch
  // prompt for extension/selectors.js SITE_PROFILES / content.js wiring.

  const SAFE_TOKEN = /^[A-Za-z0-9_-]{1,48}$/; // structural values only (roles, testids)

  /** Structural descriptor of one element: no free-text attribute values. */
  function describeElement(el) {
    if (!el || !el.tagName) return null;
    const attr = (name) => {
      try { return el.getAttribute ? el.getAttribute(name) : null; } catch (err) { return null; }
    };
    const role = attr("role");
    const testid = attr("data-testid") || attr("data-test");
    return {
      tag: String(el.tagName).toLowerCase(),
      role: role && SAFE_TOKEN.test(role) ? role : null,
      testid: testid && SAFE_TOKEN.test(testid) ? testid : null,
      contenteditable: Boolean(attr("contenteditable")),
      ariaLabel: Boolean(attr("aria-label")), // presence only — never the value
      attrCount: el.attributes && typeof el.attributes.length === "number" ? el.attributes.length : 0,
    };
  }

  /** Probe one selector list against a document: per-selector hit counts. */
  function probeList(list, doc) {
    const root = doc || (typeof document !== "undefined" ? document : null);
    return list.map((sel) => {
      if (!root || typeof root.querySelectorAll !== "function") return { sel, valid: false, count: 0, element: null };
      let nodes = null;
      try { nodes = root.querySelectorAll(sel); } catch (err) { return { sel, valid: false, count: 0, element: null }; }
      const first = nodes && nodes.length ? nodes[0] : null;
      return { sel, valid: true, count: nodes ? nodes.length : 0, element: describeElement(first) };
    });
  }

  /** Redacted structural skeleton for one hostname (safe to ship anywhere). */
  function captureSkeleton(doc, hostname) {
    const host = String(hostname || "").replace(/[^a-z0-9.-]/gi, "").slice(0, 120);
    const profile = getSiteProfile(host);
    const categories = {};
    for (const name of ["input", "send", "streaming"]) {
      const lists = profile ? [profile[name], GENERIC[name]] : [GENERIC[name]];
      categories[name] = lists.map((list) => probeList(list, doc));
    }
    return { site: host, profileId: profile ? profile.id : null, categories };
  }

  /** One category verdict: ok (profile hit) | degraded (generic only) | broken. */
  function categoryVerdict(skeleton, name) {
    const groups = skeleton.categories[name] || [];
    const anyHit = (group) => group.some((p) => p.valid && p.count > 0);
    if (!groups.length || !anyHit(groups[0])) return anyHit(groups[1] || []) ? "degraded" : "broken";
    return "ok";
  }

  /** Full doctor report: verdicts + redacted skeleton + broken selector list. */
  function doctorReport(doc, hostname) {
    const skeleton = captureSkeleton(doc, hostname);
    const checks = ["input", "send", "streaming"].map((name) => ({ name, status: categoryVerdict(skeleton, name) }));
    const broken = [];
    for (const [name, groups] of Object.entries(skeleton.categories)) {
      for (const probe of groups[0] || []) if (probe.valid && probe.count === 0) broken.push({ category: name, sel: probe.sel });
    }
    return { ok: true, site: skeleton.site, profileId: skeleton.profileId, checks, broken, skeleton };
  }

  /** Selector candidates derivable from an observed structural descriptor. */
  function candidatesFor(desc) {
    if (!desc) return [];
    const out = [desc.tag];
    if (desc.role) out.push(`${desc.tag}[role="${desc.role}"]`);
    if (desc.testid) out.push(`[data-testid="${desc.testid}"]`);
    if (desc.contenteditable) out.push(`${desc.tag}[contenteditable="true"]`);
    return [...new Set(out)];
  }

  /** Ready-to-copy patch prompt for SITE_PROFILES / content.js — zero chat text. */
  function buildPatchPrompt(report) {
    const r = report || doctorReport(null, "");
    const lines = ["[!SELECTOR_DOCTOR] site=" + (r.site || "unknown") + " profile=" + (r.profileId || "generic")];
    for (const check of r.checks) {
      if (check.status === "ok") continue;
      lines.push(`category "${check.name}" is ${check.status.toUpperCase()} — profile selectors no longer match.`);
      const groups = r.skeleton.categories[check.name] || [];
      const observed = (groups[1] || groups[0] || []).map((p) => p.element).filter(Boolean);
      for (const desc of observed.slice(0, 3)) {
        lines.push(`  observed: tag=${desc.tag} role=${desc.role || "-"} testid=${desc.testid || "-"} contenteditable=${desc.contenteditable}`);
        for (const cand of candidatesFor(desc)) lines.push(`  candidate: ${cand}`);
      }
    }
    if (r.checks.every((c) => c.status === "ok")) lines.push("all categories healthy — no patch needed.");
    lines.push("Patch extension/selectors.js SITE_PROFILES with the candidates above, re-run captureSkeleton() to verify, and keep the redaction boundary intact (structural attributes only).");
    return lines.join("\n");
  }

  const api = {
    GENERIC,
    SITE_PROFILES,
    getSiteProfile,
    findInput,
    findSendButton,
    isStreaming,
    findLatestAssistantText,
    describeElement,
    captureSkeleton,
    doctorReport,
    buildPatchPrompt,
  };

  global.TruncadorSelectors = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
