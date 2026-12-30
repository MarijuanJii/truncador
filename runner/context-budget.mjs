/**
 * Truncador — v0.6.2 context engineering kit (runner/context-budget.mjs)
 *
 * Everything that decides HOW MUCH context a step gets and what guardrails
 * ride along with it:
 *   - readChunkLines(): hardware/context-tier scaled chunk size (150 / 250 /
 *     1000+ lines) instead of one global constant.
 *   - envBudgetBlock(): the dynamic [!ENV_BUDGET] prompt block injected into
 *     every run (chunk lines, command output cap, subagent batch cap,
 *     scratchpad externalization, edit patch mode).
 *   - preMortemInvariants() + goalAnchors(): Pre-Mortem Invariants and
 *     U-Curve Goal Anchors prepended to long runs.
 *   - freshContextHandoff(): 60% context-fill trigger for a clean handoff.
 *   - signatureSkeleton(): AST-free signature skeleton (imports/exports/
 *     function heads) so the model sees structure, not bodies.
 *
 * Pure functions only — no fs, no network; the runner injects real numbers.
 */

export const CHUNK_TIERS = { low: 150, mid: 250, high: 1000 }; // lines per read chunk
export const HANDOFF_FILL_RATIO = 0.6; // hand off to fresh context at 60% fill

/** v0.6.2 Threat-Model Gate: one-line invariant injected into every step config. */
export const THREAT_MODEL_GATE = "Threat-model gate: check Auth, Replay, Injection, Origin/SSRF, and Quota/DoS on any new route, webhook, or parser.";

/** Scale read-chunk size by hardware tier and remaining context window. */
export function readChunkLines(tier = "mid", ctxFillRatio = 0) {
  const base = CHUNK_TIERS[tier] ?? CHUNK_TIERS.mid;
  if (ctxFillRatio >= HANDOFF_FILL_RATIO) return Math.round(base / 2); // squeeze before handoff
  if (ctxFillRatio >= 0.4) return Math.round(base * 0.75);
  return base;
}

/** Dynamic [!ENV_BUDGET] block — one source of truth for run-time limits. */
export function envBudgetBlock(opts = {}) {
  const tier = opts.tier || "mid";
  const fill = Number(opts.ctxFillRatio) || 0;
  const lines = readChunkLines(tier, fill);
  return [
    "[!ENV_BUDGET]",
    `readChunkLines=${lines}`,
    `commandOutputCap=${opts.commandOutputCap ?? 4000}`,
    `subagentBatchCap=${opts.subagentBatchCap ?? (tier === "high" ? 2 : 1)}`,
    `scratchpadExternalize=${opts.scratchpadExternalize !== false}`,
    `editPatchMode=${opts.editPatchMode || "unified-diff"}`,
    "[!/ENV_BUDGET]",
  ].join("\n");
}

/** Pre-Mortem Invariants: assume the run already failed; list what must hold.
 * v0.6.2 Threat-Model Gate: the invariant line is always injected first. */
export function preMortemInvariants(invariants = []) {
  const rows = [THREAT_MODEL_GATE, ...(Array.isArray(invariants) ? invariants : []).map((s) => `- ${String(s).slice(0, 160)}`)];
  return ["[!PRE_MORTEM]", "Assume this step already failed. Before acting, verify each invariant still holds:", ...rows.map((r) => (r.startsWith("- ") ? r : `- ${r}`)), "[!/PRE_MORTEM]"].join("\n");
}

/**
 * U-Curve Goal Anchors: re-state the goal at the start (left side of the
 * curve) and mid-run (trough) so long sessions never drift off-target.
 */
export function goalAnchors(goal, phase = "start") {
  const g = String(goal || "").slice(0, 300);
  if (!g) return "";
  const tag = phase === "mid" ? "MID-RUN RE-ANCHOR" : "GOAL ANCHOR";
  return `[!GOAL_ANCHOR:${tag}] ${g} [!/GOAL_ANCHOR]`;
}

/** True when context fill crossed the 60% handoff trigger. */
export function freshContextHandoff(tokensUsed, contextWindow) {
  const used = Number(tokensUsed) || 0;
  const win = Number(contextWindow) || 0;
  if (win <= 0) return false;
  return used / win >= HANDOFF_FILL_RATIO;
}

/**
 * Signature skeleton: keep import/export lines and function/class heads, drop
 * bodies. Regex-based on purpose — the repo has no AST dep budget for this.
 */
export function signatureSkeleton(source) {
  const out = [];
  let inBlockComment = false;
  for (const raw of String(source || "").split("\n")) {
    const line = raw.trim();
    if (inBlockComment) { if (line.includes("*/")) inBlockComment = false; continue; }
    if (line.startsWith("/*")) { if (!line.includes("*/")) inBlockComment = true; continue; }
    if (!line || line.startsWith("//")) continue;
    const isStructure = /^(import|export)\b/.test(line) || /^(async\s+)?(function|class)\s+\w+/.test(line) || /^\w+\s*\([^)]*\)\s*=>/.test(line) || /^(const|let)\s+\w+\s*=\s*(async\s*)?\(|^(const|let)\s+\w+\s*=\s*require\(/.test(line);
    if (isStructure) out.push(line.length > 160 ? `${line.slice(0, 157)}...` : line);
  }
  return out.join("\n");
}
