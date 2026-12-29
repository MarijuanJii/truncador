/**
 * Truncador — Architect Protocol Primer (extension/protocol-primer.js)
 *
 * v0.6.0-dev: the single catalog of every wire directive the Truncador
 * protocol understands, plus a builder that renders it as one paste-ready
 * primer an Architect agent can load before steering a run. Directive tokens
 * are ALWAYS English on the wire; this file documents them, never localizes
 * them. Loaded by popup.html after protocol.js; consumed via
 * TruncadorProtocol.primer() when present.
 */
(function () {
  "use strict";

  /**
   * Directive catalog: token → one-line purpose + hard facts an Architect
   * must not violate. Order is the order the primer renders them in.
   */
  const CATALOG = [
    {
      token: "[!STEP_CONFIG]",
      detail: "Sets the persona/mod/depth axes for one step (enum values are "
        + "case-insensitive). An optional perms=\"...\" attribute may only NARROW "
        + "the capability envelope monotonically — never widen it. Documented "
        + "here ahead of a parser landing; do not emit perms= yet.",
    },
    {
      token: "[!CONSTRAINTS:]",
      detail: "Colon-form hard rules for the next pass (bullets after the tag). "
        + "Constraints outrank style: a model may rephrase them but never drop one.",
    },
    {
      token: "[!THINKING:]",
      detail: "Bounded reasoning budget for the next pass; level is one of "
        + "off|low|med|high|auto. Parsed by protocol.js parseThinkingLevel.",
    },
    {
      token: "[!CHECKPOINT]",
      detail: "Introduces a checkpoint payload block (name, depth, +/-/! delta "
        + "sections). mergePromptCheckpoint fence-wraps it so nested code blocks "
        + "survive the paste.",
    },
    {
      token: "[!GRAND_CHECKPOINT]",
      detail: "Reserved roll-up marker: a merged hierarchy of every saved "
        + "checkpoint, grouped per project. Document-only in v0.6.0-dev — no "
        + "parser exists; the popup Grand Ledger renders the same shape as text.",
    },
    {
      token: "[!LEASE]",
      detail: "Runner write-lease request (runner/lease-manager.mjs). Scope is a "
        + "glob or exact path; TTL defaults to 15 min and clamps into [1 s, 1 h]; "
        + "expiry is lazy (swept on access). Overlapping scopes held by another "
        + "node answer 409 LEASE_CONFLICT with the active owner's metadata.",
    },
    {
      token: "[!SAY]",
      detail: "Voice utterance directive parsed by voice-director.js; bare token "
        + "allowed, payload capped at 4000 chars — one utterance, never a transcript.",
    },
    {
      token: "[!ASK_VOICE]",
      detail: "Voice question directive (same parser as [!SAY]); counts toward the "
        + "caller's ask budget instead of being spoken verbatim.",
    },
    {
      token: "[!CADENCE:]",
      detail: "Working-style card, clamped to 90 tokens (CADENCE_MAX_TOKENS). "
        + "formatCadence renders it as the tag line followed by "
        + "\"Working style: <body>\" — keep it terse; it rides every prompt.",
    },
    {
      token: "max_parallel=N",
      detail: "Hard cap on simultaneously running subagents, computed by "
        + "scripts/tune.mjs computeMaxParallelSubagents from VRAM + active "
        + "sidecar nodes. The parent must never dispatch more than N children "
        + "at once; the rest wait for a free slot.",
    },
    {
      token: "subagent_checklist",
      detail: "Batch protocol for parallel runs: dispatch in batches of at most "
        + "max_parallel, every child reports progress as checklist i/N..N/N, and "
        + "a timed-out or failed child marks the batch RETRY_REQUIRED — never a "
        + "parent completion.",
    },
    {
      token: "[!SHIFT_ROLE]",
      detail: "Role demotion directive (runner/capability-envelope.mjs): drops an "
        + "Architect to Workhorse and removes the web+shell capabilities. Narrowing "
        + "only — a shifted role can never regain them mid-run.",
    },
    {
      token: "[!STAGE_HANDOFF]...[/STAGE_HANDOFF]",
      detail: "Stages a raw handoff payload (output-guard.js extractStageHandoffs). "
        + "An unclosed opening marker still stages to end-of-text; nested fences "
        + "travel verbatim inside the block.",
    },
    {
      token: "[!API_LOCK]",
      detail: "Contract lock (runner/contract-guard.mjs): marks a directive as "
        + "locked in .truncador/contracts.json — renaming or repurposing it breaks "
        + "the contract guard.",
    },
    {
      token: "[!ARCHITECT_NOTE]",
      detail: "Durable lesson line in the architect archive (runner/architect-memory."
        + "mjs, ~/.config/truncador/architect-archive.jsonl at 0600). Weights live in "
        + "[0.15, 1.00]: repeats reinforce +0.25, ten clean passes decay −0.05. Recall "
        + "is BM25+tag+weight+recency inside strategicBudgetTokens (default 1,200).",
    },
    {
      token: "[!LESSON_OVERRIDE]",
      detail: "Bidirectional weight lift/drop for one archived lesson or contrastive "
        + "potential id (delta −0.20 by default). Negative deltas demote a stale "
        + "lesson; positive deltas rescue one the decay loop under-valued. Clamped "
        + "like every other weight.",
    },
    {
      token: "[!SUPERSEDES]",
      detail: "Links an updated [!ARCHITECT_NOTE] to the note it replaces; compaction "
        + "folds the superseded line away so recall returns only the canonical lesson. "
        + "Both ids must exist in the archive or the link is ignored.",
    },
    {
      token: "[!POTENTIAL_PATTERN]",
      detail: "Contrastive breakthrough capture (runner/architect-memory.mjs): a "
        + "{ antiPattern, fixPattern } pair carrying the FAIL→PASS root cause, deduped "
        + "by errorSignature. First sighting weighs 0.35–0.45; repeat recovery +0.20; "
        + "cloud-solved/shift-solved rescues earn a boost local models inherit. Recall "
        + "on FAIL #1 returns at most 2 non-overlapping pairs (≤100 tokens).",
    },
    {
      token: "[!RECALL_LOG]",
      detail: "Audit line appended on every architect recall: query text (redacted), "
        + "budget, and returned note ids. Emitted by runner/architect-memory.mjs — "
        + "read-only for agents; never hand-write this token.",
    },
  ];

  /** Render the full primer document. Pure; no DOM, no storage. */
  function build() {
    const lines = [
      "# Truncador Architect Protocol Primer",
      "",
      "Every directive below is a wire token: emit it EXACTLY as written —",
      "English, bracketed, colon where shown. Never translate or restyle a token.",
      "",
    ];
    for (const entry of CATALOG) {
      lines.push(`## ${entry.token}`, entry.detail, "");
    }
    return lines.join("\n");
  }

  const api = { CATALOG, build };
  globalThis.TruncadorPrimer = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
