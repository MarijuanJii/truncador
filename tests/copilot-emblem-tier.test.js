/**
 * Truncador — copilot emblem + tier rules tests (tests/copilot-emblem-tier.test.js)
 *
 * Covers: the strict SVG emblem sanitizer (fake DOMParser tree), model pill state
 * transitions, Free/Paid/Local tier redaction + turn-cadence rules, the modular
 * 1-task confirmation sheet plans, deterministic monogram/emblem generation, and
 * the beginner-friendly [!AUTO_DECIDE] prompt builder.
 *
 * Run with: node --test tests/copilot-emblem-tier.test.js
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const copilot = req("../extension/popup-copilot.js");

// --- Fake DOM tree (Node has no DOMParser; the sanitizer takes an injected one) --

function el(tagName, attrs = [], kids = []) {
  const node = {
    tagName,
    attributes: attrs.map(([name, value]) => ({ name, value: String(value) })),
    childNodes: kids,
    parentNode: null,
    removeAttribute(name) { this.attributes = this.attributes.filter((a) => a.name !== name); },
    removeChild(child) {
      const i = this.childNodes.indexOf(child);
      if (i >= 0) this.childNodes.splice(i, 1);
      child.parentNode = null;
    },
  };
  for (const k of kids) k.parentNode = node;
  return node;
}

function walk(node, out = []) {
  out.push(node);
  for (const k of node.childNodes) walk(k, out);
  return out;
}

function fakeParser(rootNode) {
  return {
    parseFromString(text, mime) {
      if (mime !== "image/svg+xml") throw new Error(`bad mime: ${mime}`);
      return { documentElement: rootNode, getElementsByTagName: () => walk(rootNode) };
    },
  };
}

const attrsOf = (node) => node.attributes.map((a) => a.name);
const tagsOf = (root) => walk(root).map((n) => n.tagName);

// --- sanitizeSvg(): strict SVG emblem sanitizer ------------------------------------

test("sanitizeSvg() strips <script> elements and on* attributes", () => {
  const script = el("script", [], []);
  const circle = el("circle", [["onload", "alert(1)"], ["fill", "#fff"]]);
  const root = el("svg", [["viewBox", "0 0 48 48"]], [script, circle]);
  const out = copilot.sanitizeSvg("<svg>…</svg>", fakeParser(root));
  assert.equal(out.ok, true);
  assert.equal(out.root, root);
  assert.deepEqual(tagsOf(root), ["svg", "circle"]); // script element removed
  assert.deepEqual(attrsOf(circle), ["fill"]); // onload stripped, fill kept
});

test("sanitizeSvg() removes blocked elements case-insensitively (foreignObject)", () => {
  const fo = el("foreignObject", [], [el("div")]);
  const root = el("svg", [], [fo]);
  assert.equal(copilot.sanitizeSvg("<svg/>", fakeParser(root)).ok, true);
  assert.deepEqual(tagsOf(root), ["svg"]); // foreignObject + its subtree removed
});

test("sanitizeSvg() strips external http(s)/data URLs but keeps relative ones", () => {
  const img = el("image", [
    ["href", "https://evil.example/x.png"],
    ["xlink:href", "data:image/png;base64,AA"],
    ["src", "http://tracker.example/p"],
  ]);
  const local = el("image", [["href", "assets/logo.svg"]]);
  const root = el("svg", [], [img, local]);
  copilot.sanitizeSvg("<svg/>", fakeParser(root));
  assert.deepEqual(attrsOf(img), []); // every external URL removed
  assert.deepEqual(attrsOf(local), ["href"]); // relative URL survives
});

test("sanitizeSvg() keeps a clean emblem tree fully intact", () => {
  const rect = el("rect", [["width", "48"], ["height", "48"], ["rx", "10"], ["fill", "#2dd4bf"]]);
  const circle = el("circle", [["cx", "20"], ["cy", "18"], ["r", "9"], ["fill", "#7c5cff"], ["opacity", "0.9"]]);
  const path = el("path", [["d", "M6 40 L18 32 L42 40 Z"], ["fill", "#7c5cff"]]);
  const root = el("svg", [["xmlns", "http://www.w3.org/2000/svg"], ["viewBox", "0 0 48 48"]], [rect, circle, path]);
  const out = copilot.sanitizeSvg(copilot.emblemSvg("My Project"), fakeParser(root));
  assert.equal(out.ok, true);
  assert.deepEqual(tagsOf(root), ["svg", "rect", "circle", "path"]);
  assert.equal(attrsOf(rect).length, 4); // nothing on a benign tree is touched
});

test("sanitizeSvg() rejects parsererror roots and bad inputs", () => {
  const out = copilot.sanitizeSvg("<svg/>", fakeParser(el("parsererror", [], [])));
  assert.deepEqual(out, { ok: false, reason: "not-svg" });
  const parser = fakeParser(el("svg"));
  assert.equal(copilot.sanitizeSvg(null, parser).reason, "bad-input");
  assert.equal(copilot.sanitizeSvg("<svg/>", null).reason, "bad-input");
  assert.equal(copilot.sanitizeSvg("<svg/>", {}).reason, "bad-input");
  const boom = { parseFromString() { throw new Error("boom"); } };
  assert.equal(copilot.sanitizeSvg("<svg/>", boom).reason, "parse-error");
});

// --- model pill state transitions ----------------------------------------------------

test("modelPillText() shows ⚪ when no model or halted, 🟢 … live otherwise", () => {
  assert.equal(copilot.modelPillText("", false), "⚪ No model in use");
  assert.equal(copilot.modelPillText(null, false), "⚪ No model in use");
  assert.equal(copilot.modelPillText("Gemini", false), "🟢 Gemini live");
  assert.equal(copilot.modelPillText("Gemini ⇄ Qwen4", false), "🟢 Gemini ⇄ Qwen4 live");
  assert.equal(copilot.modelPillText("Gemini ⇄ Qwen4", true), "⚪ No model in use"); // 🛑 Kill resets
});

// --- Free/Paid/Local tier rules --------------------------------------------------------

test("TIER_RULES encodes turn cadence, strict-anon lock and redaction tier", () => {
  assert.deepEqual(copilot.TIER_RULES.free, { turns: 10, strictAnon: true, tokenBudget: 6000, redactTier: "cloud" });
  assert.deepEqual(copilot.TIER_RULES.paid, { turns: 25, strictAnon: true, tokenBudget: 14000, redactTier: "cloud" });
  assert.deepEqual(copilot.TIER_RULES.local, { turns: null, strictAnon: false, tokenBudget: null, redactTier: "local" });
});

test("tierRules() defaults unknown tiers to the Free cadence", () => {
  assert.deepEqual(copilot.tierRules("enterprise"), copilot.TIER_RULES.free);
  assert.deepEqual(copilot.tierRules(undefined), copilot.TIER_RULES.free);
  assert.equal(copilot.tierRules("paid").turns, 25);
});

test("storage keys + task ids match the bridge/profiles contract", () => {
  assert.equal(copilot.HALTED_KEY, "truncador_halted");
  assert.equal(copilot.MODEL_KEY, "truncador_model");
  assert.equal(copilot.TIER_KEY, "truncador_copilot_tier");
  assert.equal(copilot.EMBLEM_KEY, "truncador_emblems");
  assert.deepEqual(copilot.TASK_IDS, ["emblem", "summarize", "blueprint", "bughunt", "tune"]);
});

// --- 1-task confirmation sheet plans -----------------------------------------------------

test("sheetPlan() gives every task title/impact/scope/revert + exactly 2 questions", () => {
  for (const id of copilot.TASK_IDS) {
    const plan = copilot.sheetPlan(id);
    assert.equal(plan.taskId, id);
    for (const field of ["title", "impact", "scope", "revert"]) {
      assert.ok(typeof plan[field] === "string" && plan[field].length > 0, `${id}.${field}`);
    }
    assert.equal(plan.questions.length, 2, id);
  }
});

test("sheetPlan() rejects unknown task ids", () => {
  assert.equal(copilot.sheetPlan("nope"), null);
  assert.equal(copilot.sheetPlan(undefined), null);
});

// --- deterministic monogram + emblem -------------------------------------------------------

test("monogram() takes up to two initials and falls back to TD", () => {
  assert.equal(copilot.monogram("My Cool Project"), "MC");
  assert.equal(copilot.monogram("solo"), "S");
  assert.equal(copilot.monogram(""), "TD");
  assert.equal(copilot.monogram("   "), "TD");
});

test("emblemSvg()/nameHash() are deterministic and well-formed", () => {
  assert.equal(copilot.nameHash("alpha"), copilot.nameHash("alpha"));
  assert.ok(Number.isInteger(copilot.nameHash("beta")) && copilot.nameHash("beta") >= 0);
  const svg = copilot.emblemSvg("Truncador");
  assert.equal(svg, copilot.emblemSvg("Truncador")); // same name → same emblem
  assert.notEqual(svg, copilot.emblemSvg("Other Project"));
  assert.ok(svg.startsWith("<svg ") && svg.includes('viewBox="0 0 48 48"') && svg.endsWith("</svg>"));
});

// --- [!AUTO_DECIDE] prompt builder -----------------------------------------------------------

test("buildPrompt() leads with [!AUTO_DECIDE] and Free-tier privacy/budget lines", () => {
  const plan = copilot.sheetPlan("summarize");
  const prompt = copilot.buildPrompt(plan, "MyProj", "free", ["first slice", "terse"]);
  assert.ok(prompt.startsWith("[!AUTO_DECIDE]"));
  assert.ok(prompt.includes("Task: 📝 AI Summarize & Annotate Slice"));
  assert.ok(prompt.includes("Project: MyProj"));
  assert.ok(prompt.includes("Answer 1: first slice"));
  assert.ok(prompt.includes("Answer 2: terse"));
  assert.ok(prompt.includes("Privacy: Strict Anonymize ON"));
  assert.ok(prompt.includes("Budget: 10 turns, ~6000 tokens."));
});

test("buildPrompt() reflects Paid cadence and Local-tier copy", () => {
  const plan = copilot.sheetPlan("tune");
  const paid = copilot.buildPrompt(plan, "", "paid", []);
  assert.ok(paid.includes("Budget: 25 turns, ~14000 tokens."));
  assert.ok(!paid.includes("Project:")); // empty project name is omitted
  const local = copilot.buildPrompt(plan, "P", "local", ["g"]);
  assert.ok(local.includes("Privacy: Local tier — everything stays on this device."));
  assert.ok(local.includes("Budget: local run — no cloud turn limit."));
});

test("buildPrompt() skips blank answers", () => {
  const prompt = copilot.buildPrompt(copilot.sheetPlan("emblem"), "P", "free", ["", "   "]);
  assert.ok(!prompt.includes("Answer"));
});
