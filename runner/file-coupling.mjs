/**
 * Truncador — v0.6.2 file-coupling graph (runner/file-coupling.mjs)
 *
 * Learns which files change together across Sentinel PASS commits: every pass
 * records the edited-file set, each unordered pair gains a co-occurrence count
 * (e.g. popup.html ↔ locales/en.json ×5). When a later edit touches one partner
 * but not the other, `reminder()` hands back a single line suggesting the missing
 * sibling — cheap insurance against half-finished cross-file changes.
 *
 * Pairs persist as JSON at ~/.config/truncador/file-coupling.json (0600, env
 * TRUNCADOR_FILE_COUPLING override). Zero npm deps; best-effort I/O only.
 */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

export const COUPLING_MIN_COUNT = 2; // co-occurrences before a partner surfaces
export const COUPLING_TOP_PARTNERS = 3; // strongest partners reported per file
export const COUPLING_MAX_PAIRS_PER_FILE = 8; // fan-out cap keeps the graph tight

const DEFAULT_PATH = join(homedir(), ".config", "truncador", "file-coupling.json");

/** Stable graph key: cwd-relative when possible, else basename-ish tail. */
export function normalizeCouplingPath(file, cwd = process.cwd()) {
  const raw = String(file || "").trim().replace(/\\/g, "/");
  if (!raw) return "";
  const rel = raw.startsWith("/") || /^[A-Za-z]:\//.test(raw) ? relative(cwd, raw) : raw;
  const key = (rel && !rel.startsWith("..") ? rel : raw).toLowerCase();
  return key.slice(0, 160);
}

/** "a|b" unordered pair key, alphabetically ordered so order never matters. */
export function pairKey(a, b) {
  return [String(a), String(b)].sort().join("|");
}

/** Resolve the coupling-graph file: TRUNCADOR_FILE_COUPLING override, else default. */
export function resolveCouplingPath(env = process.env) {
  return String(env.TRUNCADOR_FILE_COUPLING || DEFAULT_PATH);
}

/**
 * Build the graph. Deps: { path?, cwd?, minCount? }.
 * API: recordPass(files), partners(file), reminder(editedFiles), snapshot(), pairCount().
 */
export function createFileCoupling(opts = {}) {
  const filePath = String(opts.path || resolveCouplingPath(opts.env || process.env));
  const cwd = String(opts.cwd || process.cwd());
  const minCount = Number(opts.minCount) || COUPLING_MIN_COUNT;
  /** pairs: Map<"a|b", count> — loaded lazily on first use. */
  let pairs = null;

  function load() {
    if (pairs) return pairs;
    pairs = new Map();
    try {
      const data = JSON.parse(readFileSync(filePath, "utf8"));
      for (const [k, v] of Object.entries(data.pairs || {})) pairs.set(String(k), Number(v) || 0);
    } catch (err) { /* no graph yet — start empty */ }
    return pairs;
  }

  function save() {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      const obj = { v: 1, pairs: Object.fromEntries(load()) };
      writeFileSync(filePath, JSON.stringify(obj, null, 0), { mode: 0o600 });
      try { chmodSync(filePath, 0o600); } catch (err) { /* best effort */ }
    } catch (err) { /* graph persistence is best-effort only */ }
  }

  /** Record one Sentinel PASS: every unordered pair of edited files co-occurs. */
  function recordPass(files) {
    const norm = [...new Set((Array.isArray(files) ? files : []).map((f) => normalizeCouplingPath(f, cwd)).filter(Boolean))];
    if (norm.length < 2) return { ok: true, pairs: 0 };
    load();
    let added = 0;
    for (let i = 0; i < norm.length; i += 1) {
      for (let j = i + 1; j < norm.length; j += 1) {
        const key = pairKey(norm[i], norm[j]);
        pairs.set(key, (pairs.get(key) || 0) + 1);
        added += 1;
      }
    }
    save();
    return { ok: true, pairs: added, files: norm.length };
  }

  /** Strongest partners of `file` with count ≥ minCount, descending. */
  function partners(file) {
    const key = normalizeCouplingPath(file, cwd);
    if (!key) return [];
    load();
    const out = [];
    for (const [k, count] of pairs) {
      if (count < minCount) continue;
      const [a, b] = k.split("|");
      if (a === key) out.push({ file: b, count });
      else if (b === key) out.push({ file: a, count });
    }
    return out.sort((x, y) => y.count - x.count).slice(0, COUPLING_TOP_PARTNERS);
  }

  /** One-line reminders for edited files whose partners were NOT edited together. */
  function reminder(editedFiles) {
    const norm = [...new Set((Array.isArray(editedFiles) ? editedFiles : []).map((f) => normalizeCouplingPath(f, cwd)).filter(Boolean))];
    const lines = [];
    for (const f of norm) {
      for (const p of partners(f)) {
        if (norm.includes(p.file)) continue; // partner already in this changeset — nothing missing
        lines.push(`coupling: ${f} usually ships with ${p.file} (×${p.count}) — edit both or confirm the omission`);
      }
    }
    return lines.slice(0, COUPLING_MAX_PAIRS_PER_FILE);
  }

  /** Full graph as sorted [pair, count] rows (tests + /deck introspection). */
  function snapshot() {
    return [...load().entries()].sort((a, b) => b[1] - a[1]).map(([pair, count]) => ({ pair, count }));
  }

  function pairCount() { return load().size; }

  return { recordPass, partners, reminder, snapshot, pairCount, path: filePath };
}
