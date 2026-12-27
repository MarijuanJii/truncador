/**
 * Truncador — Sentinel timelapse ledger (runner/timelapse-ledger.mjs)
 * v0.4.5-dev Pass 2: every "Sentinel PASS" commit becomes one frame of a
 * bounded 200-entry rolling timeline — sha, stepId, a redacted summary capped
 * at 80 tokens, an optional spoken `[!SAY]` note and an optional compressed
 * thumbnail ref. Summaries and notes pass through TruncadorRedactor before
 * they are stored, so secrets never land in the timeline. Zero runtime npm
 * dependencies; routes inherit the runner's HMAC auth.
 */

import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam (same as audio-bridge.mjs)

export const TIMELAPSE_MAX_ENTRIES = 200; // bounded rolling timeline — oldest frames evict first
export const TIMELAPSE_SUMMARY_TOKENS = 80; // a summary is a caption, not a commit essay
export const TIMELAPSE_SAY_MAX_CHARS = 500; // spoken notes stay short enough to voice

/** Whitespace-token clip: keeps the first `max` tokens of text (deterministic). */
export function clipTokens(text, max) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  return words.length <= max ? words.join(" ") : words.slice(0, max).join(" ");
}

/** Count whitespace tokens (post-redaction summaries are counted as stored). */
export function countTokens(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Timelapse ledger factory for truncador-runner.mjs: handle(pathname, rawBody,
 * method) → { status, body }. Returns the handler with .entries/.add seams
 * attached so tests and future replay UIs can drive it without HTTP.
 */
export function createTimelapseLedger({ audit = null, onEvent = null } = {}) {
  /** @type {Array<{sha: string, stepId: string, summary: string, say: string|null, thumbnail: string|null, tokens: number, at: number}>} */
  const entries = []; // newest last, capped at TIMELAPSE_MAX_ENTRIES

  function add(payload) {
    const sha = String((payload && payload.sha) || "").trim().slice(0, 64);
    if (!sha) return null; // caller maps null → SHA_REQUIRED
    const summaryRaw = clipTokens((payload && payload.summary) || "", TIMELAPSE_SUMMARY_TOKENS);
    const summary = redactor.redactString(summaryRaw); // secrets never reach the timeline
    const sayRaw = (payload && payload.say) ? String(payload.say).trim().slice(0, TIMELAPSE_SAY_MAX_CHARS) : "";
    const say = sayRaw ? redactor.redactString(sayRaw) : null; // optional [!SAY] spoken note
    const thumbnail = (payload && payload.thumbnail) ? String(payload.thumbnail).trim().slice(0, 300) : null; // compressed thumb ref
    const rec = {
      sha, stepId: String((payload && payload.stepId) || "").trim().slice(0, 120),
      summary, say, thumbnail, tokens: countTokens(summary), at: Date.now(),
    };
    entries.push(rec);
    while (entries.length > TIMELAPSE_MAX_ENTRIES) entries.shift(); // bounded rolling eviction
    return rec;
  }

  const handle = async (pathname, rawBody, method = "POST") => {
    if (method === "GET" && pathname === "/timelapse") {
      return { status: 200, body: { entries: [...entries], count: entries.length, cap: TIMELAPSE_MAX_ENTRIES } };
    }
    if (method === "POST" && pathname === "/timelapse") {
      let payload = {};
      try { payload = JSON.parse(rawBody || "{}"); } catch (err) { return { status: 400, body: { error: "BAD_JSON" } }; }
      const rec = add(payload);
      if (!rec) return { status: 400, body: { error: "SHA_REQUIRED" } };
      if (audit) await audit.append({ type: "timelapse-frame", sha: rec.sha, stepId: rec.stepId, tokens: rec.tokens });
      if (onEvent) onEvent(rec); // SSE broadcast — the deck can replay the timeline live
      return { status: 200, body: { ok: true, entry: rec, count: entries.length } };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  };

  handle.entries = () => [...entries];
  handle.add = add;
  return handle;
}
