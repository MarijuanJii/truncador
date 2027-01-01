/**
 * Truncador — unbounded redacted architect archive (runner/architect-memory.mjs)
 * v0.6.0-dev Pass 2: an append-only JSONL lesson archive at
 * ~/.config/truncador/architect-archive.jsonl (0600, env override). Lessons carry
 * weights in [0.15, 1.00]: repeats reinforce (+0.25), every 10 clean passes decay
 * all live lessons (-0.05), and [!LESSON_OVERRIDE] lifts or demotes one lesson
 * bidirectionally (default -0.20). [!SUPERSEDES] retires an older lesson. Recall
 * is BM25 over note text + tags, re-scored by weight and recency, packed under a
 * token budget (default 1,200; range 1,200–32,000) with a [!RECALL_LOG] prefix.
 * Sleep-time compaction folds updates into canonical lines; playbook promotion writes
 * the strongest lessons to ~/.config/truncador/playbook.md (≤600 tokens). v0.6.0 adds
 * Contrastive Top-2 breakthrough distillation: [!POTENTIAL_PATTERN] { antiPattern,
 * fixPattern } pairs start at 0.35–0.45, repeat recoveries lift +0.20, cloud/shift-solved
 * rescues get a boost, and recall hands back at most 2 non-overlapping potentials
 * (≤100 tokens). Zero runtime npm dependencies.
 * v0.6.2 memory upgrades: optional `scope` sub-facet filters recall pre-BM25,
 * Ebbinghaus decay (×0.97 / 7d unreferenced) with a +0.15 Sentinel-PASS boost,
 * and remote-spoke notes are weight-capped ≤0.35, fenced on recall and never
 * auto-promoted to the playbook (Vector C). v0.7.0 adds recallTrace(): Sentinel
 * FAIL execution traces recall matching {antiPattern, fixPattern} rescues.
 * Pure helpers live in memory-core.mjs.
 */

import { createHash, randomBytes } from "node:crypto";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const ARCHIVE_FILE_DEFAULT = join(homedir(), ".config", "truncador", "architect-archive.jsonl");
export const PLAYBOOK_FILE_DEFAULT = join(homedir(), ".config", "truncador", "playbook.md");
import { WEIGHT_MIN, WEIGHT_MAX, clampWeight, estTokens, tokenize, foldRecords, bm25Score, recencyFactor, ebbinghausFactor, SENTINEL_BOOST_DELTA, REMOTE_SPOKE_MAX_WEIGHT } from "./memory-core.mjs"; // v0.6.2: pure helpers extracted

export { WEIGHT_MIN, WEIGHT_MAX };
export const REINFORCE_DELTA = 0.25; // repeat lesson → stronger memory
export const DECAY_STEP = 0.05; // applied once per CLEAN_PASS_WINDOW clean passes
export const CLEAN_PASS_WINDOW = 10;
export const OVERRIDE_DELTA = -0.2; // [!LESSON_OVERRIDE] default demotion
export const RECALL_BUDGET_MIN = 1_200;
export const RECALL_BUDGET_MAX = 32_000;
export const RECALL_BUDGET_DEFAULT = 1_200;
export const PLAYBOOK_TOKEN_CAP = 600;
export const POTENTIAL_WEIGHT_MIN = 0.35; export const POTENTIAL_WEIGHT_MAX = 0.45; // first-sighting band (hash spreads within)
export const POTENTIAL_RECOVER_DELTA = 0.2; export const POTENTIAL_OVERRIDE_DELTA = -0.2; // repeat recovery / [!LESSON_OVERRIDE]
export const POTENTIAL_DECAY_STEP = DECAY_STEP; export const POTENTIAL_PRUNE_BELOW = 0.15; // −0.05/window; prune under 0.15
export const POTENTIAL_TOP_K = 2; export const POTENTIAL_TOKEN_CAP = 100; // strict FAIL #1 diversity cap
export const CLOUD_BOOST_DELTA = 0.15; // cloud-solved / shift-solved inherit boost for local models
export const CARTRIDGE_EXPORT_MIN_WEIGHT = 0.65; // only verified lessons ship in a cartridge

/** Archive path: TRUNCADOR_ARCHITECT_ARCHIVE override, else the default file. */
export function resolveArchivePath(env = process.env) {
  return String(env.TRUNCADOR_ARCHITECT_ARCHIVE || ARCHIVE_FILE_DEFAULT);
}

/** Playbook path: TRUNCADOR_PLAYBOOK_PATH override, else the default file. */
export function resolvePlaybookPath(env = process.env) {
  return String(env.TRUNCADOR_PLAYBOOK_PATH || PLAYBOOK_FILE_DEFAULT);
}

/** Clamp a potential weight: no floor, so sub-prune weights stay detectable. */
function clampPotential(w) {
  const n = Number(w);
  return Number.isFinite(n) ? Math.min(WEIGHT_MAX, Math.max(0, n)) : POTENTIAL_WEIGHT_MIN;
}

/** Fold potential records into live pairs: [{id, at, tags, antiPattern, fixPattern, …}]. */
export function foldPotentialRecords(records) {
  const byId = new Map();
  for (const r of records) {
    if (!r || typeof r !== "object") continue;
    if (r.kind === "update") { // one record decays lessons and potentials alike
      const targets = r.target === "*" ? [...byId.values()] : [byId.get(String(r.target))].filter(Boolean);
      for (const p of targets) p.weight = clampPotential(p.weight + Number(r.addWeight || 0));
      continue;
    }
    if (r.type !== "potential") continue;
    if (!r.id || !r.antiPattern || !r.fixPattern) continue;
    byId.set(String(r.id), { id: String(r.id), at: r.at || "", tags: Array.isArray(r.tags) ? r.tags : [],
      antiPattern: String(r.antiPattern), fixPattern: String(r.fixPattern), errorSignature: String(r.errorSignature || ""),
      weight: clampPotential(r.weight), solvedBy: String(r.solvedBy || "local"), boosted: !!r.boosted });
  }
  return [...byId.values()].filter((p) => p.weight >= POTENTIAL_PRUNE_BELOW); // prune < 0.15
}

/** Factory. Deps: { env, now, archivePath, playbookPath }. Lesson API + contrastive potentials. */
export function createArchitectMemory(opts = {}) {
  const env = opts.env || process.env;
  const nowImpl = opts.now || (() => new Date().toISOString());
  const archivePath = String(opts.archivePath || resolveArchivePath(env));
  const playbookPath = String(opts.playbookPath || resolvePlaybookPath(env));
  let cleanPasses = 0; // clean-pass counter for the decay window

  function readRecords() {
    try {
      return readFileSync(archivePath, "utf8").split("\n").filter(Boolean)
        .map((line) => { try { return JSON.parse(line); } catch (err) { return null; } })
        .filter(Boolean);
    } catch (err) { return []; } // no archive yet — empty memory, never a crash
  }

  function ensureDir(file) {
    mkdirSync(dirname(file), { recursive: true });
    try { chmodSync(dirname(file), 0o700); } catch (err) { /* best effort */ }
  }

  function appendLine(obj) {
    ensureDir(archivePath);
    appendFileSync(archivePath, JSON.stringify(obj) + "\n", "utf8");
    try { chmodSync(archivePath, 0o600); } catch (err) { /* best effort */ }
  }

  function newId() {
    return `note-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  }

  /** Live (non-superseded) notes, strongest first. */
  function liveNotes() {
    return foldRecords(readRecords()).filter((n) => !n.supersededBy);
  }

  /** Append a lesson. Repeats reinforce; v0.6.2 adds an optional `scope` sub-facet
   * ("relay", "extension", …) and caps unverified remote-spoke notes at ≤ 0.35 (Vector C). */
  function appendNote(text, meta = {}) {
    const body = String(text || "").replace(/\s+/g, " ").trim();
    if (!body) return { ok: false, error: "EMPTY_NOTE" };
    const at = nowImpl();
    const tags = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => String(t).slice(0, 32)).slice(0, 8);
    const scope = String(meta.scope || "").trim().toLowerCase().slice(0, 32);
    const remote = !!meta.remote;
    let weight = clampWeight(meta.weight === undefined ? 0.5 : meta.weight);
    if (remote) weight = Math.min(weight, REMOTE_SPOKE_MAX_WEIGHT); // Vector C cap
    const dup = liveNotes().find((n) => n.text.toLowerCase() === body.toLowerCase());
    if (dup) { // repeat lesson → +0.25 reinforcement, never a second copy
      appendLine({ v: 1, kind: "update", at, target: dup.id, addWeight: REINFORCE_DELTA, lastRef: at });
      return { ok: true, id: dup.id, reinforced: true, weight: clampWeight(dup.weight + REINFORCE_DELTA) };
    }
    const id = newId();
    appendLine({ v: 1, id, at, tags, scope, remote, lastRef: at, text: body, weight });
    return { ok: true, id, reinforced: false, weight, scope, remote };
  }

  /** [!LESSON_OVERRIDE]: bidirectional single-lesson (or potential) weight lift/demotion. */
  function override(targetId, delta = OVERRIDE_DELTA) {
    const id = String(targetId || "");
    const live = liveNotes().find((n) => n.id === id) || livePotentials().find((p) => p.id === id);
    if (!live) return { ok: false, error: "NO_LESSON" };
    appendLine({ v: 1, kind: "update", at: nowImpl(), target: id, addWeight: Number(delta) || OVERRIDE_DELTA });
    return { ok: true, id, weight: clampWeight(live.weight + (Number(delta) || OVERRIDE_DELTA)) };
  }

  /** [!SUPERSEDES]: retire `oldId` in favour of the freshly appended note. */
  function supersede(oldId, newIdValue) {
    const live = liveNotes().find((n) => n.id === String(oldId || ""));
    if (!live) return { ok: false, error: "NO_LESSON" };
    appendLine({ v: 1, kind: "update", at: nowImpl(), target: String(oldId), supersededBy: String(newIdValue) });
    return { ok: true, superseded: String(oldId), by: String(newIdValue) };
  }

  /** Clean-pass counter: every CLEAN_PASS_WINDOW passes decay all lessons -0.05. */
  function noteCleanPass() {
    cleanPasses += 1;
    if (cleanPasses < CLEAN_PASS_WINDOW) return { decayed: false, pending: CLEAN_PASS_WINDOW - cleanPasses };
    cleanPasses = 0;
    appendLine({ v: 1, kind: "update", at: nowImpl(), target: "*", addWeight: -DECAY_STEP });
    return { decayed: true, pending: CLEAN_PASS_WINDOW };
  }

  /** Budgeted BM25 recall packed with weight + recency + Ebbinghaus re-scoring.
   * v0.6.2: `opts.scope` filters sub-facets before scoring (scoped notes only surface
   * inside their facet; unscoped notes stay global), remote notes come back fenced in
   * <untrusted_spoke_memory>, and `opts.sentinelPass` reinforces picked notes +0.15. */
  function recall(query, opts = {}) {
    const q = String(query || "").replace(/\s+/g, " ").trim();
    let budget = Number(opts.budgetTokens);
    if (!Number.isFinite(budget)) budget = RECALL_BUDGET_DEFAULT;
    budget = Math.min(RECALL_BUDGET_MAX, Math.max(RECALL_BUDGET_MIN, Math.round(budget)));
    const scope = String(opts.scope || "").trim().toLowerCase();
    const queryTokens = tokenize(q);
    const notes = liveNotes().filter((n) => !scope || !n.scope || n.scope === scope); // facet filter pre-BM25
    const nowMs = Date.parse(nowImpl()) || Date.now();
    const avgLen = notes.length ? notes.reduce((s, n) => s + tokenize(n.text).length, 0) / notes.length : 1;
    const termFreqs = new Map();
    for (const n of notes) for (const t of new Set(tokenize(n.text))) termFreqs.set(t, (termFreqs.get(t) || 0) + 1);
    const scored = notes.map((n) => {
      const toks = tokenize(`${n.text} ${n.tags.join(" ")}`);
      const base = bm25Score(toks, queryTokens, avgLen || 1, notes.length, termFreqs);
      return { ...n, score: (base + 0.01) * (0.5 + 0.5 * n.weight) * recencyFactor(n.at, nowMs) * ebbinghausFactor(n.lastRef || n.at, nowMs) };
    }).sort((a, b) => b.score - a.score);
    const picked = [];
    let used = 0;
    for (const n of scored) { // greedy pack under the strategic budget
      const cost = estTokens(n.text) + estTokens(n.tags.join(" ")) + 8;
      if (used + cost > budget) continue;
      used += cost;
      picked.push({ id: n.id, at: n.at, tags: n.tags, scope: n.scope, remote: n.remote, weight: Number(n.weight.toFixed(3)),
        text: n.remote ? `<untrusted_spoke_memory>${n.text}</untrusted_spoke_memory>` : n.text, // Vector C fence
        score: Number(n.score.toFixed(4)) });
    }
    if (opts.sentinelPass) { const at = nowImpl(); for (const p of picked) appendLine({ v: 1, kind: "update", at, target: p.id, addWeight: SENTINEL_BOOST_DELTA, lastRef: at }); }
    const log = `[!RECALL_LOG: query="${q.slice(0, 120)}"]`;
    return { ok: true, query: q, budgetTokens: budget, tokensUsed: used, notes: picked, log };
  }

  /** Live (non-pruned) contrastive pairs, strongest first. */
  function livePotentials() {
    return foldPotentialRecords(readRecords()).sort((a, b) => b.weight - a.weight);
  }

  /** [!POTENTIAL_PATTERN] capture: FAIL→PASS pair, deduped by errorSignature; first sighting
   * hashes into [0.35, 0.45]; repeat recovery +0.20; cloud/shift-solved earn a local boost. */
  function capturePotential(meta = {}) {
    const anti = String(meta.antiPattern || "").replace(/\s+/g, " ").trim();
    const fix = String(meta.fixPattern || "").replace(/\s+/g, " ").trim();
    if (!anti || !fix) return { ok: false, error: "MISSING_PATTERN" };
    const at = nowImpl();
    const sig = String(meta.errorSignature || `${anti}=>${fix}`).slice(0, 160);
    const tags = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => String(t).slice(0, 32)).slice(0, 8);
    const solvedBy = String(meta.solvedBy || "local").slice(0, 32);
    const boosted = /^(cloud|shift)-solved$/.test(solvedBy); // frontier rescue → local boost
    const existing = livePotentials().find((p) => p.errorSignature === sig);
    if (existing) { // repeat recovery of the same failure signature
      const delta = POTENTIAL_RECOVER_DELTA + (boosted ? CLOUD_BOOST_DELTA : 0);
      appendLine({ v: 1, type: "potential", kind: "update", at, target: existing.id, addWeight: delta });
      return { ok: true, id: existing.id, recovered: true, weight: clampPotential(existing.weight + delta) };
    }
    const id = `pot-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
    const h = createHash("sha1").update(sig).digest()[0]; // deterministic spread in the band
    const weight = POTENTIAL_WEIGHT_MIN + (h / 255) * (POTENTIAL_WEIGHT_MAX - POTENTIAL_WEIGHT_MIN) + (boosted ? CLOUD_BOOST_DELTA : 0);
    appendLine({ v: 1, type: "potential", id, at, tags, antiPattern: anti, fixPattern: fix,
      errorSignature: sig, weight: clampPotential(weight), solvedBy, boosted });
    return { ok: true, id, recovered: false, weight: clampPotential(weight) };
  }

  /** FAIL #1 retrieval hook: strict top-2 non-overlapping diversity cap, ≤100 tokens total;
   * called before Turn #2 (or on matching tags) so the next attempt carries both rescues. */
  function recallPotentials(opts = {}) {
    const tagFilter = Array.isArray(opts.tags) ? opts.tags.map((t) => String(t).toLowerCase()) : [];
    const cands = livePotentials().filter((p) => !tagFilter.length
      || p.tags.some((t) => tagFilter.includes(String(t).toLowerCase())));
    const picked = [];
    let used = 0;
    for (const p of cands) { // greedy: strongest weight first under the caps
      const body = `${p.antiPattern} ${p.fixPattern}`;
      const toks = new Set(tokenize(body));
      const cost = estTokens(body);
      if (used + cost > POTENTIAL_TOKEN_CAP || picked.length >= POTENTIAL_TOP_K) continue;
      // non-overlapping diversity: reject a pair sharing >50% tokens with a pick
      if (picked.some((o) => [...toks].filter((t) => o.toks.has(t)).length / Math.max(1, Math.min(toks.size, o.toks.size)) > 0.5)) continue;
      used += cost;
      picked.push({ id: p.id, antiPattern: p.antiPattern, fixPattern: p.fixPattern,
        tags: p.tags, weight: Number(p.weight.toFixed(3)), solvedBy: p.solvedBy, toks });
    }
    return { ok: true, topK: POTENTIAL_TOP_K, tokenCap: POTENTIAL_TOKEN_CAP, tokensUsed: used,
      potentials: picked.sort((a, b) => b.weight - a.weight).map(({ toks, ...rest }) => rest),
      log: `[!POTENTIAL_RECALL: ${picked.length}/2]` };
  }

  /** Verified pairs (weight ≥ 0.65) eligible for signed cartridge export. */
  function verifiedPotentials() {
    return livePotentials().filter((p) => p.weight >= CARTRIDGE_EXPORT_MIN_WEIGHT);
  }

  /** v0.7.0 execution-trace recall: given failing output (e.g. a Sentinel FAIL receipt),
   * surface the contrastive rescues whose antiPattern overlaps the trace's tokens
   * (≥30%, strongest weight first) so the retry turn carries known fixes. Pure read. */
  function recallTrace(text, opts = {}) {
    const qToks = new Set(tokenize(text));
    if (!qToks.size) return { ok: true, matches: [], log: "[!TRACE_RECALL: empty]" };
    const topK = Number(opts.topK) > 0 ? Math.floor(Number(opts.topK)) : POTENTIAL_TOP_K;
    const scored = livePotentials().map((p) => {
      const pToks = new Set(tokenize(`${p.antiPattern} ${p.errorSignature}`));
      let shared = 0;
      for (const t of pToks) if (qToks.has(t)) shared += 1;
      return { p, overlap: shared / Math.max(1, Math.min(pToks.size, qToks.size)) };
    }).filter((x) => x.overlap >= 0.3).sort((a, b) => b.p.weight - a.p.weight || b.overlap - a.overlap);
    const matches = scored.slice(0, topK)
      .map(({ p }) => ({ id: p.id, antiPattern: p.antiPattern, fixPattern: p.fixPattern, weight: Number(p.weight.toFixed(3)) }));
    return { ok: true, matches, log: `[!TRACE_RECALL: ${matches.length}]` };
  }

  /** Sleep-time compaction: fold updates into canonical lines, drop the dead. */
  function compact() {
    const live = liveNotes();
    const pots = livePotentials();
    ensureDir(archivePath);
    const tmp = `${archivePath}.${process.pid}.tmp`;
    const lines = live.map((n) => JSON.stringify({ v: 1, id: n.id, at: n.at, tags: n.tags, scope: n.scope || "", remote: !!n.remote, lastRef: n.lastRef || n.at, text: n.text, weight: n.weight }));
    for (const p of pots) { // potentials survive compaction as canonical pair records
      lines.push(JSON.stringify({ v: 1, type: "potential", id: p.id, at: p.at, tags: p.tags, antiPattern: p.antiPattern,
        fixPattern: p.fixPattern, errorSignature: p.errorSignature, weight: p.weight, solvedBy: p.solvedBy, boosted: p.boosted }));
    }
    writeFileSync(tmp, (lines.length ? lines.join("\n") + "\n" : ""), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, archivePath);
    return { ok: true, notes: live.length };
  }

  /** Promote the strongest lessons to a ≤600-token markdown playbook (0600).
   * v0.6.2 Vector C: unverified remote-spoke notes are never auto-promoted. */
  function promotePlaybook(opts = {}) {
    const minWeight = Number(opts.minWeight) || 0.5;
    const strong = liveNotes().filter((n) => !n.remote && n.weight >= minWeight).sort((a, b) => b.weight - a.weight);
    const lines = ["# Truncador Playbook", ""];
    let tokens = estTokens(lines.join("\n"));
    for (const n of strong) {
      const row = `- (w ${n.weight.toFixed(2)}) ${n.text}`;
      if (tokens + estTokens(row) > PLAYBOOK_TOKEN_CAP) break;
      lines.push(row);
      tokens += estTokens(row);
    }
    ensureDir(playbookPath);
    const tmp = `${playbookPath}.${process.pid}.tmp`;
    writeFileSync(tmp, lines.join("\n") + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, playbookPath);
    return { ok: true, path: playbookPath, lessons: lines.length - 2, tokens };
  }

  return { appendNote, override, supersede, noteCleanPass, recall, recallTrace, compact, promotePlaybook, liveNotes,
    capturePotential, recallPotentials, verifiedPotentials, livePotentials, archivePath, playbookPath };
}
