/**
 * Truncador — v0.4.5-dev Pass 1 tests (tests/v045-director-ledger-antibody.test.js)
 *
 * Run with: node --test tests/v045-director-ledger-antibody.test.js
 * Covers:
 *   - voice-director.js pure seams: [!SAY:]/[!ASK_VOICE:] parsing, stripping, utterance splitting.
 *   - audio-bridge.mjs routes: redaction, rate clamp, caps, BAD_JSON/TEXT_REQUIRED, note ring.
 *   - antibody-store.mjs immune memory: heal/quarantine thresholds, verdicts, persistence,
 *     corrupt-file recovery, bounded eviction.
 *   - boot-secret re-export from the runner (extraction kept tests/security-hardening-a green).
 *   - grand-ledger.js pure merge: project grouping, pin-first order, de-duplicated roll-ups.
 *   - Live runner over 127.0.0.1: signed /audio/speak + /voice/note, GET /antibodies wiring.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRunner, signRequest, resolveBootSecret } from "../runner/truncador-runner.mjs";
import { createAudioBridge, AUDIO_SPEAK_MAX_CHARS, VOICE_NOTES_KEPT } from "../runner/audio-bridge.mjs";
import { createAntibodyStore, ANTIBODY_HEAL_THRESHOLD, ANTIBODY_QUARANTINE_THRESHOLD, antibodyKey } from "../runner/antibody-store.mjs";

const req = createRequire(import.meta.url);
req("../extension/redactor.js"); // globalThis.TruncadorRedactor — voice-director redacts through it
req("../extension/voice-director.js");
req("../extension/grand-ledger.js");
const VD = globalThis.TruncadorVoiceDirector;
const GL = globalThis.TruncadorGrandLedger;

const SECRET = "test-secret-0123456789abcdef";

/** Signed headers for the runner's HMAC scheme: `${ts}.${method}.${path}.${body}`. */
function signedHeaders(secret, method, path, body = "", ts = Date.now()) {
  return {
    "content-type": "application/json",
    "x-truncador-sig": signRequest(secret, ts, method, path, body),
    "x-truncador-timestamp": String(ts),
  };
}

// --- voice-director pure seams ---------------------------------------------------------------

test("voice: parseDirectives finds [!SAY:] and [!ASK_VOICE:] tokens with positions", () => {
  const text = "Hi there [!SAY: Hello world] then [!ASK_VOICE: Which repo?] done";
  const found = VD.parseDirectives(text);
  assert.equal(found.length, 2);
  assert.deepEqual(found[0], { kind: "say", text: "Hello world", index: text.indexOf("[!SAY:") });
  assert.equal(found[1].kind, "ask_voice");
  assert.equal(found[1].text, "Which repo?");
  // Bare tokens (no colon) are allowed too.
  assert.deepEqual(VD.parseDirectives("a [!SAY] b"), [{ kind: "say", text: "", index: 2 }]);
  assert.deepEqual(VD.parseDirectives("no directives here"), []);
});

test("voice: stripDirectives removes tokens and collapses leftover whitespace", () => {
  const cleaned = VD.stripDirectives("Line one [!SAY: spoken] line two [!ASK_VOICE: q] end");
  assert.equal(cleaned, "Line one line two end");
  assert.equal(VD.stripDirectives(null), "");
});

test("voice: splitUtterances keeps short text whole and never drops oversized sentences", () => {
  assert.deepEqual(VD.splitUtterances("Short."), ["Short."]);
  assert.deepEqual(VD.splitUtterances(""), []);
  const long = `${"a".repeat(200)}. ${"b".repeat(300)}. ${"c".repeat(100)}.`;
  const parts = VD.splitUtterances(long);
  assert.ok(parts.length >= 2, "long text splits into multiple utterances");
  for (const p of parts) assert.ok(p.length <= VD.UTT_MAX_CHARS, `utterance over cap: ${p.length}`);
  // Hard-split path: one giant sentence with no bounds still comes out whole-content.
  const giant = "x".repeat(VD.UTT_MAX_CHARS * 2 + 10);
  const hard = VD.splitUtterances(giant);
  assert.ok(hard.length >= 2);
  assert.equal(hard.join("").length, giant.length); // nothing dropped
});

// --- audio-bridge routes (unit) ----------------------------------------------------------------

test("audio: /audio/speak redacts text, clamps rate, and rejects empty/bad payloads", async () => {
  const events = [];
  const handle = createAudioBridge({ onEvent: (r) => events.push(r), speakImpl: async () => {} });
  const ok = await handle("/audio/speak", JSON.stringify({ text: "hello", rate: 99, lang: "en-US" }));
  assert.equal(ok.status, 200);
  assert.ok(ok.body.ok && ok.body.queued.startsWith("spk-"));
  assert.equal(events[0].rate, 3, "rate clamped to 3"); // Math.min(3, ...)
  assert.equal(events[0].lang, "en-US");

  const empty = await handle("/audio/speak", JSON.stringify({ text: "   " }));
  assert.deepEqual(empty, { status: 400, body: { error: "TEXT_REQUIRED" } });
  const bad = await handle("/audio/speak", "{not json");
  assert.deepEqual(bad, { status: 400, body: { error: "BAD_JSON" } });
  const missing = await handle("/nope", "{}");
  assert.equal(missing.status, 404);

  // Redaction happens before anything leaves the module.
  const seen = [];
  const h2 = createAudioBridge({ onEvent: (r) => seen.push(r) });
  await h2("/audio/speak", JSON.stringify({ text: "key sk-".concat("A".repeat(40)) }));
  assert.ok(!seen[0].text.includes("sk-" + "A".repeat(40)), "secret-looking text was redacted");
});

test("audio: /voice/note keeps a bounded ring of the newest notes", async () => {
  const handle = createAudioBridge({});
  for (let i = 0; i < VOICE_NOTES_KEPT + 5; i += 1) {
    const r = await handle("/voice/note", JSON.stringify({ text: `note ${i}`, source: "test" }));
    assert.equal(r.status, 200);
    assert.equal(r.body.recent, Math.min(i + 1, VOICE_NOTES_KEPT));
  }
  const last = await handle("/voice/note", JSON.stringify({ text: "final" }));
  assert.equal(last.body.note.text, "final");
  assert.equal(last.body.recent, VOICE_NOTES_KEPT);
});

// --- antibody store ---------------------------------------------------------------------------

test("antibody: fail thresholds drive heal → quarantine verdicts; heal clears them", () => {
  const store = createAntibodyStore({});
  assert.equal(store.verdict("s1", "sig-a").status, "ok");
  store.recordFail("s1", "sig-a");
  assert.equal(store.verdict("s1", "sig-a").status, "ok", "1 fail is not yet actionable");
  store.recordFail("s1", "sig-a");
  assert.equal(store.verdict("s1", "sig-a").status, "heal");
  assert.ok(ANTIBODY_HEAL_THRESHOLD >= 2 && ANTIBODY_QUARANTINE_THRESHOLD > ANTIBODY_HEAL_THRESHOLD);
  store.recordFail("s1", "sig-a");
  store.recordFail("s1", "sig-a");
  assert.equal(store.verdict("s1", "sig-a").status, "quarantine");
  const healed = store.recordHeal("s1", "sig-a");
  assert.equal(healed.healed, true);
  assert.equal(healed.quarantined, false);
  assert.equal(store.verdict("s1", "sig-a").status, "ok", "healed signature is forgiven");
  assert.equal(store.recordHeal("ghost", "none"), null, "healing an unknown signature is a no-op");
  assert.equal(antibodyKey("s", "d"), "s|d");
});

test("antibody: memory persists to antibodies.json and survives a restart; corrupt file recovers", async () => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-ab-"));
  try {
    const a = createAntibodyStore({ dir });
    a.recordFail("step-x", "diff-1");
    a.recordFail("step-x", "diff-1");
    const b = createAntibodyStore({ dir }); // fresh instance reads the file back
    assert.equal(b.verdict("step-x", "diff-1").status, "heal");
    await writeFile(join(dir, "antibodies.json"), "{ corrupted!!", "utf8");
    const c = createAntibodyStore({ dir });
    assert.deepEqual(c.snapshot(), [], "corrupt file starts clean instead of crashing");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("antibody: bounded eviction keeps the map at ANTIBODY_MAX_SIGNATURES", () => {
  const store = createAntibodyStore({});
  for (let i = 0; i < 520; i += 1) store.recordFail(`s${i}`, `d${i}`);
  assert.ok(store.snapshot().length <= 500);
  assert.equal(store.verdict("s519", "d519").fails, 1, "newest signatures survive eviction");
});

// --- boot-secret re-export ---------------------------------------------------------------------

test("runner: resolveBootSecret is still exported after the boot-secret.mjs extraction", () => {
  assert.equal(typeof resolveBootSecret, "function");
  const prev = process.env.TRUNCADOR_SECRET;
  process.env.TRUNCADOR_SECRET = "pinned-secret-value";
  try {
    const secret = resolveBootSecret();
    assert.equal(secret.secret, "pinned-secret-value");
    assert.equal(secret.rotated, false, "env pin means no file rotation");
  } finally {
    if (prev === undefined) delete process.env.TRUNCADOR_SECRET; else process.env.TRUNCADOR_SECRET = prev;
  }
});

// --- grand ledger pure merge --------------------------------------------------------------------

test("ledger: mergeHierarchy groups by project, pin-first, de-duplicated roll-ups", () => {
  const tree = GL.mergeHierarchy([
    { id: "1", name: "old", project: "beta", added: "a\nb", changed: "x", gotchas: "trap", createdAt: "2026-01-01" },
    { id: "2", name: "new", project: "beta", added: ["a", "c"], changed: [], gotchas: "", pinned: true, createdAt: "2026-06-01" },
    { id: "3", name: "solo", project: "alpha", added: "z", createdAt: "2026-03-01" },
    null, // junk entries are ignored, never crash the merge
  ]);
  assert.equal(tree.total, 3);
  assert.deepEqual(tree.projects.map((p) => p.project), ["alpha", "beta"], "projects sorted A-Z");
  const beta = tree.projects.find((p) => p.project === "beta");
  assert.equal(beta.count, 2);
  assert.equal(beta.pinned, 1);
  assert.equal(beta.entries[0].name, "new", "pinned entry sorts first");
  // Pin-first order: pinned checkpoint's lines lead; "a" is de-duplicated across checkpoints.
  assert.deepEqual(beta.roll.added, ["a", "c", "b"]);
  assert.deepEqual(beta.roll.changed, ["x"]);
  assert.deepEqual(beta.roll.gotchas, ["trap"]);
  assert.deepEqual(GL.mergeHierarchy(null).projects, []);
});

test("ledger: renderLedgerText emits a plain-text tree for clipboard handoff", () => {
  const tree = GL.mergeHierarchy([{ id: "1", name: "cp", project: "p", depth: "deep", added: "one", pinned: true, createdAt: "2026-01-01" }]);
  const text = GL.renderLedgerText(tree);
  assert.match(text, /GRAND LEDGER — 1 checkpoint\(s\) \/ 1 project\(s\)/);
  assert.match(text, /\+ one/);
  assert.match(text, /• \[deep\] cp 📌/);
});

// --- live runner wiring -------------------------------------------------------------------------

test("runner: signed /audio/speak + /voice/note work; GET /antibodies exposes immune memory", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "truncador-v045-"));
  const runner = createRunner({ port: 0, secret: SECRET, auditDir: dir });
  await runner.listen();
  t.after(async () => { await runner.shutdown(); await rm(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${runner.port}`;

  const speakBody = JSON.stringify({ text: "hello from the test", lang: "en" });
  const okRes = await fetch(`${base}/audio/speak`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/audio/speak", speakBody), body: speakBody });
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).ok, true);

  const badSig = await fetch(`${base}/voice/note`, { method: "POST", headers: { "x-truncador-sig": "f".repeat(64), "x-truncador-timestamp": String(Date.now()) }, body: "{}" });
  assert.equal(badSig.status, 401);

  const noteBody = JSON.stringify({ text: "a thought", source: "unit-test" });
  const noteRes = await fetch(`${base}/voice/note`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/voice/note", noteBody), body: noteBody });
  assert.equal(noteRes.status, 200);
  assert.equal((await noteRes.json()).note.source, "unit-test");

  // Immune memory: record through the exposed store, read back over HTTP.
  runner.antibodies.recordFail("gate-1", "diff-42");
  const abRes = await fetch(`${base}/antibodies`, { headers: signedHeaders(SECRET, "GET", "/antibodies") });
  assert.equal(abRes.status, 200);
  const snap = (await abRes.json()).antibodies;
  assert.ok(Array.isArray(snap) && snap.length >= 1);
  assert.ok(snap.some((r) => r.stepId === "gate-1" && r.diffSignature === "diff-42"));

  // Oversized speak text is capped, not rejected — the bridge slices to AUDIO_SPEAK_MAX_CHARS.
  const huge = "y".repeat(AUDIO_SPEAK_MAX_CHARS + 500);
  const bigBody = JSON.stringify({ text: huge });
  const bigRes = await fetch(`${base}/audio/speak`, { method: "POST", headers: signedHeaders(SECRET, "POST", "/audio/speak", bigBody), body: bigBody });
  assert.equal(bigRes.status, 200);
});