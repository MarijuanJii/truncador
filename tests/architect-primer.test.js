/**
 * Truncador — Architect primer tests (tests/architect-primer.test.js)
 *
 * Run with: node --test tests/architect-primer.test.js
 * Covers the v0.6.0-dev protocol primer: every wire directive token must be
 * documented in the built primer, protocol.js must delegate to it, and
 * popup.html must load the helper after protocol.js.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const req = createRequire(__filename);
const ROOT = join(__dirname, "..");
const primer = req("../extension/protocol-primer.js");
const P = req("../extension/protocol.js");

// Every directive the Architect must know about, verbatim on the wire.
const REQUIRED_TOKENS = [
  "[!STEP_CONFIG]",
  "[!CONSTRAINTS:]",
  "[!THINKING:]",
  "[!CHECKPOINT]",
  "[!GRAND_CHECKPOINT]",
  "[!LEASE]",
  "[!SAY]",
  "[!ASK_VOICE]",
  "[!CADENCE:]",
  "[!SHIFT_ROLE]",
  "[!STAGE_HANDOFF]",
  "[/STAGE_HANDOFF]",
  "[!API_LOCK]",
  "[!POTENTIAL_PATTERN]",
];

test("catalog covers every required wire directive token", () => {
  const catalogTokens = primer.CATALOG.map((e) => e.token).join(" ");
  for (const token of REQUIRED_TOKENS) {
    assert.ok(catalogTokens.includes(token), `catalog missing ${token}`);
  }
});

test("built primer documents every token plus its hard facts", () => {
  const doc = primer.build();
  for (const token of REQUIRED_TOKENS) {
    assert.ok(doc.includes(token), `primer missing ${token}`);
  }
  // Facts an Architect must not violate, straight from the runtime modules.
  assert.ok(doc.includes("15 min"), "primer must state the default lease TTL");
  assert.ok(doc.includes("409 LEASE_CONFLICT"), "primer must state the conflict status");
  assert.ok(doc.includes("90 tokens"), "primer must state the CADENCE clamp");
  assert.ok(doc.includes("off|low|med|high|auto"), "primer must list THINKING levels");
  assert.ok(doc.includes("monotonically") || doc.includes("NARROW"),
    "primer must describe perms narrowing");
});

test("build() is deterministic and pure", () => {
  assert.equal(primer.build(), primer.build());
});

test("protocol.js delegates primer() to the loaded helper", () => {
  const built = P.primer();
  assert.ok(built.includes("# Truncador Architect Protocol Primer"));
  assert.ok(built.includes("[!API_LOCK]"));
});

test("popup.html loads protocol-primer.js right after protocol.js", () => {
  const html = readFileSync(join(ROOT, "extension/popup.html"), "utf8");
  const order = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const i = order.indexOf("protocol.js");
  assert.ok(i >= 0, "popup.html must load protocol.js");
  assert.equal(order[i + 1], "protocol-primer.js",
    "protocol-primer.js must load immediately after protocol.js");
});
