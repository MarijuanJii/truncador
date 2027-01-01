/**
 * Truncador — deterministic Game Dev lint gate (runner/gamedev-gate.mjs)
 * v0.4.0-dev Pass 1: static checks for Godot / Unity / Bevy / web game repos,
 * run by POST /gamedev/check and reusable from scripts. Zero runtime npm
 * dependencies (node:fs + node:path only). Rules:
 *   - modularity    : every source script stays ≤ MAX_SCRIPT_LOC lines
 *   - orphan-meta   : .meta / .uid sidecars whose companion asset is gone
 *   - res-refs      : res:// paths in Godot files that do not resolve on disk
 *   - hot-loop-gc   : per-frame allocations (new X, GetComponent, GameObject.Find,
 *                     load(, Instantiate) inside _process / _physics_process /
 *                     Update / FixedUpdate / Tick bodies
 * Findings are deterministic: files walked in sorted order, findings sorted by
 * rule → file → line. execImpl-free: pure filesystem reads only. Pass 2B:
 * roots are canonicalized through fs-guard.mjs (symlink escapes and sensitive
 * trees rejected) and the walk skips every denylisted file/dir.
 * v0.7.2: the ecosystem map grew to cover modding stacks (Roblox, s&box,
 * Minecraft, Project Zomboid, RimWorld, Factorio, Terraria, WoW AddOns,
 * Garry's Mod) — root markers first, bounded nested-marker scan second — and
 * checkRealmSeparation() enforces the server/client realm split.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { assertSafeWorkspacePath, isSensitivePath } from "./fs-guard.mjs";

export const MAX_SCRIPT_LOC = 350; // same ceiling as every Truncador source file
export const GAMEDEV_GATE_VERSION = "0.4.0-dev";
const SKIP_DIRS = new Set([".git", ".godot", ".cache", "Library", "Temp", "Obj", "obj",
  "bin", "build", "dist", "node_modules", "target", "__pycache__"]);
const SOURCE_EXTS = new Set([".gd", ".cs", ".rs", ".js", ".ts", ".mjs", ".py", ".c", ".cpp", ".h", ".hpp"]);
const GODOT_FILE_EXTS = new Set([".gd", ".tscn", ".tres", ".godot", ".cfg"]);
const HOT_LOOP_EXTS = new Set([".gd", ".cs", ".rs"]);
const MAX_WALK_FILES = 5_000; // hard cap so a huge repo can never hang the daemon
const MAX_HOTLOOP_SCAN_LINES = 200; // per-function body scan cap

/** Per-frame function signatures: GDScript funcs, C# Unity methods, Rust/Bevy systems. */
const GD_LOOP_RE = /^\s*func\s+(?:_process|_physics_process)\b/; // Godot 4 hot loops
const RS_LOOP_RE = /^\s*(?:(?:pub|async)\s+)*fn\s+(?:update|fixed_update|tick)\b/; // Bevy systems
const CS_LOOP_RE = /^\s*(?:[\w<>\[\],.]+\s+)*(?:Update|FixedUpdate|Tick)\s*\(/; // C#: void/public override prefixes OK
const isHotLoopFn = (line) => GD_LOOP_RE.test(line) || RS_LOOP_RE.test(line) || CS_LOOP_RE.test(line);
/** Allocations that cause GC churn when run every frame. */
const GC_ALLOC_RE = /(\bnew\s+[A-Z]\w*|GetComponent\s*[<(]|GameObject\.Find\b|\bload\s*\(|\bInstantiate\s*\(|\.instantiate\s*\()/;
const COMMENT_LINE_RE = /^\s*(?:\/\/|#|--|\/\*|\*)/;

/**
 * Recursively list files under root, skipping engine build dirs and every
 * fs-guard sensitive entry (.ssh/.gnupg/.aws/.kube, .config/truncador, .env*,
 * *.pem, *.key, id_rsa*, id_ed25519*); sorted + capped. Dirent entries that are
 * symlinks are neither directory nor file, so links are never followed — a
 * symlinked folder can never pull an outside tree (or escape) into the walk.
 */
export function walkFiles(root, { maxFiles = MAX_WALK_FILES, maxDepth = 8 } = {}) {
  const out = [];
  (function rec(dir, depth) {
    if (out.length >= maxFiles || depth > maxDepth) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch (err) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (out.length >= maxFiles) return;
      if (isSensitivePath(e.name)) continue; // denylist: never scan sensitive files/dirs
      const full = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) rec(full, depth + 1); }
      else if (e.isFile()) out.push(full);
    }
  })(root, 0);
  return out;
}

/** v0.7.2 modding ecosystems detected from root-level marker files. */
const MOD_ROOT_MARKERS = [
  ["default.project.json", "roblox"], // Rojo / Roblox place
  ["game.sbproj", "sbox"],            // s&box project file
  ["build.gradle", "minecraft"],      // Fabric/NeoForge mod build scripts
  ["addon.json", "gmod"],             // Garry's Mod addon manifest
  ["info.json", "factorio"],          // Factorio mod manifest
  ["build.txt", "terraria"],          // tModLoader build manifest
];

/** v0.7.2: markers modding repos nest one or more levels deep (bounded scan). */
const NESTED_MARKERS = [
  ["mod.info", "pz"],        // Project Zomboid: mods/<name>/mod.info
  ["About.xml", "rimworld"], // RimWorld: About/About.xml
];

/** Detect the engine for a project root (v0.7.2 ecosystem map, null when unknown). */
export function detectEngine(root) {
  let entries = [];
  try { entries = readdirSync(root, { withFileTypes: true }); } catch (err) { return null; }
  const names = new Set(entries.map((e) => e.name));
  if (names.has("project.godot")) return "godot";
  if (names.has("ProjectSettings") || [...names].some((n) => n.endsWith(".csproj"))) return "unity";
  if ([...names].some((n) => n.endsWith(".uproject"))) return "unreal";
  try {
    if (names.has("Cargo.toml") && /(^|\n)\s*bevy\s*=/.test(readFileSync(join(root, "Cargo.toml"), "utf8"))) return "bevy";
  } catch (err) { /* unreadable manifest — fall through */ }
  for (const [marker, engine] of MOD_ROOT_MARKERS) if (names.has(marker)) return engine;
  if ([...names].some((n) => n.endsWith(".toc"))) return "wow"; // WoW AddOn manifest
  const nested = new Set(walkFiles(root, { maxFiles: 800, maxDepth: 4 }).map((f) => basename(f)));
  for (const [marker, engine] of NESTED_MARKERS) if (nested.has(marker)) return engine;
  if (names.has("package.json")) return "web"; // last-resort guess — never before a real marker
  return null;
}

/** v0.7.2: engines with an enforced server/client realm split. */
const REALM_ENGINES = new Set(["roblox", "gmod"]);
/** Roblox client-only containers — server-realm APIs inside them are bleed. */
const CLIENT_SEGMENTS = new Set(["StarterPlayerScripts", "StarterCharacterScripts", "StarterGui"]);
/** Server-realm services that must be proxied via RemoteEvents from clients. */
const SERVER_API_RE = /\b(?:HttpService|DataStoreService|MessagingService)\b/;

/**
 * Rule: realm-separation — server/client bleed checks (v0.7.2). Roblox:
 * HttpService/DataStoreService/MessagingService inside StarterPlayer* or
 * StarterGui client containers. Garry's Mod: sv_/cl_ prefixes must match the
 * lua/autorun/{server,client} realm folder. Inert for every other engine.
 */
export function checkRealmSeparation(rootDir, engine) {
  const root = resolve(String(rootDir || ""));
  const findings = [];
  const id = String(engine || "");
  if (!REALM_ENGINES.has(id) || !existsSync(root)) return { findings };
  for (const full of walkFiles(root).sort()) {
    const rel = relative(root, full);
    let text = "";
    try { text = readFileSync(full, "utf8"); } catch (err) { continue; } // binary / unreadable → skip
    if (id === "roblox" && (extname(rel) === ".lua" || extname(rel) === ".luau")) {
      const isClient = rel.split(/[\\/]/).some((seg) => CLIENT_SEGMENTS.has(seg));
      const hit = SERVER_API_RE.exec(text);
      if (isClient && hit) {
        findings.push({ rule: "realm-separation", file: rel, line: text.slice(0, hit.index).split("\n").length, detail: `${hit[0]} used inside a client container — proxy it through a RemoteEvent` });
      }
    }
    if (id === "gmod") {
      const m = rel.match(/lua[\\/]autorun[\\/](server|client)[\\/]([^\\/]+)$/);
      const wrong = m && ((m[1] === "client" && /^sv[_-]/.test(m[2])) || (m[1] === "server" && /^cl[_-]/.test(m[2])));
      if (wrong) findings.push({ rule: "realm-separation", file: rel, line: 1, detail: `${m[2]} sits in the ${m[1]} autorun realm — prefix/folder mismatch` });
    }
  }
  return { findings };
}

/** Line count of a file body (a single trailing newline does not count as a line). */
export function countLoc(text) {
  const lines = String(text).split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

/** Rule: modularity — flag source scripts over MAX_SCRIPT_LOC lines. */
function checkModularity(relPath, text) {
  const loc = countLoc(text);
  return loc > MAX_SCRIPT_LOC ? [{ rule: "modularity", file: relPath, line: loc, detail: `${loc} LOC > ${MAX_SCRIPT_LOC} ceiling` }] : [];
}

/** Rule: orphan-meta — .meta/.uid sidecars whose companion asset was deleted. */
function checkOrphanMeta(relPath, root) {
  if (!/\.(meta|uid)$/.test(relPath)) return [];
  const companion = join(root, relPath.replace(/\.(meta|uid)$/, ""));
  return existsSync(companion) ? [] : [{ rule: "orphan-meta", file: relPath, line: 1, detail: `companion asset missing for ${relPath}` }];
}

/** Rule: res-refs — every res:// path inside Godot files must resolve on disk. */
function checkResRefs(relPath, text, root) {
  if (!GODOT_FILE_EXTS.has(extname(relPath))) return [];
  const out = [];
  const refs = String(text).matchAll(/res:\/\/([^\s"')<>|]+)/g);
  for (const m of refs) {
    if (!existsSync(join(root, m[1]))) {
      const lineNo = text.slice(0, m.index).split("\n").length;
      out.push({ rule: "res-refs", file: relPath, line: lineNo, detail: `res://${m[1]} not found` });
    }
  }
  return out;
}

/** Indentation width of a line (tabs count as 4) — GDScript bodies end on dedent. */
const indentOf = (line) => (line.match(/^\s*/)[0].replace(/\t/g, "    ").length);

/** Rule: hot-loop-gc — allocations inside per-frame function bodies. */
export function checkHotLoopGc(relPath, text) {
  if (!HOT_LOOP_EXTS.has(extname(relPath))) return [];
  const lines = String(text).split("\n");
  const isGd = extname(relPath) === ".gd";
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (!isHotLoopFn(lines[i])) continue;
    let depth = 0;
    let opened = false;
    for (let j = i; j < lines.length && j < i + MAX_HOTLOOP_SCAN_LINES; j++) {
      const line = lines[j];
      if (!COMMENT_LINE_RE.test(line) && GC_ALLOC_RE.test(line)) {
        out.push({ rule: "hot-loop-gc", file: relPath, line: j + 1, detail: line.trim().slice(0, 90) });
      }
      if (isGd) { // GDScript: body ends when a non-blank, non-comment line dedents
        if (j > i && line.trim() && !COMMENT_LINE_RE.test(line) && indentOf(line) <= indentOf(lines[i])) break;
      } else { // brace-counted languages: body ends when depth returns to zero
        for (const ch of line) { if (ch === "{") { depth++; opened = true; } else if (ch === "}") depth--; }
        if (opened && depth <= 0) break;
      }
    }
  }
  return out;
}

/** Run every gate rule over a project tree; returns the deterministic report. */
export function checkProject(rootDir, { engine = null } = {}) {
  const root = resolve(String(rootDir || ""));
  if (!root || !existsSync(root) || !statSync(root).isDirectory()) {
    return { ok: false, error: "NOT_A_DIRECTORY", engine: null, filesScanned: 0, findings: [] };
  }
  // fs-guard (pass 2B): canonicalize the root through symlinks and reject any
  // workspace that resolves onto the sensitive denylist (FORBIDDEN_PATH/PATH_ESCAPE).
  let canonRoot = root;
  try {
    canonRoot = assertSafeWorkspacePath(root, root);
  } catch (err) {
    const code = String((err && err.code) || "FORBIDDEN_PATH");
    return { ok: false, error: code, engine: null, filesScanned: 0, findings: [] };
  }
  const detected = detectEngine(canonRoot);
  const files = walkFiles(canonRoot).sort();
  const findings = [];
  for (const full of files) {
    const relPath = relative(root, full);
    let text = "";
    try { text = readFileSync(full, "utf8"); } catch (err) { continue; } // binary / unreadable → skip
    if (SOURCE_EXTS.has(extname(relPath))) findings.push(...checkModularity(relPath, text));
    findings.push(...checkOrphanMeta(relPath, root));
    findings.push(...checkResRefs(relPath, text, root));
    findings.push(...checkHotLoopGc(relPath, text));
  }
  findings.sort((a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file) || (a.line || 0) - (b.line || 0));
  const byRule = {};
  for (const f of findings) byRule[f.rule] = (byRule[f.rule] || 0) + 1;
  return { ok: findings.length === 0, engine: engine || detected, filesScanned: files.length, findings, byRule };
}
