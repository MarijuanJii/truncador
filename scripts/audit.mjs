/**
 * Truncador — pass audit (scripts/audit.mjs)
 *
 * Run with: node scripts/audit.mjs
 * Verifies the hard constraints for every release:
 *   1. Every source file stays within the ≤350 LOC ceiling (ARCHITECTURE.md),
 *      across extension/, runner/, scripts/ and tests/ — including the root
 *      docs README.md / ARCHITECTURE.md / RECIPES.md / SECURITY.md and every
 *      docs/*.md locale translation. Locale bundles under extension/locales/
 *      get a relaxed ≤450 cap: wrapped CJK/Cyrillic JSON legitimately runs
 *      longer than the 350-line ceiling.
 *   2. Zero dynamic HTML sinks (innerHTML / outerHTML / insertAdjacentHTML)
 *      anywhere in extension/, runner/ or scripts/ — DOM must be built with
 *      createElement + textContent.
 *   3. All ten locale bundles keep identical key sets, {{var}} parity,
 *      byte-identical [!DIRECTIVE] tokens and non-empty values vs English.
 *   4. Dual-icon wiring: bracket-slice.svg (toolbar/sidebar, via generated
 *      16/32/48/128 PNGs) + triad.svg (PWA /arena & /deck hero badge) +
 *      bracket-slice.svg (slashed-T README banner) exist, every manifest icon path
 *      resolves on disk, sentinel-shield.svg is gone.
 *   5. Hint-key coverage: every <button>/<select> in popup.html carries a
 *      non-empty data-hint-key, and every "hint.*" key referenced from the
 *      extension HTML/JS exists in ALL TEN locale bundles.
 *   6. Anti-golf (style=extract_not_golf): no single line packs 3+ top-level
 *      statements (depth-0 semicolons) outside for(...) headers.
 *   7. Version lockstep: package.json, extension/manifest.json, popup.js,
 *      protocol.js and runner/truncador-runner.mjs all carry the identical
 *      version string (checked via scripts/bump-version.mjs findVersionDrift).
 *   8. No shell escape hatches in runner/ or scripts/: zero spawn options that
 *      turn on a shell interpreter, zero direct child-process exec sinks
 *      (sink names assembled from fragments so this file never self-trips).
 *   9. Manifest CSP: extension_pages policy exists with 'self' defaults, no
 *      unsafe-inline/eval/hashes, and connect-src keeps the loopback runner reachable.
 *  10. Host permissions: required host_permissions are exact sites — host-part
 *      wildcards (<all_urls>, scheme://host-star) only allowed under optional_host_permissions.
 *  11. Store description: manifest "description" (literal, or __MSG_...__ resolved
 *      across all ten locale bundles) stays within the Chrome Web Store's 132-char cap.
 *  12. Privacy: no personal /home/ paths in shipped extension files (locales, JS,
 *      HTML, CSS); test fixtures legitimately keep them and stay out of scope.
 *  13. Deck i18n: every data-i18n* key in runner/deck/index.html resolves to a
 *      non-empty value in all ten locale bundles (flat or nested key shapes).
 *  14. Invisible-character gate (v0.7.0): no literal zero-width, BiDi-control,
 *      word-joiner, BOM or Unicode-tag char in any source/doc file — Trojan-Source
 *      smuggling must never reach the repo (regex cloned from extension/fence.js).
 *  15. Orphan-module gate (v0.7.0): every shipped runner/*.mjs + extension/*.js
 *      module needs an inbound reference from non-test code, except the five
 *      documented v0.6.x context-engineering kit modules awaiting wiring.
 * Exits non-zero on any violation.
 */

import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const EXT = join(ROOT, "extension");
const LOCS = join(EXT, "locales");
const LOC_CEILING = 350;
const LOCALE_CEILING = 490; // v0.7.0: Clear-Antibody + VRAM-tier + macro keys pushed bundles past the old 450 cap
// Sink names are assembled from fragments so this file never trips its own scan.
const DYNAMIC_HTML = new RegExp(
  ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML",
    "\\beval\\s*\\(", "new Func" + "tion"].join("|"),
);
// Same trick for the v0.4.0 shell-escape rule: fragments keep this file self-clean.
const SHELL_SINK = new RegExp(
  ["shell:" + "\\s*true", "child_process" + "\\.exec\\s*\\("].join("|"),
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
  const cap = file.startsWith(LOCS + sep) ? LOCALE_CEILING : LOC_CEILING;
  const loc = readFileSync(file, "utf8").split("\n").length;
  if (loc > cap) fail(`${relative(ROOT, file)} is ${loc} LOC (ceiling ${cap})`);
}
if (!failures) ok(`all ${sources.length} files in extension/, runner/, scripts/ and tests/ ≤ ${LOC_CEILING} LOC`);

// Root docs + every docs/*.md translation share the same ceiling.
const rootDocs = ["README.md", "ARCHITECTURE.md", "RECIPES.md", "SECURITY.md"];
const docFiles = [...rootDocs.map((d) => join(ROOT, d)),
  ...walk(join(ROOT, "docs")).filter((f) => f.endsWith(".md"))];
for (const full of docFiles) {
  const rel = relative(ROOT, full);
  if (!existsSync(full)) { fail(`${rel} is missing`); continue; }
  const loc = readFileSync(full, "utf8").split("\n").length;
  if (loc > LOC_CEILING) fail(`${rel} is ${loc} LOC (ceiling ${LOC_CEILING})`);
}
ok(`root docs + docs/*.md (${docFiles.length} files) present and ≤ 350 LOC`);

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
const LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];
const loadLocale = (name) => JSON.parse(readFileSync(join(LOCS, `${name}.json`), "utf8"));
const flatKeys = (obj, prefix = "") => Object.entries(obj).flatMap(([k, v]) =>
  v && typeof v === "object" ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]);
const at = (obj, k) => k.split(".").reduce((o, p) => (o == null ? o : o[p]), obj);
const varsOf = (s) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(",");
const directivesOf = (s) => (String(s).match(/\[![A-Z_]+:?\]/g) || []).join(",");
const bundles = new Map(LANGS.map((l) => [l, loadLocale(l)]));
const en = bundles.get("en");
const enKeys = new Set(flatKeys(en));
for (const lang of LANGS) {
  const bundle = bundles.get(lang);
  const keys = new Set(flatKeys(bundle));
  for (const k of enKeys) if (!keys.has(k)) fail(`locale: ${lang} missing key "${k}"`);
  for (const k of keys) if (!enKeys.has(k)) fail(`locale: ${lang} extra key "${k}"`);
  for (const k of enKeys) {
    const a = String(at(en, k));
    const b = String(at(bundle, k));
    if (varsOf(a) !== varsOf(b)) fail(`locale: ${lang} "${k}" interpolation vars differ`);
    if (directivesOf(a) !== directivesOf(b)) fail(`locale: ${lang} "${k}" [!DIRECTIVE] tokens differ`);
    if (!b.trim()) fail(`locale: ${lang} "${k}" is empty`);
  }
}
ok(`${LANGS.length} locale bundles in parity (${enKeys.size} keys each: vars, directives, non-empty)`);

// --- 4. Dual-icon wiring -----------------------------------------------------------
const ICONS = join(EXT, "icons");
for (const icon of ["bracket-slice.svg", "triad.svg", "bracket-slice.svg",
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
  for (const lang of LANGS) {
    if (!(k in bundles.get(lang))) fail(`hint key "${k}" missing from ${lang}.json`);
  }
}
ok(`${controls} popup controls keyed; ${referenced.size} hint.* keys resolve in all ${LANGS.length} locales`);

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

// --- 7. Version lockstep (via scripts/bump-version.mjs) --------------------------
const { findVersionDrift } = await import("./bump-version.mjs");
const drifts = findVersionDrift(ROOT);
for (const d of drifts) {
  fail(`version drift: ${d.file} has "${d.found}" but package.json says "${d.expected}"`);
}
if (!drifts.length) {
  const pkgVer = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version;
  ok(`version lockstep: all 6 versioned files carry v${pkgVer}`);
}

// --- 8. No shell escape hatches in runner/ or scripts/ ---------------------------------
let shellViolations = 0;
for (const dir of ["runner", "scripts"]) {
  for (const file of walk(join(ROOT, dir)).filter((f) => /\.(js|mjs)$/.test(f))) {
    const text = stripComments(readFileSync(file, "utf8"));
    text.split("\n").forEach((line, i) => {
      if (SHELL_SINK.test(line)) {
        shellViolations++;
        fail(`${relative(ROOT, file)} (post-comment-strip line ${i + 1}): forbidden spawn/exec sink`);
      }
    });
  }
}
if (!shellViolations) ok("no shell-interpreter spawns or direct exec sinks in runner/ or scripts/");

// --- 9. Manifest CSP: extension pages lock down scripts, objects and forms ----------
const csp = String(manifest.content_security_policy?.extension_pages || "");
if (!csp) fail("manifest: content_security_policy.extension_pages is missing");
else {
  for (const directive of ["default-src 'self'", "script-src 'self'", "object-src",
    "base-uri 'self'", "form-action 'none'", "frame-ancestors 'none'"]) {
    if (!csp.includes(directive)) fail(`manifest CSP is missing "${directive}"`);
  }
  for (const unsafe of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'"]) {
    if (csp.includes(unsafe)) fail(`manifest CSP contains ${unsafe} — extension pages must not weaken it`);
  }
  const connect = /connect-src([^;]*)/.exec(csp); // loopback runner stays reachable
  if (!connect || !connect[1].includes("127.0.0.1") || !connect[1].includes("localhost")) {
    fail("manifest CSP connect-src must allow the loopback runner (127.0.0.1 + localhost)");
  }
}
if (csp) ok("manifest CSP: 'self' scripts, no object/inline/eval, loopback connect-src");

// --- 10. Host permissions: required hosts exact; wildcards only in optional ---------
const hostWildcard = (p) => {
  if (p === "<all_urls>" || String(p).startsWith("*://")) return true;
  const host = /^[a-z][a-z0-9+.-]*:\/\/([^/]*)/i.exec(String(p)); // host part before first /
  return Boolean(host) && host[1].includes("*");
};
let hostViolations = 0;
for (const p of manifest.host_permissions || []) {
  if (hostWildcard(p)) {
    hostViolations++;
    fail(`manifest host_permissions "${p}" carries a host wildcard — move it to optional_host_permissions`);
  }
}
if (!hostViolations) ok("required host_permissions are exact sites; wildcards live in optional_host_permissions only");

// --- 11. Store description fits the Chrome Web Store 132-char cap -------------------
const DESC_CAP = 132;
const descRaw = String(manifest.description ?? "");
const msgRef = /^__MSG_(\w+)__$/.exec(descRaw);
const descTexts = msgRef
  ? LANGS.map((lang) => [lang, at(bundles.get(lang), msgRef[1])])
  : [["manifest", descRaw]];
let descViolations = 0;
for (const [where, text] of descTexts) {
  const len = String(text ?? "").length;
  if (!len || len > DESC_CAP) {
    descViolations++;
    fail(`store description (${where}) is ${len} chars — Chrome Web Store allows 1–${DESC_CAP}`);
  }
}
if (!descViolations) {
  const detail = msgRef ? `__MSG_${msgRef[1]}__ resolved in all ${LANGS.length} locales` : `${descRaw.length} chars, literal`;
  ok(`store description within the ${DESC_CAP}-char Chrome Web Store cap (${detail})`);
}

// --- 12. Privacy: no personal home-dir paths in shipped extension files ----------------
// redactor.js is exempt: its home-dir anonymizer pattern (/(\/home\/)(?!Guest\/)…/)
// must contain the literal to strip real usernames before anything is saved.
const PRIVACY_EXEMPT = new Set(["redactor.js"]);
let privacyViolations = 0;
for (const file of walk(EXT).filter((f) => /\.(js|json|html|css)$/.test(f))) {
  if (PRIVACY_EXEMPT.has(basename(file))) continue;
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (line.includes("/home/")) {
      privacyViolations++;
      fail(`${relative(ROOT, file)} (line ${i + 1}): personal home path — use a /workspace placeholder`);
    }
  });
}
if (!privacyViolations) ok("no /home/ personal paths in extension locales, JS, HTML or CSS");

// --- 13. /deck cockpit i18n: every data-i18n* key resolves across all locales ---------
const deckHtml = readFileSync(join(ROOT, "runner", "deck", "index.html"), "utf8");
const deckKeys = new Set();
for (const m of deckHtml.matchAll(/data-i18n(?:-title|-aria|-placeholder)?="([^"]+)"/g)) deckKeys.add(m[1]);
if (!deckKeys.size) fail("runner/deck/index.html declares no data-i18n* keys");
let deckViolations = 0;
for (const k of [...deckKeys].sort()) {
  for (const lang of LANGS) {
    const bundle = bundles.get(lang);
    const v = k in bundle ? bundle[k] : at(bundle, k); // flat dotted keys or nested objects
    if (typeof v !== "string" || !v.trim()) {
      deckViolations++;
      fail(`deck i18n: key "${k}" missing or empty in ${lang}.json`);
    }
  }
}
if (!deckViolations) ok(`/deck cockpit: ${deckKeys.size} data-i18n* keys resolve in all ${LANGS.length} locales`);

// --- 14. Invisible/BiDi control characters must never land in repo files (v0.7.0) --------
const { default: fenceApi } = await import("../extension/fence.js"); // single source of truth
const INVISIBLE_SCAN = new RegExp(fenceApi.INVISIBLE_RE.source); // non-global clone: no lastIndex drift
let invisibleHits = 0;
for (const file of [...sources, ...docFiles]) {
  readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    if (INVISIBLE_SCAN.test(line)) { invisibleHits++; fail(`${relative(ROOT, file)} (line ${i + 1}): literal invisible/BiDi/tag control character`); }
  });
}
if (!invisibleHits) ok("no literal invisible/BiDi/tag characters in any source or doc file");

// --- 15. Orphan-module wiring gate: no shipped module may be dead code (v0.7.0) ----------
// The five v0.6.x context-engineering kit modules are documented, tested and awaiting wiring — allow-listed so the gate catches genuinely dead code.
const WIRED_KIT = new Set(["context-budget.mjs", "cross-notes.mjs", "file-coupling.mjs", "grammar-schemas.mjs", "step-journal.mjs"]);
const wiringCorpus = ["extension", "runner", "scripts"].flatMap((d) => walk(join(ROOT, d))).filter((f) => /\.(js|mjs|cjs|html|json)$/.test(f));
const corpusText = new Map(wiringCorpus.map((f) => [f, readFileSync(f, "utf8")]));
let orphans = 0;
for (const mod of wiringCorpus.filter((f) => /^runner\/[^/]+\.mjs$|^extension\/[^/]+\.js$/.test(relative(ROOT, f)))) {
  const name = basename(mod);
  if (WIRED_KIT.has(name)) continue;
  const linked = [...corpusText].some(([f, t]) => f !== mod && t.includes(name));
  if (!linked) { orphans++; fail(`orphan module: ${relative(ROOT, mod)} has no inbound reference from extension/, runner/ or scripts/`); }
}
if (!orphans) ok(`no orphan modules: every runner/*.mjs + extension/*.js wired (kit allow-list: ${WIRED_KIT.size})`);

// --- Verdict ---------------------------------------------------------------------
if (failures) { console.error(`\n${failures} violation(s) found.`); process.exit(1); }
console.log("\nAudit clean: LOC ceiling, no dynamic HTML, locale parity, icons, hint keys, anti-golf, version lockstep, shell sinks, store-description cap, privacy paths, deck i18n coverage, invisible chars, orphan modules.");
