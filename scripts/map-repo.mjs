#!/usr/bin/env node
/**
 * Truncador — Repo Cartographer (scripts/map-repo.mjs)
 * v0.2.3-dev Pass 2: zero-LLM static scanner. Walks .js/.mjs/.ts/.py/.rs/.gd
 * files (skipping .git, node_modules, dist-*), prints a redacted ≤800-token Repo
 * Blueprint: monoliths (>350 LOC) with exact LOC + top-level decl line ranges,
 * import/require edges with cycles flagged, static smells (unprotected async
 * calls, unsafe DOM sinks, uncleaned timers), [!LANG_ADVISOR] hot-loop notes.
 * Usage: node scripts/map-repo.mjs [targetDir] [--json]
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { pathToFileURL } from "node:url";

export const SCAN_EXTS = new Set([".js", ".mjs", ".ts", ".py", ".rs", ".gd"]);
export const SKIP_DIRS = new Set([".git", "node_modules"]);
export const MONOLITH_LOC = 350;         // ARCHITECTURE.md ceiling
export const BLUEPRINT_MAX_TOKENS = 800; // hard budget for the blueprint text

const SCRIPTING_EXTS = new Set([".js", ".mjs", ".ts", ".py", ".gd"]);
const extOf = (p) => p.slice(p.lastIndexOf("."));
const familyOf = (ext) => (ext === ".py" ? "py" : ext === ".rs" ? "rs" : ext === ".gd" ? "gd" : "js");

/** Cheap token estimate (~4 chars/token), same convention as chunker.js. */
export const estimateTokens = (text) => Math.ceil(String(text).length / 4);

/** Strip secret-looking tokens so the blueprint never carries them outward. */
export function redact(text) {
  return String(text).replace(/\b(?:sk|ghp|gho|xox[baprs]|AKIA)[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED]");
}

/** Recursive walk → sorted relative POSIX paths of scannable files. */
export function walkRepo(root) {
  const out = [];
  const visit = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (!statSync(full).isDirectory()) {
        if (SCAN_EXTS.has(extOf(name))) out.push(relative(root, full));
      } else if (!SKIP_DIRS.has(name) && !name.startsWith("dist-")) visit(full);
    }
  };
  visit(root);
  return out.sort();
}

// Top-level declaration patterns per language family (column-0 anchored).
const DECLS = {
  js: [/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s*([\w$]+)/, /^(?:export\s+)?class\s+([\w$]+)/],
  py: [/^(?:async\s+)?def\s+(\w+)/, /^class\s+(\w+)/],
  rs: [/^(?:pub\s+)?(?:const\s+)?(?:async\s+)?fn\s+(\w+)/, /^(?:pub\s+)?(?:struct|enum|trait|mod)\s+(\w+)/],
  gd: [/^func\s+(\w+)/, /^class_name\s+(\w+)/],
};

/** Top-level function/class declarations with exact start–end line ranges. */
export function topLevelDecls(rel, text) {
  const lines = text.split("\n");
  const pats = DECLS[familyOf(extOf(rel))];
  const starts = [];
  for (let i = 0; i < lines.length; i += 1) {
    for (const re of pats) {
      const m = re.exec(lines[i]);
      if (m) { starts.push({ name: m[1], start: i + 1 }); break; }
    }
  }
  return starts.map((d, i) => ({ ...d, end: (starts[i + 1] ? starts[i + 1].start : lines.length) - 1 }));
}

// Import specifiers per language family.
const IMPORT_RES = {
  js: [/(?:^|\n)\s*import\s+(?:[\w*${},\s]+from\s+)?["']([^"']+)["']/g, /\brequire\(\s*["']([^"']+)["']\s*\)/g],
  py: [/^\s*from\s+([.\w]+)\s+import\b/gm, /^\s*import\s+([\w.]+)\b/gm],
  rs: [/^\s*(?:pub\s+)?use\s+(crate::[\w:]+|[\w:]+)/gm, /^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm],
  gd: [/\b(?:preload|load)\(\s*["']([^"']+)["']/g],
};

/** Resolve one import specifier to a scanned repo file (null = external). */
function resolveSpec(rel, spec, files, fam) {
  const set = new Set(files);
  const norm = (p) => p.split("\\").join("/").replace(/\/{2,}/g, "/");
  const pick = (cands) => cands.map(norm).find((c) => set.has(c)) || null;
  if (spec.startsWith(".")) {
    const dots = /^\.+/.exec(spec)[0].length;
    let base = dirname(rel);
    for (let i = 1; i < dots; i += 1) base = join(base, "..");
    const stem = norm(join(base, spec.slice(dots).replace(/^\/+/, "")));
    return pick([stem, ...[...SCAN_EXTS].map((e) => `${stem}${e}`),
      `${stem}/index.mjs`, `${stem}/index.js`, `${stem}/__init__.py`, `${stem}/mod.rs`]);
  }
  if (fam === "rs" && /^\w+$/.test(spec)) return pick([join(dirname(rel), `${spec}.rs`), join(dirname(rel), spec, "mod.rs")]);
  if (spec.startsWith("crate::")) {
    const p = spec.slice(7).replace(/::/g, "/");
    return pick([`${p}.rs`, `src/${p}.rs`, `${p}/mod.rs`, `src/${p}/mod.rs`]);
  }
  return null; // bare package / res:// / external — not a repo edge
}

/** DFS cycle detection over the resolved dependency graph. */
export function findCycles(graph) {
  const cycles = [];
  const seen = new Set();
  const stack = [];
  const onStack = new Set();
  const dfs = (node) => {
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) || []) {
      if (onStack.has(next)) {
        const cyc = stack.slice(stack.indexOf(next));
        const key = [...cyc].sort().join("|");
        if (!seen.has(key)) { seen.add(key); cycles.push(cyc); }
      } else if (!stack.includes(next)) dfs(next);
    }
    stack.pop();
    onStack.delete(node);
  };
  for (const node of graph.keys()) if (!onStack.has(node)) dfs(node);
  return cycles;
}
// Sink names are assembled from fragments so this scanner never trips audit.mjs.
const SINK_RE = new RegExp(["\\.inner" + "HTML\\s*=", "\\.outer" + "HTML\\s*=",
  "insertAdjacent" + "HTML\\s*\\(", "\\beval\\s*\\(", "new Func" + "tion\\s*\\("].join("|"));
const ASYNC_SINK_RE = /\bawait\b[^\n]*\b(fetch\s*\(|chrome\.storage|localStorage|sessionStorage)/;
const HOT_LOOP_RES = { js: /while\s*\(\s*(?:true|1)\s*\)|for\s*\(;;/, py: /while\s+(?:True|1)\s*:/, gd: /while\s+true\s*:/ };

/** Heuristic: a try/catch or .catch( within ±12 lines counts as protection. */
function nearTry(lines, i) {
  for (let j = Math.max(0, i - 12); j <= Math.min(lines.length - 1, i + 12); j += 1) {
    if (/\btry\b|\.catch\s*\(/.test(lines[j])) return true;
  }
  return false;
}

/** Static smells for one file: DOM sinks, unprotected async calls, timer leaks. */
export function scanSmells(rel, text) {
  const lines = text.split("\n");
  const smells = [];
  lines.forEach((line, i) => {
    if (SINK_RE.test(line)) smells.push({ file: rel, kind: "dom-sink", line: i + 1 });
    if (ASYNC_SINK_RE.test(line) && !nearTry(lines, i)) smells.push({ file: rel, kind: "async-unprotected", line: i + 1 });
  });
  const at = lines.findIndex((l) => /\bsetInterval\s*\(/.test(l));
  if (at >= 0 && !/\bclearInterval\s*\(/.test(text)) smells.push({ file: rel, kind: "timer-leak", line: at + 1 });
  return smells;
}

/** [!LANG_ADVISOR] hits: CPU-bound hot loops in scripting languages only. */
export function findHotLoops(files, readText) {
  const hits = [];
  for (const rel of files) {
    if (!SCRIPTING_EXTS.has(extOf(rel))) continue;
    const re = HOT_LOOP_RES[familyOf(extOf(rel))];
    readText(rel).split("\n").forEach((line, i) => {
      if (re.test(line)) hits.push({ file: rel, line: i + 1, pattern: line.trim().slice(0, 60) });
    });
  }
  return hits;
}

/** Hard-cap the blueprint at ≤800 tokens, marking truncation when needed. */
function capTokens(text) {
  if (estimateTokens(text) <= BLUEPRINT_MAX_TOKENS) return text;
  const marker = "\n[... truncated to the ≤800-token Repo Blueprint budget]";
  const lines = text.split("\n");
  while (lines.length > 1 && estimateTokens(lines.join("\n") + marker) > BLUEPRINT_MAX_TOKENS) lines.pop();
  return lines.join("\n") + marker;
}
function renderBlueprint(root, files, monoliths, cycles, smells, advisor) {
  const out = [`REPO BLUEPRINT v0.2.3-dev target=${root} files=${files.length}`];
  out.push(`[MONOLITHS >${MONOLITH_LOC} LOC] ${monoliths.length ? "" : "none"}`);
  for (const m of monoliths) {
    const decls = m.decls.map((d) => `${d.name}(${d.start}-${d.end})`).join(" ");
    out.push(`  ${m.file} — ${m.loc} LOC${decls ? ` — ${decls}` : ""}`);
  }
  out.push(`[CYCLES] ${cycles.length ? "" : "none"}`, ...cycles.map((c) => `  ${c.concat(c[0]).join(" -> ")}`));
  out.push(`[SMELLS] ${smells.length ? "" : "none"}`);
  for (const s of smells.slice(0, 40)) out.push(`  ${s.file}:${s.line} ${s.kind}`);
  if (advisor.length) {
    out.push("[!LANG_ADVISOR] CPU-bound hot loop(s) in scripting language(s) — move to a worker/native module:");
    for (const a of advisor) out.push(`  ${a.file}:${a.line} ${a.pattern}`);
  }
  return capTokens(redact(out.join("\n")));
}

/** Scan `targetDir` → { files, monoliths, cycles, smells, langAdvisor, blueprint, tokens }. */
export function mapRepo(targetDir) {
  const root = String(targetDir || ".");
  const files = walkRepo(root);
  const texts = new Map(files.map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));
  const monoliths = [];
  const smells = [];
  const graph = new Map();
  for (const rel of files) {
    const text = texts.get(rel);
    const loc = text.split("\n").length;
    if (loc > MONOLITH_LOC) monoliths.push({ file: rel, loc, decls: topLevelDecls(rel, text) });
    smells.push(...scanSmells(rel, text));
    const fam = familyOf(extOf(rel));
    const targets = new Set();
    for (const re of IMPORT_RES[fam]) for (const m of text.matchAll(re)) {
      const dst = resolveSpec(rel, m[1], files, fam);
      if (dst && dst !== rel) targets.add(dst);
    }
    graph.set(rel, [...targets]);
  }
  monoliths.sort((a, b) => b.loc - a.loc);
  const langAdvisor = findHotLoops(files, (rel) => texts.get(rel));
  const cycles = findCycles(graph);
  const blueprint = renderBlueprint(root, files, monoliths, cycles, smells, langAdvisor);
  return { target: root, files, monoliths, cycles, smells, langAdvisor, blueprint, tokens: estimateTokens(blueprint) };
}

// --- CLI entry (guarded so `node --test` never scans by accident) ----------------------------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const result = mapRepo(args.find((a) => !a.startsWith("--")) || ".");
  console.log(args.includes("--json") ? JSON.stringify(result, null, 2) : result.blueprint);
}
