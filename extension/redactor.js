/**
 * Truncador — Secret Auto-Redaction (redactor.js)
 *
 * Shared, dependency-free redaction module. Loaded via <script> in the popup,
 * via importScripts() in the background worker, and shipped as-is to both
 * Firefox and Chromium builds. Masks common API keys, bearer tokens, and
 * private key blocks with "[REDACTED]" before anything is saved or exported.
 */

(function (global) {
  "use strict";

  const REDACTED = "[REDACTED]";

  // Ordered most-specific first so overlapping patterns don't leave residue.
  // Each rule may define a `replacer(match, ...groups)` to preserve structure
  // (e.g. keep the "Bearer" scheme or the assignment key name).
  const REDACTION_RULES = [
    {
      name: "private-key-block",
      pattern:
        /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g,
    },
    {
      name: "private-key-begin",
      pattern:
        /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----[\s\S]*/g,
    },
    {
      // OpenAI-style keys: sk-..., sk-proj-..., etc.
      name: "openai-key",
      pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/g,
    },
    {
      // GitHub classic PAT (ghp_) and fine-grained PAT (github_pat_).
      name: "github-pat",
      pattern: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}\b/g,
    },
    {
      // Google API keys (AIza...).
      name: "google-api-key",
      pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    },
    {
      // Authorization / Bearer tokens — keep the scheme, mask the value.
      name: "bearer-token",
      pattern: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
      replacer: () => `Bearer ${REDACTED}`,
    },
    {
      // Generic secret assignments: api_key = "..." / token: '...'.
      name: "generic-secret-assignment",
      pattern:
        /\b((?:api[_-]?key|secret|token|password|passwd|credential)\s*[:=]\s*)(["'])[^"'\n]{8,}\2/gi,
      replacer: (match, prefix, quote) => `${prefix}${quote}${REDACTED}${quote}`,
    },
  ];

  /**
   * Redact all known secret patterns from a string.
   * @param {string} text
   * @returns {string}
   */
  function redact(text) {
    if (typeof text !== "string" || text.length === 0) return text;
    let out = text;
    for (const rule of REDACTION_RULES) {
      out = out.replace(rule.pattern, rule.replacer || (() => REDACTED));
    }
    return out;
  }

  /**
   * Recursively redact every string inside an object/array structure.
   * Returns a deep clone; input is never mutated.
   * @param {*} value
   * @returns {*}
   */
  function redactDeep(value) {
    if (typeof value === "string") return redact(value);
    if (Array.isArray(value)) return value.map(redactDeep);
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = redactDeep(v);
      return out;
    }
    return value;
  }

  /**
   * Redact a string and report how many secrets were found.
   * @param {string} text
   * @returns {{ text: string, count: number }}
   */
  function redactCount(text) {
    if (typeof text !== "string") return { text, count: 0 };
    let count = 0;
    for (const rule of REDACTION_RULES) {
      const matches = text.match(new RegExp(rule.pattern.source, rule.pattern.flags.includes("g") ? rule.pattern.flags : rule.pattern.flags + "g"));
      if (matches) count += matches.length;
    }
    return { text: redact(text), count };
  }

  const api = { REDACTED, REDACTION_RULES, redact, redactDeep, redactCount };

  // Expose for worker importScripts(), popup <script>, and Node checks.
  global.TruncadorRedactor = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
