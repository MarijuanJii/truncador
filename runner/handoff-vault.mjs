/**
 * Truncador — fence-free handoff vault (runner/handoff-vault.mjs)
 * v0.6.0-dev Pass 1: staged raw handoffs ([!STAGE_HANDOFF] payloads, nested
 * Mermaid/code kept verbatim — no fence surgery) live in RAM only, FIFO-capped
 * at 25 entries. Anything leaving the daemon passes through
 * extension/redactor.js (TruncadorRedactor) and a control-char-stripping
 * sanitizer, so the /deck drawer can show + copy the latest payload safely.
 * `sharedHandoffVault` is the singleton both the signed /handoff routes and
 * the unsigned /deck/handoff projection read from — one vault, two doors.
 * Zero runtime npm dependencies.
 */

import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

/** FIFO ceiling — the 26th stage silently evicts the oldest entry. */
export const HANDOFF_CAP = 25;
/** Hard cap on stored raw text (bytes) so one giant paste cannot eat RAM. */
export const HANDOFF_RAW_CAP = 200_000;
/** Cap on the sanitized text projection served to browsers. */
export const HANDOFF_TEXT_CAP = 16_000;

/** Drop C0/C1 control chars (keep \t \n \r) — browsers never render these raw. */
function stripControl(text) {
  return String(text == null ? "" : text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, "");
}

/**
 * Create an isolated vault. Deps: { cap }. Returns
 * { stage, latest, list, size } — stage() redacts by default and never
 * throws on odd input (everything is coerced to strings first).
 */
export function createHandoffVault({ cap = HANDOFF_CAP } = {}) {
  const limit = Number.isFinite(cap) && cap > 0 ? cap | 0 : HANDOFF_CAP;
  const entries = [];

  /** Stage one raw handoff. Returns { id, label, bytes, redactionCount }. */
  function stage({ label, rawText, redact = true } = {}) {
    let text = String(rawText == null ? "" : rawText).slice(0, HANDOFF_RAW_CAP);
    let redactionCount = 0;
    if (redact) {
      const result = redactor.redact(text);
      text = result.redactedText;
      redactionCount = result.redactionCount | 0;
    }
    const entry = {
      id: randomBytes(8).toString("hex"),
      label: stripControl(label == null ? "handoff" : label).trim().slice(0, 120) || "handoff",
      rawText: text,
      createdAt: new Date().toISOString(),
      bytes: Buffer.byteLength(text),
    };
    entries.push(entry);
    while (entries.length > limit) entries.shift(); // FIFO eviction, oldest first
    return { id: entry.id, label: entry.label, bytes: entry.bytes, redactionCount };
  }

  /** Sanitized latest projection for /handoff/latest + /deck/handoff. */
  function latest() {
    const entry = entries[entries.length - 1];
    if (!entry) return null;
    return {
      id: entry.id, label: entry.label, createdAt: entry.createdAt, bytes: entry.bytes,
      text: stripControl(entry.rawText).slice(0, HANDOFF_TEXT_CAP),
    };
  }

  /** Metadata-only listing (ids/labels/bytes — never raw text). */
  function list() {
    return entries.map((e) => ({ id: e.id, label: e.label, createdAt: e.createdAt, bytes: e.bytes }));
  }

  return { stage, latest, list, size: () => entries.length };
}

/** The process-wide vault shared by the signed routes and the deck drawer. */
export const sharedHandoffVault = createHandoffVault();
