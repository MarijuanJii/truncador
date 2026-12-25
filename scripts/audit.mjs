/**
 * Truncador — pass audit (scripts/audit.mjs)
 *
 * Run with: node scripts/audit.mjs
 * Verifies the hard constraints for every release:
 *   1. Every source file stays within the ≤350 LOC ceiling (ARCHITECTURE.md),
 *      across extension/, runner/, scripts/ and tests/ — including the root
 *      docs README.md / ARCHITECTURE.md / RECIPES.md.
 *   2. Zero dynamic HTML sinks (innerHTML / outerHTML / insertAdjacentHTML)
 *      anywhere in extension/, runner/ or scripts/ — DOM must be built with
 *      createElement + textContent.
 *   3. Locale bundles keep identical key sets and {{var}} parity.
 *   4. Dual-icon wiring: bracket-slice.svg (toolbar/sidebar, via generated
 *      16/32/48/128 PNGs) + triad.svg (PWA /arena & /deck hero badge) exist,
 *      every manifest icon path resolves on disk, sentinel-shield.svg is gone.
 *   5. Hint-key coverage: every <button>/<select> in popup.html carries a
 *      non-empty data-hint-key, and every "hint.*" key referenced from the
 *      extension HTML/JS exists in BOTH locale bundles.
 *   6. Anti-golf (style=extract_not_golf): no single line packs 3+ top-level
 *      statements (depth-0 semicolons) outside for(...) headers.
 * Exits non-zero on any violation.
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const EXT = join(ROOT, "extension");
const LOC_CEILING = 350;
// Sink names are assembled from fragments so this file never trips its own scan.
const DYNAMIC_HTML = new RegExp(
  ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML",
    "\\beval\\s*\\(", "new Func" + "tion"].join("|"),
);

let failures = 0;
const fail = (msg) => { failures++; console.error(`FAIL ${msg}`); };
const ok = (msg) => console.log(`ok   ${msg}`);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// --- 1. LOC ceiling -----------------------------------------------------------
const sources = ["extension", "runner", "scripts", "tests"]
  .flatMap((dir) => walk(join(ROOT, dir)))
  .filter((f) => /\.(js|mjs|cjs|css|html|json)$/.test(f));
for (const file of sources) {
  const loc = readFileSync(file, "utf8").split("\n").length;
  if (loc > LOC_CEILING) fail(`${relative(ROOT, file)} is ${loc} LOC (ceiling ${LOC_CEILING})`);
}
if (!failures) ok(`all ${sources.length} files in extension/, runner/, scripts/ and tests/ ≤ ${LOC_CEILING} LOC`);

// Root docs share the same ceiling.
for (const doc of ["README.md", "ARCHITECTURE.md", "RECIPES.md"]) {
  const full = join(ROOT, doc);
  if (!existsSync(full)) { fail(`${doc} is missing`); continue; }
  const loc = readFileSync(full, "utf8").split("\n").length;
  if (loc > LOC_CEILING) fail(`${doc} is ${loc} LOC (ceiling ${LOC_CEILING})`);
}
ok("root docs (README/ARCHITECTURE/RECIPES) present and ≤ 350 LOC");

// --- 2. No dynamic HTML sinks --------------------------------------------------
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
for (const dir of ["extension", "runner", "scripts"]) {
  for (const file of walk(join(ROOT, dir)).filter((f) => /\.(js|mjs)$/.test(f))) {
    const text = stripComments(readFileSync(file, "utf8"));
    text.split("\n").forEach((line, i) => {
      if (DYNAMIC_HTML.test(line)) fail(`${relative(ROOT, file)} (post-comment-strip line ${i + 1}): ${line.trim()}`);
    });
  }
}
ok("no dynamic HTML sinks, eval, or Function constructor in JS sources");

// --- 3. Locale parity -----------------------------------------------------------
const loadLocale = (name) => JSON.parse(readFileSync(join(EXT, "locales", name), "utf8"));
const flatKeys = (obj, prefix = "") => Object.entries(obj).flatMap(([k, v]) =>
  v && typeof v === "object" ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]);
const en = loadLocale("en.json");
const zh = loadLocale("zh-CN.json");
const enKeys = new Set(flatKeys(en));
const zhKeys = new Set(flatKeys(zh));
for (const k of enKeys) if (!zhKeys.has(k)) fail(`locale: zh-CN missing key "${k}"`);
for (const k of zhKeys) if (!enKeys.has(k)) fail(`locale: zh-CN extra key "${k}"`);
const varsOf = (s) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(",");
const flatEn = {}; for (const k of enKeys) {
  const get = k.split(".").reduce((o, p) => o?.[p], en); flatEn[k] = varsOf(get);
}
const flatZh = {}; for (const k of zhKeys) {
  const get = k.split(".").reduce((o, p) => o?.[p], zh); flatZh[k] = varsOf(get);
}
for (const k of enKeys) if (flatEn[k] !== flatZh[k]) fail(`locale: "${k}" interpolation vars differ`);
if (!failures) ok(`locales in parity (${enKeys.size} keys)`);

// --- 4. Dual-icon wiring -----------------------------------------------------------
const ICONS = join(EXT, "icons");
for (const icon of ["bracket-slice.svg", "triad.svg",
  "icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
  if (!existsSync(join(ICONS, icon))) fail(`icons/${icon} is missing`);
}
if (existsSync(join(ICONS, "sentinel-shield.svg"))) fail("icons/sentinel-shield.svg must be removed");
const manifest = JSON.parse(readFileSync(join(EXT, "manifest.json"), "utf8"));
const iconSets = [manifest.icons, manifest.action?.default_icon,
  manifest.side_panel?.default_icon, manifest.sidebar_action?.default_icon];
let wired = 0;
for (const set of iconSets) {
  if (!set || typeof set !== "object" || !Object.keys(set).length) continue;
  for (const p of Object.values(set)) {
    wired++;
    if (!existsSync(join(EXT, p))) fail(`manifest icon path "${p}" does not exist`);
  }
}
if (!wired) fail("manifest wires no icons at all");
else ok(`dual icons present; ${wired} manifest icon paths resolve on disk`);

// --- 5. Hint-key coverage -----------------------------------------------------------
const popupHtml = readFileSync(join(EXT, "popup.html"), "utf8");
let controls = 0;
for (const m of popupHtml.matchAll(/<(button|select)\b[^>]*>/g)) {
  controls++;
  const keyed = /data-hint-key="([^"]*)"/.exec(m[0]);
  if (!keyed || !keyed[1].trim()) fail(`popup.html: <${m[1]}> missing data-hint-key: ${m[0].slice(0, 70)}`);
}
const referenced = new Set();
for (const m of popupHtml.matchAll(/data-hint-key="([^"]+)"/g)) referenced.add(m[1]);
for (const file of walk(EXT).filter((f) => f.endsWith(".js"))) {
  const text = stripComments(readFileSync(file, "utf8"));
  for (const m of text.matchAll(/"hint\.[A-Za-z0-9]+"/g)) referenced.add(m[0].slice(1, -1));
}
for (const k of [...referenced].sort()) {
  if (!(k in en)) fail(`hint key "${k}" missing from en.json`);
  if (!(k in zh)) fail(`hint key "${k}" missing from zh-CN.json`);
}
ok(`${controls} popup controls keyed; ${referenced.size} hint.* keys resolve in both locales`);

// --- 6. Anti-golf (style=extract_not_golf): no golfed statement stacks --------------
const stripStrings = (text) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'(?:[^'\\]|\\.)*'/g, "''");
const topSemicolons = (line) => {
  let depth = 0;
  let n = 0;
  for (const c of stripStrings(line)) {
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === ";" && depth === 0) n++;
  }
  return n;
};
for (const dir of ["extension", "runner", "scripts"]) {
  for (const file of walk(join(ROOT, dir)).filter((f) => /\.(js|mjs)$/.test(f))) {
    stripComments(readFileSync(file, "utf8")).split("\n").forEach((line, i) => {
      const n = topSemicolons(line);
      if (n >= 3 && !line.includes("for (")) fail(`${relative(ROOT, file)} (line ${i + 1}): packs ${n} top-level statements`);
    });
  }
}
if (!failures) ok("anti-golf: no line packs 3+ top-level statements outside for(...) headers");

// --- Verdict ---------------------------------------------------------------------
if (failures) { console.error(`\n${failures} violation(s) found.`); process.exit(1); }
console.log("\nAudit clean: LOC ceiling, no dynamic HTML, locale parity, icon wiring, hint keys, anti-golf.");
