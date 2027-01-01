/**
 * Truncador — wire protocol (protocol.js)
 * Zero-dep dual-env module: canonical tags, STEP_CONFIG axis locks, Critic/Roadmap prompts,
 * CADENCE card, [!MICRO_PASS] budget, fence sanitizer, merger. Tags are ALWAYS English.
 */

(function (global) {
  "use strict";

  const VERSION = "0.7.2";

  // Configurable command prefix. "[!" is canonical; "::" and "@trunc:" also accepted.
  const DEFAULT_PREFIX = "[!";
  const ALLOWED_PREFIXES = ["[!", "::", "@trunc:"];
  let currentPrefix = DEFAULT_PREFIX;

  // Canonical tags. `colon` marks `[!NAME:]` tags; the rest are bare switches.
  const TAGS = [
    { name: "FOCUS", colon: true }, { name: "KEEP", colon: true }, { name: "GOTCHA", colon: true }, { name: "DROP", colon: true },
    { name: "ROLE", colon: true }, { name: "STEP_CONFIG", colon: true }, { name: "CADENCE", colon: true }, { name: "ROADMAP", colon: false },
    { name: "CRITIQUE", colon: true }, { name: "CHECKPOINT", colon: false }, { name: "STATELESS", colon: true }, { name: "CONSTRAINTS", colon: true },
    // v0.7.1: micro-pass audit budget — "[!MICRO_PASS]" or "[!MICRO_PASS: max_lines=400, max_files=4]".
    { name: "MICRO_PASS", colon: true }, { name: "AUTO_DECIDE", colon: true }, { name: "THINKING", colon: true },
    // v0.7.2: sandboxed adversarial audit — "[!BREAKIT: mode=sandboxed]".
    { name: "BREAKIT", colon: true },
  ];
  const STEP_AXES = ["persona", "mod", "depth"];

  // Closed enums for the STEP_CONFIG axes; values match case/separator-insensitively.
  const STEP_ENUMS = {
    persona: ["Architect", "Workhorse", "Reviewer", "Devils_Advocate", "Teacher"],
    mod: ["Terse", "Standard", "Pragmatic_Ship", "Adversarial", "Creative_Lateral"],
    depth: ["Compact", "Standard", "Deep", "Exhaustive"],
  };

  // Co-Design Critic stances and Roadmap Architect phases (wire English).
  const CRITIQUE_STANCES = ["Supportive Hardening", "Balanced Critic", "Devil's Advocate"];
  const ROADMAP_PHASES = [
    "Phase 1 — Milestone & scope", "Phase 2 — Architecture sketch", "Phase 3 — Risks & sequencing", "Phase 4 — Validation plan",
  ];

  // Working Style Card budget: hard cap so cadence never bloats a handoff.
  const CADENCE_MAX_TOKENS = 90;

  function setPrefix(prefix) {
    if (typeof prefix !== "string" || !ALLOWED_PREFIXES.includes(prefix)) {
      throw new Error(`Unsupported prefix "${prefix}" (allowed: ${ALLOWED_PREFIXES.join(", ")})`);
    }
    currentPrefix = prefix;
    return currentPrefix;
  }

  function getPrefix() { return currentPrefix; }

  /** Canonical tag token for a name, e.g. tagFor("FOCUS") -> "[!FOCUS:]". */
  function tagFor(name) {
    const upper = String(name).toUpperCase();
    const spec = TAGS.find((t) => t.name === upper);
    if (!spec) throw new Error(`Unknown canonical tag "${name}"`);
    return `${currentPrefix}${upper}${spec.colon ? ":" : ""}]`;
  }

  // --- STEP_CONFIG: 3-axis parser, e.g. [!STEP_CONFIG: persona=architect mod=code depth=deep]
  // An axis value suffixed with "!" is LOCKED: later configs cannot override a locked axis.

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

  // --- Closed-enum validation for STEP_CONFIG axes ---------------------------

  /** Canonical enum value for an axis, or null. Case/separator-insensitive. */
  function canonicalAxisValue(axis, raw) {
    const allowed = STEP_ENUMS[axis];
    if (!allowed) return null;
    const norm = String(raw == null ? "" : raw).trim().toLowerCase().replace(/[\s-]+/g, "_");
    return allowed.find((v) => v.toLowerCase() === norm) || null;
  }

  /** Validate an axis map {axis:{value,locked}} against the closed enums. */
  function validateStepAxes(axes) {
    const errors = [];
    const clean = {};
    for (const axis of STEP_AXES) {
      const a = axes && axes[axis];
      if (!a || !a.value) continue;
      const value = canonicalAxisValue(axis, a.value);
      if (!value) errors.push(`${axis}=${a.value}`);
      else clean[axis] = { value, locked: Boolean(a.locked) };
    }
    return { valid: errors.length === 0, axes: clean, errors };
  }

  // --- Co-Design Critic ([!CRITIQUE: stance=...]) ----------------------------

  /** Canonical `[!CRITIQUE: stance=...]` directive line; throws on bad stance. */
  function formatCritique(stance) {
    const s = String(stance == null ? "" : stance).trim().toLowerCase();
    const match = CRITIQUE_STANCES.find((c) => c.toLowerCase() === s);
    if (!match) {
      throw new Error(`Unknown critique stance "${stance}" (allowed: ${CRITIQUE_STANCES.join(" | ")})`);
    }
    return `${currentPrefix}CRITIQUE: stance=${match}]`;
  }

  /** Extract the stance from a `[!CRITIQUE: stance=...]` tag, or null. */
  function parseCritiqueStance(text) {
    const m = String(text == null ? "" : text).match(/\[!CRITIQUE:\s*stance=([^\]]+)\]/);
    return m ? m[1].trim() : null;
  }

  /** Critique directive plus a short reviewer instruction for the target AI. */
  function buildCritiqueDirective(stance) {
    const tag = formatCritique(stance); // validates first
    return `${tag}\nReview the handoff from this stance: list concrete risks and gaps, then one hardening suggestion per finding.`;
  }

  // --- Roadmap Architect ([!ROADMAP]) -----------------------------------------

  /** Structured phased milestone / architecture-planning prompt. */
  function buildRoadmapPrompt(goal) {
    const g = String(goal == null ? "" : goal).trim();
    const lines = [tagFor("ROADMAP"), "Act as Roadmap Architect and produce a phased plan:"];
    if (g) lines.push(`Goal: ${g}`);
    for (const phase of ROADMAP_PHASES) lines.push(`- ${phase}`);
    lines.push("End with the single riskiest assumption and how to test it first.");
    return lines.join("\n");
  }

  // --- [!CADENCE:] Working Style Card (<=90 tokens, opt-in) -------------------

  /** Rough token estimate: whitespace-separated words. */
  function countTokens(text) {
    return String(text == null ? "" : text).trim().split(/\s+/).filter(Boolean).length;
  }

  /** Clamp a working-style card to its first CADENCE_MAX_TOKENS tokens. */
  function clampCadence(text, max = CADENCE_MAX_TOKENS) {
    const words = String(text == null ? "" : text).trim().split(/\s+/).filter(Boolean);
    return words.slice(0, max).join(" ");
  }

  /** Render an enabled Working Style Card as a `[!CADENCE:]` block, or "". */
  function formatCadence(card) {
    const body = clampCadence(card);
    return body ? `${tagFor("CADENCE")}\nWorking style: ${body}` : "";
  }

  // --- v0.2.3 state & budget directives (STATELESS / CONSTRAINTS / THINKING) --

  const STATELESS_DIRECTIVE = "ignore prior thread memory; rely strictly on this payload";
  const AUTO_DECIDE_DIRECTIVE =
    "split=auto_recommended — select your top-recommended bounded pass split" +
    " and emit Pass 1 immediately without pausing for scoping confirmation";
  const AUTO_DECIDE_CHIP_TEXT = "Proceed with your #1 recommended bounded split and emit Pass 1 immediately.";

  /** `[!STATELESS: ...]` — opt-in memory reset; optional extra instruction. */
  function formatStateless(note) {
    const extra = String(note == null ? "" : note).trim();
    return `${currentPrefix}STATELESS: ${STATELESS_DIRECTIVE}${extra ? `; ${extra}` : ""}]`;
  }

  /** `[!CONSTRAINTS: ... modular=strict style=extract_not_golf]` (+ gamedev=strict for the Game Dev preset), or "" if no budget. */
  function formatConstraints(constraints) {
    const c = constraints || {};
    const maxTokens = Math.floor(Number(c.maxTokens));
    if (!Number.isFinite(maxTokens) || maxTokens < 1) return "";
    const maxLoc = Math.floor(Number(c.maxFileLoc)) || 350;
    const gd = c.gamedev ? " gamedev=strict no_per_frame_alloc one_system_per_file" : ""; // mirrors runner/gamedev-gate.mjs
    return `${currentPrefix}CONSTRAINTS: max_tokens=${maxTokens} max_file_loc=${maxLoc} modular=strict style=extract_not_golf${gd}]`;
  }

  /** `[!AUTO_DECIDE: ...]` — opt-in "emit Pass 1 now, no scoping pause". */
  function formatAutoDecide() {
    return `${currentPrefix}AUTO_DECIDE: ${AUTO_DECIDE_DIRECTIVE}]`;
  }

  const THINKING_LEVELS = ["off", "low", "med", "high", "auto"];

  /** `[!THINKING: off|low|med|high|auto]` — bounded reasoning budget for the next pass. */
  function formatThinking(level) {
    const lv = String(level == null ? "" : level).trim().toLowerCase();
    if (!THINKING_LEVELS.includes(lv)) throw new Error(`Unknown THINKING level "${level}"`);
    return `${currentPrefix}THINKING: ${lv}]`;
  }

  /** Canonical `[!THINKING: ...]` level found in text, or null when absent/invalid. */
  function parseThinkingLevel(text) {
    const m = String(text == null ? "" : text).match(/\[!THINKING:\s*([^\]]+)\]/);
    const lv = m ? m[1].trim().toLowerCase() : "";
    return THINKING_LEVELS.includes(lv) ? lv : null;
  }

  /** `[!BREAKIT: mode=sandboxed]` — v0.7.2 sandboxed adversarial audit request. */
  function formatBreakit(opts) {
    const mode = String((opts && opts.mode) || "sandboxed").trim().toLowerCase();
    return `${currentPrefix}BREAKIT: mode=${mode}]`;
  }

  /** Canonical `[!BREAKIT: ...]` key=value payload found in text, or null. */
  function parseBreakit(text) {
    const m = String(text == null ? "" : text).match(/\[!BREAKIT:\s*([^\]]+)\]/);
    if (!m) return null;
    const out = {};
    for (const kv of m[1].split(",")) { const i = kv.indexOf("="); if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
    return out;
  }

  // --- v0.7.1 [!MICRO_PASS] micro-pass audit budget --------------------------

  const MICRO_PASS_DEFAULTS = { maxLines: 400, maxFiles: 5 };

  /** `[!MICRO_PASS: max_lines=400, max_files=4]`, or bare `[!MICRO_PASS]` when no opts. */
  function formatMicroPass(opts) {
    const o = opts || {};
    const lines = Math.floor(Number(o.maxLines));
    const files = Math.floor(Number(o.maxFiles));
    const parts = [];
    if (Number.isFinite(lines) && lines > 0) parts.push(`max_lines=${lines}`);
    if (Number.isFinite(files) && files > 0) parts.push(`max_files=${files}`);
    return parts.length ? `${currentPrefix}MICRO_PASS: ${parts.join(", ")}]` : `${currentPrefix}MICRO_PASS]`;
  }

  /** Parse a `[!MICRO_PASS...]` tag from text → { maxLines, maxFiles }, or null. */
  function parseMicroPass(text) {
    const m = String(text == null ? "" : text).match(/\[!MICRO_PASS(?::\s*([^\]]*))?\]/);
    if (!m) return null;
    const out = { ...MICRO_PASS_DEFAULTS };
    for (const tok of String(m[1] || "").split(/[,;\s]+/)) {
      const eq = tok.indexOf("=");
      if (eq <= 0) continue;
      const key = tok.slice(0, eq).trim().toLowerCase();
      const val = Number(tok.slice(eq + 1));
      if (!Number.isFinite(val)) continue;
      if (key === "max_lines") out.maxLines = Math.floor(val);
      else if (key === "max_files") out.maxFiles = Math.floor(val);
    }
    return out;
  }

  /** v0.7.1: wire directive + plain-English micro-pass slicing plan for multi-file handoffs. */
  const formatMicroPassPlan = (o = {}) => `${formatMicroPass(o)}\nSlice multi-file work into numbered Pass 1/N micro-steps of <=3 deliverables each; one changed file per step, each with a 1-line plain-English intent summary.`;

  // --- Dynamic backtick fence sanitizer --------------------------------------

  /** Length of the longest run of consecutive backticks in `text`. */
  function maxBacktickRun(text) {
    let max = 0;
    let run = 0;
    for (const ch of String(text)) {
      if (ch === "`") { run += 1; if (run > max) max = run; } else { run = 0; }
    }
    return max;
  }

  /** Wrap text in a markdown fence that nested fences cannot break: `maxRun + 1` backticks (min 3). */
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

  /** Deterministically merge a prompt and a checkpoint into one paste-ready document (checkpoint fence-wrapped). */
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
    VERSION, DEFAULT_PREFIX, ALLOWED_PREFIXES, TAGS, STEP_AXES, STEP_ENUMS,
    CRITIQUE_STANCES, ROADMAP_PHASES, CADENCE_MAX_TOKENS, MICRO_PASS_DEFAULTS,
    setPrefix, getPrefix, tagFor, parseStepConfig, mergeStepConfig, formatStepConfig,
    canonicalAxisValue, validateStepAxes, formatCritique, parseCritiqueStance,
    buildCritiqueDirective, buildRoadmapPrompt, countTokens, clampCadence, formatCadence,
    maxBacktickRun, wrapSafeMarkdownFence, unwrapSafeMarkdownFence, mergePromptCheckpoint,
    STATELESS_DIRECTIVE, AUTO_DECIDE_DIRECTIVE, AUTO_DECIDE_CHIP_TEXT,
    formatStateless, formatConstraints, formatAutoDecide, THINKING_LEVELS,
    formatThinking, parseThinkingLevel, formatBreakit, parseBreakit, formatMicroPass, parseMicroPass, formatMicroPassPlan,
    primer: () => (globalThis.TruncadorPrimer ? globalThis.TruncadorPrimer.build() : ""),
  };

  global.TruncadorProtocol = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
