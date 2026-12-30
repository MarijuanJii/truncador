/**
 * Truncador — v0.6.2 cross-project idea router (runner/cross-notes.mjs)
 *
 * Parses `[!CROSS_NOTE: project="...", bucket="fix|next|polish", tags="...", note="..."]`
 * out of run transcripts, dedups against the Architect archive with a
 * self-contained BM25 pass (score ≥ 0.70 → weight bump +0.15 instead of a
 * duplicate entry) and keeps each project's buckets sorted fix → next → polish
 * so switching target projects surfaces the most urgent idea first.
 *
 * architect-memory.mjs owns persistence; this module is pure parsing/routing
 * logic plus an injectable `memory` seam (appendNote / recall / override).
 */

export const CROSS_NOTE_RE = /\[!CROSS_NOTE:\s*([^\]]+)\]/gi;
export const BUCKETS = ["fix", "next", "polish"]; // urgency order
export const BM25_DEDUP_THRESHOLD = 0.7;
export const DEDUP_WEIGHT_DELTA = 0.15;

const FIELD_RE = /(\w+)\s*=\s*"((?:[^"\\]|\\.)*)"/g;
const DIRECTIVE_RE = /\[![^\]]*\]/g; // [!CROSS_NOTE], [!STEP_CONFIG], … — never trusted prose
const SHELL_CALL_RE = /(`[^`]*`|\$\([^)]*\)|\|\||&&|>[&]?\s*\S+|\b(?:rm|curl|wget|sudo|chmod|sh|bash|python\d?|node|eval)\s+-[^\n]*)/gi;

/** v0.6.2 Vector C: strip [!…] directives + shell invocations from remote note text. */
export function sanitizeRemoteText(text) {
  return String(text || "").replace(DIRECTIVE_RE, " ").replace(SHELL_CALL_RE, " ").replace(/\s+/g, " ").trim();
}

/** Extract every CROSS_NOTE field map from a transcript chunk (scope optional). */
export function parseCrossNotes(text) {
  const out = [];
  const src = String(text || "");
  for (const m of src.matchAll(CROSS_NOTE_RE)) {
    const fields = {};
    for (const f of m[1].matchAll(FIELD_RE)) fields[f[1].toLowerCase()] = f[2].replace(/\\(["\\])/g, "$1");
    if (!fields.note) continue; // a cross-note without a note body is noise
    const scope = String(fields.scope || "").trim().slice(0, 32);
    out.push({ project: String(fields.project || "").trim(), bucket: BUCKETS.includes(fields.bucket) ? fields.bucket : "next", tags: String(fields.tags || "").split(",").map((t) => t.trim()).filter(Boolean), ...(scope ? { scope } : {}), note: String(fields.note).trim() });
  }
  return out;
}

/** Tiny tokenizer shared by the dedup scorer (lowercase word tokens ≥ 2 chars). */
export function tokenize(text) {
  return String(text || "").toLowerCase().match(/[a-z0-9]{2,}/g) || [];
}

/**
 * BM25 score of `query` against a document — self-contained so cross-notes
 * never depends on architect-memory's private scorer. k1/b match the archive.
 */
export function bm25Score(queryTokens, docTokens, avgDl = 10, corpusSize = 1) {
  const k1 = 1.2; const b = 0.75;
  const dl = docTokens.length || 1;
  const tf = new Map();
  for (const t of queryTokens) if (docTokens.includes(t)) tf.set(t, (tf.get(t) || 0) + 1);
  let score = 0;
  for (const [term, n] of tf) {
    const df = docTokens.filter((t) => t === term).length; // per-doc freq proxy
    const idf = Math.max(0, Math.log(1 + (corpusSize - df + 0.5) / (df + 0.5))); // clamp: df can exceed corpusSize
    score += idf * ((n * (k1 + 1)) / (n + k1 * (1 - b + b * (dl / avgDl))));
  }
  return score;
}

/** Normalize a raw BM25 score against its self-ceiling (see routeCrossNote) so
 *  identical text scores ~1.0 and the 0.70 dedup threshold stays meaningful
 *  regardless of corpus size or note length. */
export function normalizeScore(raw, ceiling = 1) {
  return Math.max(0, Math.min(1, raw / (ceiling || 1)));
}

/** Sort notes fix → next → polish, stable within a bucket. */
export function sortBuckets(notes) {
  const rank = new Map(BUCKETS.map((b, i) => [b, i]));
  return notes.slice().sort((a, b) => (rank.get(a.bucket) ?? 9) - (rank.get(b.bucket) ?? 9));
}

/**
 * Route one parsed cross-note. Deps: `memory` = { recall(q), appendNote(t,m), override(id,d) },
 * `remote` = true for untrusted federation transcripts (v0.6.2 Vector C: sanitize + fence).
 * Returns { action: "deduped"|"stored"|"dropped", note, matchId?, similarity? }.
 */
export function routeCrossNote(cross, deps = {}) {
  const memory = deps.memory || {};
  const remote = !!(deps.remote || cross.remote); // untrusted spoke source → sanitize first
  const noteText = remote ? sanitizeRemoteText(cross.note) : String(cross.note || "");
  if (remote && !noteText) return { action: "dropped", note: cross, similarity: 0 };
  const corpus = (memory.recall ? memory.recall(noteText) : []) || [];
  const nDocs = Math.max(1, corpus.length);
  const avgDl = (corpus.length ? corpus.reduce((s, n) => s + tokenize(n.text || "").length, 0) / corpus.length : 10) || 10;
  const qTokens = tokenize(noteText);
  // Self-ceiling: the query scored against a document of its own tokens — an
  // identical archive note then scores exactly 1.0 (normalizeScore divides by it).
  const ceiling = bm25Score(qTokens, qTokens, avgDl, nDocs) || 1;
  let best = null;
  for (const n of corpus) {
    const sim = normalizeScore(bm25Score(qTokens, tokenize(n.text || ""), avgDl, nDocs), ceiling);
    if (!best || sim > best.similarity) best = { id: n.id, similarity: sim };
  }
  if (best && best.similarity >= BM25_DEDUP_THRESHOLD && memory.override) {
    memory.override(best.id, DEDUP_WEIGHT_DELTA); // reinforce, never duplicate
    return { action: "deduped", note: cross, matchId: best.id, similarity: best.similarity };
  }
  if (memory.appendNote) {
    memory.appendNote(`[CROSS_NOTE→${cross.project}] ${noteText}`, { bucket: cross.bucket, tags: cross.tags.join(","), source: "cross-note-router", scope: cross.scope || "", remote });
  }
  return { action: "stored", note: cross, similarity: best ? best.similarity : 0 };
}

/** Route a whole transcript; `deps.remote: true` marks it as federation input. */
export function routeTranscript(text, deps = {}) {
  const parsed = parseCrossNotes(text);
  const results = parsed.map((c) => routeCrossNote(c, deps));
  return sortBuckets(results.map((r, i) => ({ ...r, bucket: r.note.bucket, index: i })));
}
