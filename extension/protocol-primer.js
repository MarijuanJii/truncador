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
