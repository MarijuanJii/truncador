/**
 * Truncador — Secret Auto-Redaction (redactor.js)
 *
 * Shared, dependency-free redaction module. Loaded via <script> in the popup,
 * via importScripts() in the background worker, and shipped as-is to both
 * Firefox and Chromium builds. Masks API keys, bearer/JWT tokens, private key
 * blocks, and home-directory usernames BEFORE anything is saved, exported, or
 * displayed. `redact()` returns { redactedText, redactionCount, matchedRules }
 * so the Preview Raw Payload inspector can show exact redaction stats.
 */

(function (global) {
  "use strict";

  const REDACTED = "[REDACTED]";
  const GUEST = "Guest";

  // Ordered most-specific first so overlapping patterns don't leave residue.
  // Each rule may define a `replacer(match, ...groups)` to preserve structure.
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
      // Authorization / Bearer tokens — keep the scheme, mask the value.
      // Runs BEFORE the token-value rules below: those would otherwise consume
      // the value and leave "Bearer [REDACTED]" unmatchable by this rule.
      name: "bearer-token",
      pattern: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
      replacer: () => `Bearer ${REDACTED}`,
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
      // JWTs: header.payload.signature.
      name: "jwt-token",
      pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    },
    {
      // Generic secret assignments: api_key = "..." / token: '...'.
      name: "generic-secret-assignment",
      pattern:
        /\b((?:api[_-]?key|secret|token|password|passwd|credential)\s*[:=]\s*)(["'])[^"'\n]{8,}\2/gi,
      replacer: (match, prefix, quote) => `${prefix}${quote}${REDACTED}${quote}`,
    },
    {
      // POSIX home directories: /home/<user>/... -> /home/Guest/...
      name: "home-dir-user",
      pattern: /(\/home\/)(?!Guest\/)[A-Za-z0-9._-]+(?=\/)/g,
      replacer: (match, lead) => `${lead}${GUEST}`,
    },
    {
      // Windows user profiles: C:\Users\<name>\... -> C:\Users\Guest\...
      name: "windows-user-dir",
      pattern: /(\\Users\\)(?!Guest\\)[A-Za-z0-9._-]+(?=\\)/gi,
      replacer: (match, lead) => `${lead}${GUEST}`,
    },
  ];

  /**
   * Redact all known secret patterns from a string and report stats.
   * @param {string} text
   * @returns {{ redactedText: *, redactionCount: number, matchedRules: string[] }}
   */
  function redact(text) {
    if (typeof text !== "string" || text.length === 0) {
      return { redactedText: text, redactionCount: 0, matchedRules: [] };
    }
    let out = text;
    let redactionCount = 0;
    const matchedRules = [];
    for (const rule of REDACTION_RULES) {
      let hits = 0;
      out = out.replace(rule.pattern, (...args) => {
        hits += 1;
        return rule.replacer ? rule.replacer(...args) : REDACTED;
      });
      if (hits > 0) {
        redactionCount += hits;
        matchedRules.push(rule.name);
      }
    }
    return { redactedText: out, redactionCount, matchedRules };
  }

  /** Convenience: redacted string only. */
  function redactString(text) {
    return redact(text).redactedText;
  }

  /**
   * Recursively redact every string inside an object/array structure.
   * Returns a deep clone; input is never mutated.
   * @param {*} value
   * @returns {{ value: *, redactionCount: number, matchedRules: string[] }}
   */
  function redactDeep(value) {
    let redactionCount = 0;
    const ruleSet = new Set();

    const walk = (v) => {
      if (typeof v === "string") {
        const r = redact(v);
        redactionCount += r.redactionCount;
        for (const name of r.matchedRules) ruleSet.add(name);
        return r.redactedText;
      }
      if (Array.isArray(v)) return v.map(walk);
      if (v && typeof v === "object") {
        const out = {};
        for (const [k, val] of Object.entries(v)) out[k] = walk(val);
        return out;
      }
      return v;
    };

    return { value: walk(value), redactionCount, matchedRules: [...ruleSet] };
  }

  const api = { REDACTED, GUEST, REDACTION_RULES, redact, redactString, redactDeep };

  // Expose for worker importScripts(), popup <script>, and Node tests.
  global.TruncadorRedactor = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
