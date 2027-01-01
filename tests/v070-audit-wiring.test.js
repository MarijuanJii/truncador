/**
 * Truncador — orphan-module wiring audit tests (tests/v070-audit-wiring.test.js)
 *
 * Run with: node --test tests/v070-audit-wiring.test.js
 * Replicates audit.mjs gate 15 (which exports nothing, so `walk` is re-implemented
 * here verbatim): every top-level runner/*.mjs and extension/*.js must have an
 * inbound basename reference from the extension/runner/scripts corpus, unless it
 * is one of the five documented context-engineering kit modules (WIRED_KIT).
 *   - The real repo currently has zero orphans.
 *   - A synthetic tree proves the check is not vacuous: an unreferenced module is
 *     flagged, a referenced one passes, and a WIRED_KIT name is skipped.
 *   - The v0.7.0 modules (model-policy, diff-critic, fence) are each wired by name.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, relative, basename } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WIRED_KIT = new Set(["context-budget.mjs", "cross-notes.mjs", "file-coupling.mjs", "grammar-schemas.mjs", "step-journal.mjs"]);

/** Verbatim copy of audit.mjs walk(): recursive file listing, no exclusions. */
function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Gate-15 core: returns the orphan module paths found in a root directory. */
function findOrphans(root) {
  const corpus = ["extension", "runner", "scripts"].flatMap((d) => walk(join(root, d))).filter((f) => /\.(js|mjs|cjs|html|json)$/.test(f));
  const corpusText = new Map(corpus.map((f) => [f, readFileSync(f, "utf8")]));
  const orphans = [];
  for (const mod of corpus.filter((f) => /^runner\/[^/]+\.mjs$|^extension\/[^/]+\.js$/.test(relative(root, f)))) {
    const name = basename(mod);
    if (WIRED_KIT.has(name)) continue;
    const linked = [...corpusText].some(([f, t]) => f !== mod && t.includes(name));
    if (!linked) orphans.push(relative(root, mod));
  }
  return orphans.sort();
}

test("real repo: every shipped runner/*.mjs + extension/*.js is wired (zero orphans)", () => {
  assert.deepEqual(findOrphans(ROOT), [], "audit gate 15 must stay clean");
});

test("the five WIRED_KIT modules really exist on disk (allow-list hides no phantoms)", () => {
  for (const name of WIRED_KIT) {
    assert.ok(statSync(join(ROOT, "runner", name)).isFile(), `runner/${name} exists`);
  }
});

test("v0.7.0 modules are wired by name into their consumers", () => {
  const text = (rel) => readFileSync(join(ROOT, rel), "utf8");
  assert.match(text("runner/truncador-runner.mjs"), /model-policy/, "runner imports the policy module");
  assert.match(text("runner/deck-routes.mjs"), /diff-critic/, "deck routes wire the skeptic critic");
  assert.match(text("extension/background.js"), /fence\.js|stripInvisibleUnicode/, "background wires the stripper");
});

test("synthetic tree: unreferenced modules are flagged, referenced ones and kit names pass", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "truncador-v070-wiring-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const d of ["extension", "runner", "scripts"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "runner", "orphan.mjs"), "export const dead = 1;\n");
  writeFileSync(join(dir, "runner", "cross-notes.mjs"), "export const kit = 1; // allow-listed name\n");
  writeFileSync(join(dir, "runner", "wired.mjs"), "export const live = 1;\n");
  writeFileSync(join(dir, "extension", "app.js"), "// references wired.mjs below\n");
  writeFileSync(join(dir, "extension", "popup.html"), '<script src="app.js"></script><script src="wired.mjs"></script>\n');
  assert.deepEqual(findOrphans(dir), ["runner/orphan.mjs"], "only the genuinely dead module is flagged");
});
