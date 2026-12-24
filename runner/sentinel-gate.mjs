/**
 * Truncador — Sentinel QA gate (runner/sentinel-gate.mjs)
 * v0.2.2 Pass 2: Verifier → Sentinel → Architect pipeline for every QA step.
 *   Verifier  = runs the step command via the injected exec (no DOM, no deps).
 *   Sentinel  = summarizes PASS or a surgical FAIL receipt ≤180 tokens, redacted
 *               through TruncadorRedactor so secrets never leave the machine.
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

/** Cheap token estimate: ceil(chars / 4). */
export function estimateTokens(text) {
  return Math.ceil(String(text == null ? "" : text).length / CHARS_PER_TOKEN);
}

/**
 * Surgical FAIL receipt: only the failing lines (or the head when nothing matches),
 * redacted and hard-capped at ≤180 tokens. Pure.
 * @returns {{ receipt: string, tokens: number, truncated: boolean }}
 */
export function buildFailReceipt(stepId, output) {
  const lines = String(output == null ? "" : output).split("\n").map((l) => l.trim()).filter(Boolean);
  const bad = lines.filter((l) => FAIL_LINE.test(l));
  let body = (bad.length ? bad : lines).slice(0, 12).join("\n");
  const maxChars = FAIL_RECEIPT_MAX_TOKENS * CHARS_PER_TOKEN;
  let text = `[FAIL] ${stepId}\n${body}`;
  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars);
  const redacted = redactor.redactString(text);
  // Hard cap again after redaction: [REDACTED] markers can lengthen the text.
  const receipt = estimateTokens(redacted) > FAIL_RECEIPT_MAX_TOKENS ? redacted.slice(0, maxChars) : redacted;
  return { receipt, tokens: estimateTokens(receipt), truncated };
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
    const { receipt, tokens, truncated } = buildFailReceipt(stepId, `${result.stdout}\n${result.stderr}`);
    onEvent({ type: "sentinel", stepId, status: "FAIL", consecutive: count, tokens, truncated });
    if (count >= threshold) { // 2-Turn Escalation breaker: halt the run
      onEvent({ type: "architect", stepId, status: "ESCALATION_REQUIRED" });
      return { status: "ESCALATION_REQUIRED", stepId, receipt, tokens, truncated, consecutive: count };
    }
    onEvent({ type: "architect", stepId, status: "RETRY_ALLOWED" });
    return { status: "FAIL", stepId, receipt, tokens, truncated, consecutive: count };
  }

  return { runStep, fails, reset() { fails.clear(); } };
}
