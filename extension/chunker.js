/**
 * Truncador — chunked send splitter (chunker.js)
 *
 * Zero-dependency, dual-environment module (browser global + Node export).
 * Splits payloads that exceed a hardware token budget into labeled
 * [CHUNK i/N] pieces with two delivery modes: "manual" (step through one
 * chunk at a time) and "auto" (sequenced sends with a delay between each,
 * plus a cancel hook the emergency kill switch can flip). Token estimate is
 * deliberately cheap and consistent everywhere: Math.ceil(length / 3.6).
 */

(function (global) {
  "use strict";

  const CHARS_PER_TOKEN = 3.6;
  const DEFAULT_AUTO_DELAY_MS = 1500;
  const LABEL_RESERVE_TOKENS = 8; // slack for the "[CHUNK i/N]" header line
  const MODES = ["manual", "auto"];

  /** Cheap token estimate shared with popup budget checks. */
  function estimateTokens(text) {
    return Math.ceil(String(text == null ? "" : text).length / CHARS_PER_TOKEN);
  }

  /** True when `text` already fits the hardware budget in one shot. */
  function fitsBudget(text, maxTokens) {
    return estimateTokens(text) <= maxTokens;
  }

  /** "[CHUNK i/N]" — final piece is marked FINAL so the AI knows to stop. */
  function chunkLabel(index, total) {
    return `[CHUNK ${index}/${total}${index === total ? " FINAL" : ""}]`;
  }

  /**
   * Greedy word-wrap split of `text` into pieces whose labeled form stays
   * within maxTokens estimated tokens. Text that already fits returns a
   * single unwrapped chunk. A single oversized word is hard-split on
   * character boundaries so no chunk can exceed the budget.
   * @param {string} text
   * @param {number} maxTokens hardware token budget (e.g. 1800 Pascal / 4096 4070 Ti)
   * @param {"manual"|"auto"} [mode] delivery mode, recorded on the result
   */
  function split(text, maxTokens, mode) {
    const body = String(text == null ? "" : text);
    const delivery = MODES.includes(mode) ? mode : "manual";
    const budget = Math.max(1, Math.floor(Number(maxTokens) || 0));
    const estimate = estimateTokens(body);
    if (!body.trim()) return { chunks: [], count: 0, mode: delivery, estimate };
    if (estimate <= budget) {
      return { chunks: [{ index: 1, total: 1, label: "", text: body }], count: 1, mode: delivery, estimate };
    }

    const maxChars = Math.max(1, Math.floor((budget - LABEL_RESERVE_TOKENS) * CHARS_PER_TOKEN));
    const bodies = [];
    let current = "";
    for (const token of body.split(/(\s+)/)) {
      if (!token) continue;
      if ((current + token).length <= maxChars) {
        current += token;
        continue;
      }
      if (current.trim()) bodies.push(current);
      current = "";
      let rest = token;
      while (rest.length > maxChars) {
        bodies.push(rest.slice(0, maxChars));
        rest = rest.slice(maxChars);
      }
      current = rest;
    }
    if (current.trim()) bodies.push(current);

    const total = bodies.length;
    const chunks = bodies.map((piece, i) => {
      const label = chunkLabel(i + 1, total);
      return { index: i + 1, total, label, text: `${label}\n${piece}` };
    });
    return { chunks, count: total, mode: delivery, estimate };
  }

  /** Cancellation token shared with the kill switch; flip `cancelled`. */
  function createCancelSignal() {
    return { cancelled: false, cancel() { this.cancelled = true; } };
  }

  /**
   * Sequence chunk sends with `delayMs` between each. `sendChunk(chunk)` may
   * return a promise; rejection propagates. When `signal.cancelled` flips
   * (kill switch) sequencing stops before the next send and resolves with
   * { sent, cancelled: true, total }.
   */
  function runAutoSequence(chunks, sendChunk, options) {
    const opts = options || {};
    const delayMs = Number.isFinite(opts.delayMs) ? opts.delayMs : DEFAULT_AUTO_DELAY_MS;
    const signal = opts.signal || createCancelSignal();
    let sent = 0;
    const done = () => ({ sent, cancelled: Boolean(signal.cancelled), total: chunks.length });

    return new Promise((resolve, reject) => {
      const step = (i) => {
        if (signal.cancelled || i >= chunks.length) {
          resolve(done());
          return;
        }
        Promise.resolve()
          .then(() => sendChunk(chunks[i]))
          .then(() => {
            sent += 1;
            if (signal.cancelled || i + 1 >= chunks.length) resolve(done());
            else setTimeout(() => step(i + 1), delayMs);
          }, reject);
      };
      step(0);
    });
  }

  const api = {
    CHARS_PER_TOKEN,
    DEFAULT_AUTO_DELAY_MS,
    MODES,
    estimateTokens,
    fitsBudget,
    chunkLabel,
    split,
    createCancelSignal,
    runAutoSequence,
  };

  // Expose for popup <script>, worker importScripts(), and Node tests.
  global.TruncadorChunker = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
