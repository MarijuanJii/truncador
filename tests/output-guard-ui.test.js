/**
 * Truncador — output guard + placeholder i18n tests (tests/output-guard-ui.test.js)
 *
 * Run with: node --test tests/output-guard-ui.test.js
 * Covers v0.3.1 Pass 1:
 *   1. scanRenderedAssistantOutput / scanText detections — truncated URLs,
 *      broken markdown badges, unclosed quotes, trailing `\` cut-offs and
 *      bash-in-fish syntax with deterministic auto-repair.
 *   2. renderGuardBadge builds the non-intrusive chip + "Copy Repaired
 *      Command" button with createElement/textContent only (fake DOM).
 *   3. data-i18n-placeholder translation through i18n.applyI18n().
 *   4. popup.html ships zero hardcoded English placeholders: every element
 *      with a placeholder= attribute also carries data-i18n-placeholder.
 *   5. All ten locale bundles define the new placeholder keys, non-empty.
 * Covers v0.3.1 Pass 2:
 *   6. Attribution footer in popup.html — author + repo links with
 *      target="_blank" rel="noopener noreferrer" and foot.* i18n keys.
 *   7. Alt+Shift+K keydown toggle wiring in content.js (halt/resume message)
 *      and popup.js (killTruncador toggle), plus the truncador:resume handler.
 *   8. popup-bridge.js START_CMD is "cd ~/truncador && npm run runner".
 *   9. foot.* key parity + every data-i18n key in popup.html resolves in all
 *      ten locale bundles.
 * Covers v0.3.1-dev Pass 3 + Pass 4:
 *  10. Dedicated full-width .topbar-kill-row under the title/hints row holds
 *      #kill-btn + #halted-badge + #model-pill, styled with flex-basis:100% /
 *      flex-wrap:wrap / max-width:100% so all three fit inside the locked 400px
 *      popup width in every locale (EN/DE/RU included).
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const Guard = require("../extension/output-guard.js");
const I18n = require("../extension/i18n.js");

const ROOT = join(__dirname, "..");
const LANGS = ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"];
const NEW_KEYS = [
  "hardware.customTokensPlaceholder", "profile.osPlaceholder", "profile.shellPlaceholder",
  "profile.hardwarePlaceholder", "profile.aistackPlaceholder", "profile.rulesPlaceholder",
  "checkpoints.namePlaceholder", "checkpoints.addedPlaceholder", "checkpoints.changedPlaceholder",
  "checkpoints.gotchasPlaceholder",
];

/** Minimal element stub: querySelectorAll over a flat list of fake nodes. */
function fakeRoot(units) {
  const nodes = units.map((u) => ({
    tagName: u.tagName, textContent: u.text, parentElement: u.parent || null,
  }));
  return { querySelectorAll: () => nodes };
}

// --- 1. Static analyzer -----------------------------------------------------------------------------

test("scanText flags truncated / bare-domain URLs without a deterministic repair", () => {
  const f = Guard.scanText("clone it from https://github.com/ or open http://127.0.0.1 later");
  assert.deepEqual(f.map((x) => x.kind), ["truncated-url", "truncated-url"]);
  assert.equal(f[0].text, "https://github.com/");
  assert.equal(f[0].repair, null); // we cannot guess the repo path
  assert.equal(f[1].text, "http://127.0.0.1");
  assert.deepEqual(Guard.scanText("ok: https://github.com/tye/truncador and http://127.0.0.1:8080/api"), []);
});

test("scanText flags malformed badges missing the outer [...] wrap and repairs them", () => {
  const linked = Guard.scanText("![badge](img.png)(https://target.example)");
  assert.equal(linked.length, 1);
  assert.equal(linked[0].kind, "broken-badge");
  assert.equal(linked[0].repair, "[![badge](img.png)](https://target.example)");
  const cut = Guard.scanText("!Build Status](https://img.shields.io/x.svg) done");
  assert.equal(cut.length, 1);
  assert.equal(cut[0].kind, "broken-badge");
  assert.equal(cut[0].repair, "[!Build Status](https://img.shields.io/x.svg)");
  // Correctly wrapped badges and standalone images stay clean.
  assert.deepEqual(Guard.scanText("[![badge](img.png)](https://target.example)"), []);
  assert.deepEqual(Guard.scanText("![alt](https://example.com/a.png)"), []);
});

test("scanText flags unclosed quotes and trailing line-continuation cut-offs", () => {
  const q = Guard.scanText('echo "hello world');
  assert.equal(q.length, 1);
  assert.equal(q[0].kind, "unclosed-quote");
  assert.equal(q[0].repair, 'echo "hello world"');
  const esc = Guard.scanText("npm run build \\");
  assert.equal(esc.length, 1);
  assert.equal(esc[0].kind, "trailing-escape");
  assert.equal(esc[0].repair, "npm run build");
  assert.deepEqual(Guard.scanText('echo "balanced" && printf `ok`'), []);
});

test("scanText flags bash-only syntax under fish and auto-repairs deterministically", () => {
  const env = Guard.scanText("FOO=bar make test");
  assert.equal(env.length, 1);
  assert.equal(env[0].kind, "bash-in-fish");
  assert.equal(env[0].repair, "env FOO=bar make test");
  const bg = Guard.scanText("(make test &)");
  assert.equal(bg.length, 1);
  assert.equal(bg[0].kind, "bash-in-fish");
  assert.equal(bg[0].repair, "make test &");
  // The same lines are valid bash: nothing is flagged when hostShell !== "fish".
  assert.deepEqual(Guard.scanText("FOO=bar make test\n(make test &)", "bash"), []);
  assert.deepEqual(Guard.scanText("make test", "fish"), []);
});

test("scanRenderedAssistantOutput walks code blocks and links, skipping code nested in pre", () => {
  const pre = { tagName: "PRE" };
  const root = fakeRoot([
    { tagName: "PRE", text: "FOO=bar make test", parent: null },
    { tagName: "CODE", text: "FOO=bar make test", parent: pre }, // duplicate of the pre above
    { tagName: "A", text: "https://github.com/", parent: null },
  ]);
  const findings = Guard.scanRenderedAssistantOutput(root, "fish");
  assert.deepEqual(findings.map((f) => f.kind), ["bash-in-fish", "truncated-url"]);
  assert.equal(findings[0].repair, "env FOO=bar make test");
  assert.ok(findings[0].node); // badge anchor preserved
  assert.deepEqual(Guard.scanRenderedAssistantOutput(null), []);
});

// --- 2. Non-intrusive badge (fake DOM) ----------------------------------------------------------------

test("renderGuardBadge builds chip + Copy Repaired Command button via createElement only", () => {
  const made = [];
  const doc = {
    createElement(tag) {
      const el = {
        tagName: tag, className: "", textContent: "", children: [], handlers: {},
        appendChild(c) { this.children.push(c); },
        addEventListener(ev, fn) { this.handlers[ev] = fn; },
      };
      made.push(el);
      return el;
    },
  };
  let copied = null;
  Object.defineProperty(globalThis, "navigator", {
    value: { clipboard: { writeText: async (t) => { copied = t; } } }, configurable: true,
  });
  let appended = null;
  const node = { after: (chip) => { appended = chip; } };
  const chip = Guard.renderGuardBadge({ kind: "bash-in-fish", repair: "env FOO=bar make test", node }, doc);
  assert.equal(appended, chip);
  assert.match(chip.textContent, /bash in fish/);
  assert.equal(chip.children.length, 1);
  const btn = chip.children[0];
  assert.equal(btn.tagName, "button");
  assert.equal(btn.textContent, "Copy Repaired Command");
  btn.handlers.click();
  assert.equal(copied, "env FOO=bar make test");
  // Unrepairable findings get the chip without a copy button.
  const chip2 = Guard.renderGuardBadge({ kind: "truncated-url", repair: null, node }, doc);
  assert.equal(chip2.children.length, 0);
});

// --- 3. data-i18n-placeholder translation ----------------------------------------------------------------

test("applyI18n localizes every [data-i18n-placeholder] node", () => {
  const en = JSON.parse(readFileSync(join(ROOT, "extension/locales/en.json"), "utf8"));
  const zh = JSON.parse(readFileSync(join(ROOT, "extension/locales/zh-CN.json"), "utf8"));
  const inst = I18n.createI18n(zh, en, "zh-CN");
  const applied = [];
  const fakeNode = {
    getAttribute: (a) => (a === "data-i18n-placeholder" ? "profile.osPlaceholder" : null),
    setAttribute: (name, value) => applied.push([name, value]),
  };
  inst.applyI18n({ querySelectorAll: (sel) => (sel === "[data-i18n-placeholder]" ? [fakeNode] : []) });
  assert.deepEqual(applied, [["placeholder", zh["profile.osPlaceholder"]]]);
  assert.notEqual(zh["profile.osPlaceholder"], en["profile.osPlaceholder"]); // really translated
});

// --- 4. popup.html carries zero hardcoded English placeholders ------------------------------------------

test("every placeholder= attribute in popup.html is paired with data-i18n-placeholder", () => {
  const html = readFileSync(join(ROOT, "extension/popup.html"), "utf8");
  const tags = html.match(/<[a-z]+[^>]*\bplaceholder="[^"]*"[^>]*>/gi) || [];
  assert.ok(tags.length >= 15, `expected the full placeholder set, found ${tags.length}`);
  for (const tag of tags) {
    assert.match(tag, /data-i18n-placeholder="[a-zA-Z.]+"/, `unlocalized placeholder in: ${tag.slice(0, 90)}`);
  }
});

// --- 5. Ten-locale parity for the new keys ------------------------------------------------------------------

test("all ten bundles define every new placeholder key with a non-empty value", () => {
  for (const l of LANGS) {
    const bundle = JSON.parse(readFileSync(join(ROOT, `extension/locales/${l}.json`), "utf8"));
    for (const k of NEW_KEYS) {
      assert.equal(typeof bundle[k], "string", `${l}.${k} missing`);
      assert.ok(bundle[k].trim().length > 0, `${l}.${k} is empty`);
    }
  }
});

// --- 6. v0.3.1 Pass 2: attribution footer -------------------------------------------------------------

const FOOT_KEYS = ["foot.builtBy", "foot.openSource"];

test("popup.html footer carries the attribution block with safe external links", () => {
  const html = readFileSync(join(ROOT, "extension/popup.html"), "utf8");
  const foot = /<footer class="foot">[\s\S]*?<\/footer>/.exec(html);
  assert.ok(foot, "missing footer.foot");
  const attrib = /<div class="attrib">[\s\S]*?<\/div>/.exec(foot[0]);
  assert.ok(attrib, "missing .attrib block inside footer.foot");
  assert.match(attrib[0], /data-i18n="foot\.builtBy"/);
  assert.match(attrib[0], /data-i18n="foot\.openSource"/);
  const links = attrib[0].match(/<a\b[^>]*>/g) || [];
  assert.equal(links.length, 2, `expected exactly two attribution links, found ${links.length}`);
  for (const tag of links) {
    assert.match(tag, /target="_blank"/, `link missing target: ${tag}`);
    assert.match(tag, /rel="noopener noreferrer"/, `link missing rel: ${tag}`);
  }
  assert.ok(links.some((t) => t.includes('href="https://github.com/MarijuanJii"')), "author link missing");
  assert.ok(links.some((t) => t.includes("https://github.com/MarijuanJii/truncador")), "repo link missing");
});

// --- 7. Alt+Shift+K halt/resume toggle ------------------------------------------------------------------

test("content.js toggles halt/resume on Alt+Shift+K and honors truncador:resume", () => {
  const src = readFileSync(join(ROOT, "extension/content.js"), "utf8");
  assert.match(src, /addEventListener\("keydown"/, "no keydown listener in content.js");
  assert.match(src, /e\.altKey[\s\S]{0,120}e\.shiftKey[\s\S]{0,120}KeyK/);
  assert.match(src, /halted \? "truncador:resume" : "truncador:halt"/, "toggle message missing");
  const idx = src.indexOf('msg.type === "truncador:resume"');
  assert.ok(idx >= 0, "content.js does not handle truncador:resume");
  const block = src.slice(idx, idx + 300);
  assert.match(block, /halted = false/, "resume handler must clear the halted flag");
  assert.match(block, /badge\.remove\(\)/, "resume handler must drop the HALTED badge");
});

test("popup.js routes Alt+Shift+K through the killTruncador toggle", () => {
  const src = readFileSync(join(ROOT, "extension/popup.js"), "utf8");
  assert.match(src, /e\.altKey && e\.shiftKey && e\.code === "KeyK"/);
  assert.match(src, /keydown[\s\S]{0,200}killTruncador\(\)/);
});

// --- 8. Start Runner clipboard command --------------------------------------------------------------------

test("popup-bridge.js copies the npm runner start command", () => {
  const src = readFileSync(join(ROOT, "extension/popup-bridge.js"), "utf8");
  assert.match(src, /const START_CMD = "cd ~\/truncador && npm run runner"/);
  assert.doesNotMatch(src, /"node runner\/truncador-runner\.mjs"/, "old direct-node command still present");
});

// --- 9. foot.* parity + full data-i18n resolution across ten locales ---------------------------------------

test("all ten bundles define foot.builtBy and foot.openSource with non-empty values", () => {
  const en = JSON.parse(readFileSync(join(ROOT, "extension/locales/en.json"), "utf8"));
  for (const l of LANGS) {
    const bundle = JSON.parse(readFileSync(join(ROOT, `extension/locales/${l}.json`), "utf8"));
    for (const k of FOOT_KEYS) {
      assert.equal(typeof bundle[k], "string", `${l}.${k} missing`);
      assert.ok(bundle[k].trim().length > 0, `${l}.${k} is empty`);
    }
  }
  // English must match the hardcoded fallback text shipped in popup.html.
  assert.equal(en["foot.builtBy"], "Built by");
  assert.equal(en["foot.openSource"], "Open Source");
});

test("every data-i18n key in popup.html resolves non-empty in all ten bundles", () => {
  const html = readFileSync(join(ROOT, "extension/popup.html"), "utf8");
  const keys = [...new Set([...html.matchAll(/data-i18n="([^"]+)"/g)].map((m) => m[1]))];
  assert.ok(keys.length >= 100, `expected the full i18n key set, found ${keys.length}`);
  for (const l of LANGS) {
    const bundle = JSON.parse(readFileSync(join(ROOT, `extension/locales/${l}.json`), "utf8"));
    for (const k of keys) {
      assert.equal(typeof bundle[k], "string", `${l}.${k} missing`);
      assert.ok(bundle[k].trim().length > 0, `${l}.${k} is empty`);
    }
  }
});

// --- 10. v0.3.1-dev Pass 4: kill row carries kill + halted + model pills ----------------------------

test("popup.html moves #kill-btn + #halted-badge + #model-pill into a dedicated .topbar-kill-row", () => {
  const html = readFileSync(join(ROOT, "extension/popup.html"), "utf8");
  const header = html.slice(html.indexOf('class="topbar"'), html.indexOf("</header>"));
  assert.ok(header.length > 0, "popup.html has no top bar header");

  // The row exists and holds the kill button, the blinking HALTED pill and the model pill.
  const rowStart = header.indexOf('<div class="topbar-kill-row">');
  assert.ok(rowStart >= 0, "missing .topbar-kill-row div in the top bar");
  const row = header.slice(rowStart, header.indexOf("</div>", rowStart));
  assert.match(row, /id="kill-btn"/);
  assert.match(row, /id="halted-badge"/);
  assert.match(row, /id="model-pill"/);

  // It sits directly beneath the .topbar-row carrying brand + version + hints pill.
  const pillRow = header.indexOf('<div class="topbar-row">');
  assert.ok(pillRow >= 0 && pillRow < rowStart, "kill row must follow the title/hints row");
  const pillRowBlock = header.slice(pillRow, rowStart);
  assert.match(pillRowBlock, /id="hints-pill"/);
  assert.doesNotMatch(pillRowBlock, /id="model-pill"/, "model-pill moved to the kill row in Pass 4");

  // .topbar-actions keeps only version + hints; kill and model pills live elsewhere.
  const actions = header.slice(header.indexOf('<div class="topbar-actions">'), rowStart);
  assert.doesNotMatch(actions, /id="kill-btn"/, "kill-btn must be out of .topbar-actions");
  assert.doesNotMatch(actions, /id="model-pill"/, "model-pill must be out of .topbar-actions");
});

test("popup.css gives .topbar-kill-row a wrapping full-width flex layout", () => {
  const css = readFileSync(join(ROOT, "extension/popup.css"), "utf8");
  const start = css.indexOf(".topbar-kill-row {");
  assert.ok(start >= 0, "popup.css has no .topbar-kill-row rule");
  const rule = css.slice(start, css.indexOf("}", start));
  for (const decl of [
    /display:\s*flex/,
    /align-items:\s*center/,
    /gap:\s*8px/,
    /flex-wrap:\s*wrap/,
    /flex-basis:\s*100%/,
    /width:\s*100%/,
    /max-width:\s*100%/,
    /box-sizing:\s*border-box/,
  ]) {
    assert.match(rule, decl, `.topbar-kill-row missing ${decl}`);
  }
});

test("popup-pro.css wraps .topbar-row and lets #model-pill wrap inside 400px", () => {
  const css = readFileSync(join(ROOT, "extension/popup-pro.css"), "utf8");
  const rowStart = css.indexOf(".topbar-row {");
  assert.ok(rowStart >= 0, "popup-pro.css has no .topbar-row rule");
  const rowRule = css.slice(rowStart, css.indexOf("}", rowStart));
  for (const decl of [/flex-wrap:\s*wrap/, /max-width:\s*100%/, /box-sizing:\s*border-box/]) {
    assert.match(rowRule, decl, `.topbar-row missing ${decl}`);
  }
  const pillStart = css.indexOf("#model-pill {");
  assert.ok(pillStart >= 0, "popup-pro.css has no #model-pill rule");
  const pillRule = css.slice(pillStart, css.indexOf("}", pillStart));
  assert.match(pillRule, /max-width:\s*100%/, "#model-pill missing max-width:100%");
  assert.match(pillRule, /white-space:\s*normal/, "#model-pill must wrap (white-space:normal)");
});
