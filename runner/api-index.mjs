/**
 * Truncador — v0.7.2 local [!API_REF] signature indexer (runner/api-index.mjs)
 *
 * Scans a project for LOCAL API stubs — TypeScript declaration files (.d.ts),
 * Lua/Luau annotations (-- @class / --- @event / function Class.method) and C#
 * stubs — and distills them into a single ≤400-token `[!API_REF: ...]` block
 * that can be pasted into any prompt so the model codes against the real
 * surface instead of hallucinating it. Everything stays on this machine: no
 * network, no uploads, read-only filesystem access, bounded walk + file sizes.
 *
 * Exposed over HTTP as POST /project/api-index (runner/project-init.mjs route).
 * Zero runtime npm dependencies (node:fs + node:path + gamedev-gate walker).
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { detectEngine, walkFiles } from "./gamedev-gate.mjs";

const MAX_FILES = 300; // bounded walk — an indexer is never worth a hang
const MAX_FILE_BYTES = 200_000; // skip blobs; signatures live in small stubs
const MAX_SIGS = 40; // one line per signature keeps the block prompt-friendly
const BLOCK_CHAR_CAP = 2_400; // ~400 tokens at a conservative 6 chars/token budget

/** True for local API stub files: .d.ts declarations, Lua/Luau, C#. */
function isStubFile(full) {
  if (full.endsWith(".d.ts")) return true;
  const ext = extname(full);
  return ext === ".lua" || ext === ".luau" || ext === ".cs";
}

/** TypeScript declarations: `export class Mesh extends Object3D`, `export function animate(...)`. */
function tsSigs(text) {
  const out = [];
  for (const m of text.matchAll(/\bexport\s+(?:declare\s+)?(class|function)\s+(\w+)([^;\n{]*)/g)) {
    out.push(`${m[2]}: ${m[1]}${m[3].trim()}`);
  }
  return out;
}

/** Lua/Luau: `-- @class X`, `--- @event E`, `function Class.method(args)` / `Class:method(args)`. */
function luaSigs(text) {
  const out = [];
  for (const m of text.matchAll(/--+\s*@class\s+(\w+)/g)) out.push(`${m[1]}: @class`);
  for (const m of text.matchAll(/--+\s*@event\s+(\w+)/g)) out.push(`${m[1]}: @event`);
  for (const m of text.matchAll(/\bfunction\s+(\w+)[.:](\w+)\s*\(([^)]*)\)/g)) {
    out.push(`${m[1]}.${m[2]}(${m[3].slice(0, 60)})`);
  }
  return out;
}

/** C# stubs: `class Transform`, `public void Rotate(Vector3 v)`. */
function csSigs(text) {
  const out = [];
  for (const m of text.matchAll(/\bclass\s+(\w+)/g)) out.push(`${m[1]}: class`);
  for (const m of text.matchAll(/\b(?:public|protected|internal)\s+(?:static\s+)?(?:override\s+)?[\w<>[\],.]+\s+(\w+)\s*\(([^)]*)\)/g)) {
    out.push(`${m[1]}(${m[2].slice(0, 60)})`);
  }
  return out;
}

const EXTRACTORS = [
  [".d.ts", tsSigs],
  [".lua", luaSigs],
  [".luau", luaSigs],
  [".cs", csSigs],
];

/** Extract signatures from one stub file's text (best effort, never throws). */
function extractFrom(full, text) {
  for (const [ext, fn] of EXTRACTORS) {
    if (full.endsWith(ext)) {
      try { return fn(text); } catch (err) { return []; } // pathological input → skip file
    }
  }
  return [];
}

/**
 * Build the [!API_REF: ...] block for `dir`. Synchronous + read-only; an
 * unreadable or empty tree yields a valid empty block (never throws), so the
 * route can always answer 200 with something prompt-safe.
 */
export function indexApi(dir) {
  const sigs = [];
  let engine = "unknown";
  try {
    if (existsSync(dir) && statSync(dir).isDirectory()) {
      engine = detectEngine(dir) || "unknown";
      const root = String(dir);
      for (const full of walkFiles(root, { maxFiles: MAX_FILES }).sort()) {
        if (!isStubFile(full)) continue;
        try { if (statSync(full).size > MAX_FILE_BYTES) continue; } catch (err) { continue; }
        let text = "";
        try { text = readFileSync(full, "utf8"); } catch (err) { continue; } // binary → skip
        const rel = relative(root, full).split(sep).join("/");
        for (const sig of extractFrom(full, text)) {
          if (sigs.length < MAX_SIGS) sigs.push(`${rel} — ${sig.slice(0, 100)}`);
        }
        if (sigs.length >= MAX_SIGS) break;
      }
    }
  } catch (err) { /* unreadable root → empty block */ }
  const header = `[!API_REF: engine=${engine}, ${sigs.length} signature${sigs.length === 1 ? "" : "s"}]`;
  const body = sigs.length > 0 ? sigs.join("\n") : "(no local API stub signatures found)";
  let block = `${header}\n${body}\n[/]`;
  if (block.length > BLOCK_CHAR_CAP) block = `${block.slice(0, BLOCK_CHAR_CAP - 4)}\n[/]`;
  return block;
}
