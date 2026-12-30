/**
 * Truncador — v0.6.2 memory core (runner/memory-core.mjs)
 *
 * Pure, persistence-free helpers extracted from architect-memory.mjs so the
 * archive factory stays under the 350-LOC ceiling while gaining the v0.6.2
 * memory upgrades: sub-facet `scope`, Ebbinghaus decay and remote-spoke caps.
 * Zero npm deps; no filesystem access here (foldRecords is pure).
 */

export const WEIGHT_MIN = 0.15;
export const WEIGHT_MAX = 1.0;
export const BM25_K1 = 1.5;
export const BM25_B = 0.75;
export const RECENCY_HALF_LIFE_DAYS = 30;
export const EBBINGHAUS_DECAY = 0.97; // ×0.97 per 7-day window without a reference
export const EBBINGHAUS_WINDOW_DAYS = 7;
export const SENTINEL_BOOST_DELTA = 0.15; // recalled during a Sentinel PASS → reinforced
export const REMOTE_SPOKE_MAX_WEIGHT = 0.35; // unverified federation notes never weigh more

/** Clamp a lesson weight into [WEIGHT_MIN, WEIGHT_MAX]. */
export function clampWeight(w) {
  const n = Number(w);
  if (!Number.isFinite(n)) return WEIGHT_MIN;
  return Math.min(WEIGHT_MAX, Math.max(WEIGHT_MIN, n));
}

/** Rough token estimate (~4 chars/token) — budgeting, not billing. */
export function estTokens(text) {
  return Math.ceil(String(text || "").length / 4);
}

/** Lowercase alphanumeric word tokens (len ≥ 2) for BM25 scoring. */
export function tokenize(text) {
  return String(text || "").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
}

/** Fold update records into live notes: returns [{id, at, tags, text, weight, scope, remote, lastRef}]. */
export function foldRecords(records) {
  const byId = new Map();
  for (const r of records) {
    if (!r || typeof r !== "object") continue;
    if (r.kind === "update") {
      if (r.target === "*") { // clean-pass decay hits every live lesson
        for (const n of byId.values()) n.weight = clampWeight(n.weight + Number(r.addWeight || 0));
        continue;
      }
      const target = byId.get(r.target);
      if (!target) continue;
      if (r.addWeight !== undefined) target.weight = clampWeight(target.weight + Number(r.addWeight));
      if (r.lastRef) target.lastRef = String(r.lastRef); // v0.6.2: reference resets Ebbinghaus decay
      if (r.supersededBy) { target.supersededBy = String(r.supersededBy); target.at = r.at || target.at; }
      continue;
    }
    if (!r.id || r.text === undefined) continue;
    byId.set(String(r.id), { id: String(r.id), at: r.at || "", tags: Array.isArray(r.tags) ? r.tags : [],
      text: String(r.text), weight: clampWeight(r.weight), scope: String(r.scope || ""), remote: !!r.remote,
      lastRef: String(r.lastRef || r.at || "") });
  }
  return [...byId.values()];
}

/** BM25 score of one note against query tokens. */
export function bm25Score(noteTokens, queryTokens, avgLen, docCount, termFreqs) {
  if (!queryTokens.length || !docCount) return 0;
  const len = noteTokens.length || 1;
  let score = 0;
  for (const qt of new Set(queryTokens)) {
    const tf = noteTokens.filter((t) => t === qt).length;
    if (!tf) continue;
    const df = termFreqs.get(qt) || 0;
    const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
    score += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (len / avgLen))));
  }
  return score;
}

/** Recency multiplier: 1.0 for fresh lessons, halving every half-life window. */
export function recencyFactor(at, nowMs) {
  const t = Date.parse(String(at || ""));
  if (!Number.isFinite(t)) return 0.5;
  const days = Math.max(0, (nowMs - t) / 86_400_000);
  return 1 / (1 + days / RECENCY_HALF_LIFE_DAYS);
}

/** v0.6.2 Ebbinghaus: ×0.97 for every full 7-day window since the last reference. */
export function ebbinghausFactor(lastRef, nowMs) {
  const t = Date.parse(String(lastRef || ""));
  if (!Number.isFinite(t)) return 1;
  const windows = Math.floor(Math.max(0, (nowMs - t) / 86_400_000) / EBBINGHAUS_WINDOW_DAYS);
  return Math.pow(EBBINGHAUS_DECAY, windows);
}
