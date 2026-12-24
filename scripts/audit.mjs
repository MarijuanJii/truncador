/**
 * Truncador — pass audit (scripts/audit.mjs)
 *
 * Run with: node scripts/audit.mjs
 * Verifies the hard constraints for every release:
 *   1. Every source file stays within the ≤350 LOC ceiling (ARCHITECTURE.md).
 *   2. Zero dynamic HTML sinks (innerHTML / outerHTML / insertAdjacentHTML)
 *      anywhere in extension/ — DOM must be built with createElement + textContent.
 *   3. Locale bundles keep identical key sets and {{var}} parity.
 * Exits non-zero on any violation.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const EXT = join(ROOT, "extension");
const LOC_CEILING = 350;
const DYNAMIC_HTML = /innerHTML|outerHTML|insertAdjacentHTML/;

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
const sources = walk(EXT).filter((f) => /\.(js|css|html|json)$/.test(f));
for (const file of sources) {
  const loc = readFileSync(file, "utf8").split("\n").length;
  if (loc > LOC_CEILING) fail(`${relative(ROOT, file)} is ${loc} LOC (ceiling ${LOC_CEILING})`);
}
if (!failures) ok(`all ${sources.length} extension sources ≤ ${LOC_CEILING} LOC`);

// --- 2. No dynamic HTML sinks --------------------------------------------------
const stripComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
for (const file of walk(EXT).filter((f) => f.endsWith(".js"))) {
  const text = stripComments(readFileSync(file, "utf8"));
  text.split("\n").forEach((line, i) => {
    if (DYNAMIC_HTML.test(line)) fail(`${relative(ROOT, file)} (post-comment-strip line ${i + 1}): ${line.trim()}`);
  });
}
ok("no innerHTML/outerHTML/insertAdjacentHTML in extension JS");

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

// --- Verdict ---------------------------------------------------------------------
if (failures) { console.error(`\n${failures} violation(s) found.`); process.exit(1); }
console.log("\nAudit clean: LOC ceiling, no dynamic HTML, locale parity.");
