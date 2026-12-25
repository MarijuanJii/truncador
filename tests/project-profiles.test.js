/**
 * Truncador — project profiles + annotated slice tests (tests/project-profiles.test.js)
 *
 * Run with: node --test tests/project-profiles.test.js
 * Covers the pure helpers exported by popup-project-profiles.js: profile
 * persistence, Master Save classification, Normal vs. Comprehensive badges,
 * Auto vs. User note protection, the [!PROJECT_NOTE] opt-in guard, slice
 * filtering, and TruncadorRedactor sanitization on notes.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
req("../extension/redactor.js"); // sets globalThis.TruncadorRedactor for redactNote()
const PF = req("../extension/popup-project-profiles.js");

test("exports the documented constants and pure helpers", () => {
  assert.equal(PF.PROFILES_KEY, "truncador_project_profiles");
  assert.deepEqual(PF.SLICE_FILTERS, ["all", "comprehensive", "noted"]);
  for (const fn of [PF.init, PF.profileId, PF.sliceKind, PF.filterSlices, PF.mergeNote,
    PF.autoSliceNote, PF.withAutoNote, PF.parseCheckpointNote, PF.projectNoteBlock,
    PF.upsertProfile, PF.redactNote, PF.buildMasterSlice]) {
    assert.equal(typeof fn, "function");
  }
});

test("profileId() trims and normalizes project names", () => {
  assert.equal(PF.profileId("  webui  "), "webui");
  assert.equal(PF.profileId(""), "");
  assert.equal(PF.profileId(null), "");
});

test("sliceKind() classifies Normal vs. Comprehensive slices", () => {
  assert.equal(PF.sliceKind({ depth: "deep" }), "comprehensive");
  assert.equal(PF.sliceKind({ depth: "compact" }), "normal");
  assert.equal(PF.sliceKind({}), "normal");
  assert.equal(PF.sliceKind(null), "normal");
});

test("filterSlices() supports All | Comprehensive | Noted modes", () => {
  const list = [
    { id: 1, depth: "deep", note: "" },
    { id: 2, depth: "compact", note: "user note" },
    { id: 3, depth: "deep", note: "   " },
  ];
  assert.deepEqual(PF.filterSlices(list, "all").map((c) => c.id), [1, 2, 3]);
  assert.deepEqual(PF.filterSlices(list, "comprehensive").map((c) => c.id), [1, 3]);
  assert.deepEqual(PF.filterSlices(list, "noted").map((c) => c.id), [2]);
  assert.deepEqual(PF.filterSlices(null, "all"), []);
  assert.notEqual(PF.filterSlices(list, "all"), list); // returns a copy
});

test("mergeNote() never lets 🤖 auto notes overwrite ✍️ user notes", () => {
  const kept = PF.mergeNote({ note: "mine", noteAuthor: "user" }, { note: "auto summary", noteAuthor: "auto" });
  assert.deepEqual(kept, { note: "mine", noteAuthor: "user" });
  const replaced = PF.mergeNote({ note: "old auto", noteAuthor: "auto" }, { note: "new user", noteAuthor: "user" });
  assert.deepEqual(replaced, { note: "new user", noteAuthor: "user" });
});

test("mergeNote() clears on empty incoming and defaults the author to user", () => {
  assert.deepEqual(PF.mergeNote({ note: "x", noteAuthor: "user" }, { note: "   " }), { note: "", noteAuthor: null });
  assert.deepEqual(PF.mergeNote(null, { note: "hi" }), { note: "hi", noteAuthor: "user" });
});

test("autoSliceNote() builds a one-line summary; withAutoNote() protects user notes", () => {
  const cp = { name: "Fix login", added: "patched auth\n flow", changed: "", gotchas: "" };
  assert.equal(PF.autoSliceNote(cp), "Fix login — patched auth flow");
  assert.equal(PF.autoSliceNote({ name: "X" }), "X");
  assert.equal(PF.autoSliceNote({}), "(unnamed)");
  const withAuto = PF.withAutoNote({ id: 1, name: "N", added: "did things" });
  assert.equal(withAuto.noteAuthor, "auto");
  assert.equal(withAuto.note, "N — did things");
  const userCp = { id: 2, name: "N", note: "keep me", noteAuthor: "user" };
  assert.equal(PF.withAutoNote(userCp), userCp); // untouched, same reference
});

test("parseCheckpointNote() extracts note=\"...\" from [!CHECKPOINT: ...] lines", () => {
  const line = '[!CHECKPOINT: name="login fix" depth=compact note="blocked on staging"]';
  assert.equal(PF.parseCheckpointNote(line), "blocked on staging");
  assert.equal(PF.parseCheckpointNote('[!CHECKPOINT: name="no note here"]'), "");
  assert.equal(PF.parseCheckpointNote(null), "");
});

test("projectNoteBlock() only emits [!PROJECT_NOTE:] with the opt-in toggle", () => {
  const notes = "  keep UI stable  ";
  assert.equal(PF.projectNoteBlock(notes, {}), ""); // off by default
  assert.equal(PF.projectNoteBlock(notes, { allowAiProjectNotes: false }), "");
  assert.equal(PF.projectNoteBlock("", { allowAiProjectNotes: true }), "");
  assert.equal(PF.projectNoteBlock("   ", { allowAiProjectNotes: true }), "");
  assert.equal(PF.projectNoteBlock(notes, { allowAiProjectNotes: true }), '[!PROJECT_NOTE: "keep UI stable"]');
});

test("upsertProfile() is immutable and stamps projectId/name/updatedAt", () => {
  const map = {};
  const next = PF.upsertProfile(map, "  proj ", { description: "d" });
  assert.deepEqual(map, {}); // original untouched
  assert.equal(next["proj"].projectId, "proj");
  assert.equal(next["proj"].name, "proj");
  assert.equal(next["proj"].description, "d");
  assert.equal(next["proj"].notes, "");
  assert.equal(typeof next["proj"].updatedAt, "number");
  const patched = PF.upsertProfile(next, "proj", { notes: "n" });
  assert.equal(patched["proj"].description, "d"); // merge, not replace
  assert.equal(patched["proj"].notes, "n");
  assert.deepEqual(PF.upsertProfile(map, "", { description: "x" }), {}); // blank name ignored
});

test("saveProfile()/getProfile() roundtrip through truncador_project_profiles", async () => {
  const store = {};
  PF.init({
    getJson: async (key, fallback) => (key in store ? store[key] : fallback),
    store: { set: async (obj) => Object.assign(store, obj) },
    SETTINGS_KEY: "trunc_settings",
    t: (k) => k,
  });
  const saved = await PF.saveProfile("alpha", { description: "d1", notes: "n1" });
  assert.equal(saved.projectId, "alpha");
  const loaded = await PF.getProfile(" alpha ");
  assert.equal(loaded.description, "d1");
  assert.equal(loaded.notes, "n1");
  await PF.saveProfile("alpha", { notes: "n2" });
  const after = await PF.getProfile("alpha");
  assert.equal(after.description, "d1"); // patch merges
  assert.equal(after.notes, "n2");
  assert.ok(store[PF.PROFILES_KEY]["alpha"], "persisted under truncador_project_profiles");
  assert.equal(await PF.getProfile("missing"), null);
});

test("buildMasterSlice() marks Comprehensive ★ Master and appends opt-in project notes", () => {
  const cp = { name: "n", added: "base text", depth: "compact" };
  const profile = { notes: "stable notes" };
  const off = PF.buildMasterSlice(cp, profile, {});
  assert.equal(off.depth, "deep");
  assert.equal(off.master, true);
  assert.equal(off.added, "base text"); // guard off → no note block
  const on = PF.buildMasterSlice(cp, profile, { allowAiProjectNotes: true });
  assert.equal(on.added, 'base text\n[!PROJECT_NOTE: "stable notes"]');
  assert.equal(cp.depth, "compact"); // input not mutated
});

test("redactNote() sanitizes secrets via TruncadorRedactor", () => {
  const out = PF.redactNote("use key sk-proj-ABCDEFGHIJKLMNOP1234 in staging");
  assert.ok(out.includes("[REDACTED]"));
  assert.ok(!out.includes("sk-proj-ABCDEFGHIJKLMNOP1234"));
  assert.equal(PF.redactNote("plain note stays"), "plain note stays");
  assert.equal(PF.redactNote(null), "");
});
