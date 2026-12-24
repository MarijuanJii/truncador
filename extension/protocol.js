/**
 * Truncador — wire protocol (protocol.js)
 *
 * Zero-dependency, dual-environment module (browser global + Node export).
 * Defines the canonical command prefix/tags, the 3-axis STEP_CONFIG parser
 * with independent axis locks, the dynamic backtick fence sanitizer, and the
 * Prompt + Checkpoint merger. Wire tags are ALWAYS English regardless of UI
 * language — i18n only touches human-facing labels.
 */

(function (global) {
  "use strict";

  const VERSION = "0.2.0-dev";

  // Configurable command prefix. "[!" is canonical; "::" and "@trunc:" are
  // accepted alternatives for hosts/teams that prefer them.
  const DEFAULT_PREFIX = "[!";
  const ALLOWED_PREFIXES = ["[!", "::", "@trunc:"];
  let currentPrefix = DEFAULT_PREFIX;

  // Canonical tags. `colon` marks tags written as `[!NAME:]`; the rest are
  // bare switches (`[!ROADMAP]`).
  const TAGS = [
    { name: "FOCUS", colon: true },
    { name: "KEEP", colon: true },
    { name: "GOTCHA", colon: true },
    { name: "DROP", colon: true },
    { name: "ROLE", colon: true },
    { name: "STEP_CONFIG", colon: true },
    { name: "ROADMAP", colon: false },
    { name: "CRITIQUE", colon: false },
    { name: "CHECKPOINT", colon: false },
  ];

  const STEP_AXES = ["persona", "mod", "depth"];

  function setPrefix(prefix) {
    if (typeof prefix !== "string" || !ALLOWED_PREFIXES.includes(prefix)) {
      throw new Error(`Unsupported prefix "${prefix}" (allowed: ${ALLOWED_PREFIXES.join(", ")})`);
    }
    currentPrefix = prefix;
    return currentPrefix;
  }

  function getPrefix() {
    return currentPrefix;
  }

  /** Canonical tag token for a name, e.g. tagFor("FOCUS") -> "[!FOCUS:]". */
  function tagFor(name) {
    const upper = String(name).toUpperCase();
    const spec = TAGS.find((t) => t.name === upper);
    if (!spec) throw new Error(`Unknown canonical tag "${name}"`);
    return `${currentPrefix}${upper}${spec.colon ? ":" : ""}]`;
  }

  // --- STEP_CONFIG: 3-axis parser with independent axis locks ---------------
  // Syntax: [!STEP_CONFIG: persona=architect mod=code depth=deep]
  // An axis value suffixed with "!" is LOCKED: later configs cannot override
  // a locked axis unless they re-lock it explicitly.

  function parseStepConfig(text) {
    if (typeof text !== "string") return null;
    const open = `${currentPrefix}STEP_CONFIG:`;
    const start = text.indexOf(open);
    if (start === -1) return null;
    const end = text.indexOf("]", start + open.length);
    if (end === -1) return null;
    const body = text.slice(start + open.length, end);

    const axes = {};
    for (const token of body.split(/\s+/)) {
      if (!token) continue;
      const eq = token.indexOf("=");
      if (eq <= 0) continue;
      const key = token.slice(0, eq).toLowerCase();
      if (!STEP_AXES.includes(key)) continue;
      let value = token.slice(eq + 1);
      const locked = value.endsWith("!");
      if (locked) value = value.slice(0, -1);
      axes[key] = { value, locked };
    }
    return Object.keys(axes).length ? axes : null;
  }

  /** Merge a new STEP_CONFIG axis map over a base one, honoring locks. */
  function mergeStepConfig(base, incoming) {
    const merged = {};
    for (const axis of STEP_AXES) {
      const b = base && base[axis];
      const i = incoming && incoming[axis];
      if (b && b.locked) {
        merged[axis] = { value: b.value, locked: true };
      } else if (i) {
        merged[axis] = { value: i.value, locked: Boolean(i.locked) };
      } else if (b) {
        merged[axis] = { value: b.value, locked: false };
      }
    }
    return merged;
  }

  /** Render an axis map back to a canonical [!STEP_CONFIG: ...] tag line. */
  function formatStepConfig(axes) {
    if (!axes) return "";
    const parts = [];
    for (const axis of STEP_AXES) {
      const a = axes[axis];
      if (a && a.value) parts.push(`${axis}=${a.value}${a.locked ? "!" : ""}`);
    }
    return parts.length ? `${currentPrefix}STEP_CONFIG: ${parts.join(" ")}]` : "";
  }

  // --- Dynamic backtick fence sanitizer --------------------------------------

  /** Length of the longest run of consecutive backticks in `text`. */
  function maxBacktickRun(text) {
    let max = 0;
    let run = 0;
    for (const ch of String(text)) {
      if (ch === "`") {
        run += 1;
        if (run > max) max = run;
      } else {
        run = 0;
      }
    }
    return max;
  }

  /**
   * Wrap text in a markdown fence that can never be broken by nested fences:
   * the fence is `maxRun + 1` backticks (minimum 3).
   */
  function wrapSafeMarkdownFence(text) {
    const body = String(text == null ? "" : text);
    const fence = "`".repeat(Math.max(3, maxBacktickRun(body) + 1));
    return `${fence}markdown\n${body}\n${fence}`;
  }

  /** Inverse of wrapSafeMarkdownFence; returns the input if not fenced. */
  function unwrapSafeMarkdownFence(wrapped) {
    const text = String(wrapped == null ? "" : wrapped);
    const m = text.match(/^(`{3,})markdown\n([\s\S]*)\n\1$/);
    return m ? m[2] : text;
  }

  // --- Prompt + Checkpoint merger --------------------------------------------

  /**
   * Deterministically merge a prompt and a checkpoint into one paste-ready
   * document. The checkpoint is fence-wrapped so nested code blocks survive.
   */
  function mergePromptCheckpoint(prompt, checkpoint) {
    const p = String(prompt == null ? "" : prompt).trim();
    const c = String(checkpoint == null ? "" : checkpoint).trim();
    if (!p && !c) return "";
    const sections = [];
    if (p) sections.push(`${tagFor("CHECKPOINT")}\n${p}`);
    if (c) sections.push(`--- CHECKPOINT ---\n${wrapSafeMarkdownFence(c)}`);
    return sections.join("\n\n");
  }

  const api = {
    VERSION,
    DEFAULT_PREFIX,
    ALLOWED_PREFIXES,
    TAGS,
    STEP_AXES,
    setPrefix,
    getPrefix,
    tagFor,
    parseStepConfig,
    mergeStepConfig,
    formatStepConfig,
    maxBacktickRun,
    wrapSafeMarkdownFence,
    unwrapSafeMarkdownFence,
    mergePromptCheckpoint,
  };

  global.TruncadorProtocol = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
