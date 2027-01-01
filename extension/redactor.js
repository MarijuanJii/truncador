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

  // Redaction tiers: "local" (default — secrets, keys, home paths) and
  // "cloud" (adds PII/network identifiers for anything leaving the machine).
  const TIERS = ["local", "cloud"];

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
      // Anthropic keys: sk-ant-… — listed BEFORE the generic sk- rule so
      // matchedRules can name the vendor instead of mislabeling it "openai".
      name: "anthropic-key",
      pattern: /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
    },
    {
      // AWS access key ids: AKIA/ASIA/ABIA/ACCA + 16 uppercase alphanumerics.
      name: "aws-access-key-id",
      pattern: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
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
      // Generic secret assignments: api_key = "..." / token: '...' /
      // aws_secret_access_key = "...". The optional word-prefix lets keys
      // like "aws_secret_access_key" match even though "_" blocks \b.
      name: "generic-secret-assignment",
      pattern:
        /([\w.-]*?(?:api[_-]?key|access[_-]?key(?:[_-]?id)?|secret(?:[_-]?access)?[_-]?key|token|password|passwd|credential)\s*[:=]\s*)(["'])[^"'\n]{8,}\2/gi,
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

    // --- Cloud-tier rules: applied only for redact(text, { tier: "cloud" }) --
    {
      // Tailscale/CGNAT range 100.64.0.0/10 — listed before generic IPv4 so
      // matchedRules can distinguish it.
      name: "tailscale-ip",
      tier: "cloud",
      pattern: /\b100\.(?:6[4-9]|[7-9]\d|1\d{2}|12[0-7])\.\d{1,3}\.\d{1,3}\b/g,
    },
    {
      name: "ipv4-address",
      tier: "cloud",
      pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    },
    {
      // IPv6 (full + compressed forms). Lookarounds keep C++ scope
      // resolution ("std::vector") and longer tokens from partial matches.
      name: "ipv6-address",
      tier: "cloud",
      pattern: /(?<![0-9A-Fa-f:])(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?<![0-9A-Fa-f:])(?:(?:[0-9A-Fa-f]{1,4}:){1,6})?(?::{1,2})(?:[0-9A-Fa-f]{1,4})?(?![0-9A-Fa-f:])/g,
    },
    {
      name: "email-address",
      tier: "cloud",
      pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    },
    {
      name: "internal-hostname",
      tier: "cloud",
      pattern: /\b[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9-]+)*\.(?:internal|local|lan|corp|home\.arpa)\b/gi,
    },
    {
      name: "uuid",
      tier: "cloud",
      pattern: /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g,
    },
  ];

  /**
   * Redact all known secret patterns from a string and report stats.
   * @param {string} text
   * @param {{ tier?: "local"|"cloud" }} [options] "cloud" adds PII/network rules.
   * @returns {{ redactedText: *, redactionCount: number, matchedRules: string[] }}
   */
  function redact(text, options) {
    if (typeof text !== "string" || text.length === 0) {
      return { redactedText: text, redactionCount: 0, matchedRules: [] };
    }
    const opts = options || {};
    const tier = TIERS.includes(opts.tier) ? opts.tier : "local";
    let out = text;
    let redactionCount = 0;
    const matchedRules = [];
    for (const rule of REDACTION_RULES) {
      if (rule.tier === "cloud" && tier !== "cloud") continue;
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

  /** Convenience: redacted string only (options forwarded, e.g. { tier }). */
  function redactString(text, options) {
    return redact(text, options).redactedText;
  }

  /**
   * Recursively redact every string inside an object/array structure.
   * Returns a deep clone; input is never mutated.
   * @param {*} value
   * @param {{ tier?: "local"|"cloud" }} [options] forwarded to redact().
   * @returns {{ value: *, redactionCount: number, matchedRules: string[] }}
   */
  function redactDeep(value, options) {
    let redactionCount = 0;
    const ruleSet = new Set();

    const walk = (v) => {
      if (typeof v === "string") {
        const r = redact(v, options);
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

  const api = { REDACTED, GUEST, TIERS, REDACTION_RULES, redact, redactString, redactDeep };

  // Expose for worker importScripts(), popup <script>, and Node tests.
  global.TruncadorRedactor = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
