/**
 * Truncador — Sentinel QA gate (runner/sentinel-gate.mjs)
 * v0.2.2 Pass 2: Verifier → Sentinel → Architect pipeline for every QA step.
 *   Verifier  = runs the step command via the injected exec (no DOM, no deps).
 *   Sentinel  = summarizes PASS or a surgical FAIL receipt ≤180 tokens, redacted
 *               through TruncadorRedactor so secrets never leave the machine.
 *               v0.7.0: receipts also carry the exit code and a redacted
 *               file.ext:LINE execution trace ({antiPattern, fixPattern}) so the
 *               retry turn knows exactly where the run broke.
 *   Architect = 2-Turn Escalation breaker: the same stepId+diffSignature failing
 *               twice consecutively halts the run with ESCALATION_REQUIRED.
 * Zero runtime dependencies; exec is injected so tests stay hermetic.
 */

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

export const ESCALATION_THRESHOLD = 2; // 2-Turn Escalation breaker
export const FAIL_RECEIPT_MAX_TOKENS = 180;
export const CHARS_PER_TOKEN = 4; // cheap upper-bound estimate (same family as chunker.js)
const FAIL_LINE = /fail|error|not ok|✖|assert|exception/i;
const TRACE_RE = /([\/A-Za-z0-9_@~+-]+\.[A-Za-z]{1,10}):(\d{1,7})/; // file.ext:LINE references in failing output

/** Cheap token estimate: ceil(chars / 4). */
export function estimateTokens(text) {
  return Math.ceil(String(text == null ? "" : text).length / CHARS_PER_TOKEN);
}

/** v0.7.0 execution-trace recall input: unique redacted file.ext:LINE refs in failing lines (≤3). */
export function extractFailTrace(output, limit = 3) {
  const lines = String(output == null ? "" : output).split("\n").filter((l) => FAIL_LINE.test(l));
  const seen = new Set();
  const trace = [];
  for (const rawLine of lines) {
    const m = TRACE_RE.exec(rawLine);
    if (!m) continue;
    const key = `${m[1]}:${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    trace.push({ file: redactor.redactString(m[1]), line: Number(m[2]),
      antiPattern: redactor.redactString(rawLine.trim().slice(0, 96)), fixPattern: null });
    if (trace.length >= limit) break;
  }
  return trace;
}

/** v0.7.0: fill trace fixPattern from recalled rescues — token overlap ≥50%, strongest weight wins. */
function attachFixes(trace, fixes) {
  const norm = (s) => new Set(String(s || "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 2));
  for (const t of trace) {
    const tt = norm(t.antiPattern);
    let best = null;
    for (const f of fixes) {
      if (!f || !f.fixPattern) continue;
      const ft = norm(f.antiPattern);
      const shared = [...tt].filter((w) => ft.has(w)).length;
      if (shared / Math.max(1, Math.min(tt.size, ft.size)) >= 0.5 && (!best || Number(f.weight) > Number(best.weight))) best = f;
    }
    if (best) t.fixPattern = String(best.fixPattern).slice(0, 96);
  }
}

/**
 * Surgical FAIL receipt: only the failing lines (or the head when nothing matches),
 * redacted and hard-capped at ≤180 tokens. v0.7.0 adds an optional third arg
 * `{ code, fixes }`: the exit code joins the header and recalled rescue pairs fill
 * each trace entry's fixPattern. Pure; 2-arg calls stay backward compatible.
 * @returns {{ receipt: string, tokens: number, truncated: boolean, code: number|null, trace: Array }}
 */
export function buildFailReceipt(stepId, output, detail = {}) {
  const d = detail && typeof detail === "object" ? detail : {};
  const code = Number.isFinite(d.code) ? Math.trunc(d.code) : null;
  const lines = String(output == null ? "" : output).split("\n").map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => FAIL_LINE.test(l));
  let body = (bad.length ? bad : lines).slice(0, 12).join("\n");
  const trace = extractFailTrace(output);
  if (Array.isArray(d.fixes) && d.fixes.length) attachFixes(trace, d.fixes);
  let text = `[FAIL] ${stepId}${code === null ? "" : ` exit=${code}`}\n${body}`;
  if (trace.length) text += `\n${trace.map((t) => `trace: ${t.file}:${t.line} anti="${t.antiPattern}" fix="${t.fixPattern || "recall"}"`).join("\n")}`;
  const maxChars = FAIL_RECEIPT_MAX_TOKENS * CHARS_PER_TOKEN;
  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars);
  const redacted = redactor.redactString(text);
  // Hard cap again after redaction: [REDACTED] markers can lengthen the text.
  const receipt = estimateTokens(redacted) > FAIL_RECEIPT_MAX_TOKENS ? redacted.slice(0, maxChars) : redacted;
  return { receipt, tokens: estimateTokens(receipt), truncated, code, trace };
}

// --- v0.7.1 human-audit diff budget ----------------------------------------------------------

export const DEFAULT_MAX_DIFF_LINES = 400; // TRUNCADOR_MAX_DIFF_LINES; 0 disables the gate
export const DEFAULT_MAX_DIFF_FILES = 5;

/** Resolve budgets from an env-like object (tests inject their own). */
export function diffBudgetFromEnv(env = process.env) {
  const lines = Number(env.TRUNCADOR_MAX_DIFF_LINES);
  const files = Number(env.TRUNCADOR_MAX_DIFF_FILES);
  return {
    maxDiffLines: Number.isFinite(lines) && lines >= 0 ? Math.floor(lines) : DEFAULT_MAX_DIFF_LINES,
    maxDiffFiles: Number.isFinite(files) && files > 0 ? Math.floor(files) : DEFAULT_MAX_DIFF_FILES,
  };
}

/**
 * v0.7.1 human-audit budget gate: when a diff outgrows one audit pass, return a
 * structured DIFF_BUDGET_EXCEEDED warning with exact added/deleted counts and a
 * [!MICRO_PASS] split plan. maxDiffLines=0 disables the gate. Pure; null = within budget.
 */
export function checkDiffBudget(critique, budget = diffBudgetFromEnv()) {
  const c = critique || {};
  const added = Number(c.added) || 0;
  const removed = Number(c.removed) || 0;
  const fileCount = Number(c.fileCount) || 0;
  const maxLines = Math.floor(Number(budget && budget.maxDiffLines));
  if (!(maxLines > 0)) return null; // 0 or garbage disables the budget gate
  const maxFiles = Math.floor(Number(budget && budget.maxDiffFiles)) > 0 ? Math.floor(Number(budget.maxDiffFiles)) : DEFAULT_MAX_DIFF_FILES;
  const changed = added + removed;
  if (changed <= maxLines && fileCount <= maxFiles) return null;
  const passes = Math.max(1, Math.ceil(changed / maxLines), Math.ceil(fileCount / maxFiles));
  return {
    type: "DIFF_BUDGET_EXCEEDED", added, removed, changedLines: changed, fileCount,
    maxDiffLines: maxLines, maxDiffFiles: maxFiles, recommendedPasses: passes,
    recommendation: `Split into ${passes} [!MICRO_PASS] micro-pass(es) of <=${maxLines} changed lines / <=${maxFiles} files each; audit one pass per turn.`,
  };
}

/**
 * Create a gate. `exec(command)` must resolve to { code, stdout, stderr } and is
 * the only side-effecting seam; `onEvent(event)` receives pipeline telemetry.
 */
export function createGate({ exec, onEvent = () => {}, threshold = ESCALATION_THRESHOLD } = {}) {
  if (typeof exec !== "function") throw new Error("sentinel-gate: exec(command) is required");
  const fails = new Map(); // `${stepId}|${diffSignature}` → consecutive fail count

  /** Run one QA step through Verifier → Sentinel → Architect. */
  async function runStep(step) {
    const { stepId, diffSignature = "", command } = step || {};
    const key = `${stepId}|${diffSignature}`;
    let result;
    try {
      result = (await exec(command)) || {};
    } catch (err) {
      result = { code: 1, stdout: "", stderr: String((err && err.message) || err) };
    }
    const code = Number.isFinite(result.code) ? result.code : 1;
    onEvent({ type: "verifier", stepId, code });

    if (code === 0) { // Verifier passed → Sentinel PASS summary, breaker resets
      fails.delete(key);
      const receipt = `[PASS] ${stepId}`;
      onEvent({ type: "sentinel", stepId, status: "PASS" });
      onEvent({ type: "architect", stepId, status: "CONTINUE" });
      return { status: "PASS", stepId, receipt, consecutive: 0 };
    }

    // Verifier failed → Sentinel surgical receipt → Architect decides.
    const count = (fails.get(key) || 0) + 1;
    fails.set(key, count);
    const { receipt, tokens, truncated, trace } = buildFailReceipt(stepId, `${result.stdout}\n${result.stderr}`, { code });
    onEvent({ type: "sentinel", stepId, status: "FAIL", consecutive: count, tokens, truncated, exitCode: code, trace });
    if (count >= threshold) { // 2-Turn Escalation breaker: halt the run
      onEvent({ type: "architect", stepId, status: "ESCALATION_REQUIRED" });
      return { status: "ESCALATION_REQUIRED", stepId, receipt, tokens, truncated, consecutive: count, exitCode: code, trace };
    }
    onEvent({ type: "architect", stepId, status: "RETRY_ALLOWED" });
    return { status: "FAIL", stepId, receipt, tokens, truncated, consecutive: count, exitCode: code, trace };
  }

  return { runStep, fails, reset() { fails.clear(); } };
}
