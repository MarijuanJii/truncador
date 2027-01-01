/**
 * Truncador — session deck turn-cap tests (tests/v070-session-turn-cap.test.js)
 *
 * Run with: node --test tests/v070-session-turn-cap.test.js
 * Covers the v0.7.0 runaway-loop guard in runner/session-deck.mjs:
 *   - TRUNCADOR_SESSION_MAX_TURNS resolved at createSessionDeck (default 40).
 *   - The cap throws SESSION turn-cap error BEFORE incrementing turns.
 *   - Command responses keep the frozen { ok, sessionId, cmd } shape.
 *   - Fake spawns use pid:null so stop/shutdown fall back to proc.kill stubs —
 *     process group kills never touch a real PID from these tests.
 */

"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, mkdirSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createRequire } = require("node:module");

const req = createRequire(__filename);
const { createSessionDeck, DEFAULT_SESSION_MAX_TURNS, SESSION_CMDS } = req("../runner/session-deck.mjs");

/** One fake child process per launch; pid:null keeps every kill on the stub path. */
function fakeSpawns() {
  const procs = [];
  const spawnImpl = () => {
    const writes = [];
    const kills = [];
    const proc = {
      pid: null,
      stdin: { destroyed: false, write: (s) => writes.push(s) },
      stdout: { on() {} }, stderr: { on() {} },
      on() {}, kill: (sig) => kills.push(sig),
      writes, kills,
    };
    procs.push(proc);
    return proc;
  };
  return { spawnImpl, procs };
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "truncador-v070-deck-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("default cap is 40 and the throw fires before the counter increments", (t) => {
  const dir = tempDir(t);
  const { spawnImpl } = fakeSpawns();
  const deck = createSessionDeck({ spawnImpl });
  const { sessionId } = deck.launch({ cwd: dir });
  for (let i = 0; i < DEFAULT_SESSION_MAX_TURNS; i += 1) {
    assert.deepEqual(deck.command(sessionId, "/status"), { ok: true, sessionId, cmd: "/status" });
  }
  assert.throws(() => deck.command(sessionId, "/new"), /session turn cap reached \(40\)/);
  assert.equal(deck.list()[0].turns, DEFAULT_SESSION_MAX_TURNS, "the rejected call did not increment");
  assert.equal(deck.shutdown(), 1, "shutdown counts the live session");
  assert.deepEqual(deck.list(), []);
});

test("opts.maxTurns overrides the environment and list() tracks turns", (t) => {
  const dir = tempDir(t);
  process.env.TRUNCADOR_SESSION_MAX_TURNS = "2"; // must lose to the explicit option
  try {
    const { spawnImpl, procs } = fakeSpawns();
    const deck = createSessionDeck({ spawnImpl, maxTurns: 3 });
    const sub = join(dir, "b");
    mkdirSync(sub);
    const a = deck.launch({ cwd: dir });
    const b = deck.launch({ cwd: sub, sessionId: "sess-shared" });
    assert.equal(b.warning, null, "distinct cwds never collide");
    deck.command(a.sessionId, "/NEW"); // lower-cased on the wire
    assert.deepEqual(procs[0].writes, ["/new\n"], "commands route to the target session's stdin only");
    deck.command(b.sessionId, "/compact");
    deck.command(a.sessionId, "/undo");
    deck.command(a.sessionId, "/status"); // fills the 3-turn budget
    assert.throws(() => deck.command(a.sessionId, "/new"), /turn cap reached \(3\)/);
    assert.equal(deck.list().find((s) => s.sessionId === a.sessionId).turns, 3);
    assert.equal(deck.list().find((s) => s.sessionId === b.sessionId).turns, 1);
  } finally { delete process.env.TRUNCADOR_SESSION_MAX_TURNS; }
});

test("TRUNCADOR_SESSION_MAX_TURNS is read at createSessionDeck time", (t) => {
  const dir = tempDir(t);
  process.env.TRUNCADOR_SESSION_MAX_TURNS = "1";
  try {
    const { spawnImpl } = fakeSpawns();
    const deck = createSessionDeck({ spawnImpl });
    const { sessionId } = deck.launch({ cwd: dir });
    deck.command(sessionId, "/status");
    assert.throws(() => deck.command(sessionId, "/new"), /turn cap reached \(1\)/);
  } finally { delete process.env.TRUNCADOR_SESSION_MAX_TURNS; }
  // A garbage env value falls back to the 40-turn default rather than NaN-throws.
  process.env.TRUNCADOR_SESSION_MAX_TURNS = "not-a-number";
  try {
    const deck = createSessionDeck({ spawnImpl: fakeSpawns().spawnImpl });
    assert.doesNotThrow(() => deck.launch({ cwd: dir }));
  } finally { delete process.env.TRUNCADOR_SESSION_MAX_TURNS; }
});

test("rejected commands never consume a turn and unknown ids still throw", (t) => {
  const dir = tempDir(t);
  const deck = createSessionDeck({ spawnImpl: fakeSpawns().spawnImpl, maxTurns: 2 });
  const { sessionId } = deck.launch({ cwd: dir });
  assert.throws(() => deck.command(sessionId, "/rm -rf"), /unsupported slash command/);
  assert.equal(deck.list()[0].turns, 0, "an unsupported command is free");
  assert.throws(() => deck.command("sess-999", "/new"), /unknown session/);
  assert.deepEqual(SESSION_CMDS, ["/new", "/compact", "/undo", "/status"]);
});

test("launch validation: cwd required, must exist and be a directory; ids stay unique", (t) => {
  const dir = tempDir(t);
  const deck = createSessionDeck({ spawnImpl: fakeSpawns().spawnImpl });
  assert.throws(() => deck.launch({}), /cwd is required/);
  assert.throws(() => deck.launch({ cwd: join(dir, "nope") }), /cwd not found/);
  deck.launch({ sessionId: "dup", cwd: dir });
  assert.throws(() => deck.launch({ sessionId: "dup", cwd: dir }), /sessionId already active/);
});

test("shared cwd collision warns but still launches; stop() uses the stub kill path", (t) => {
  const dir = tempDir(t);
  const { spawnImpl, procs } = fakeSpawns();
  const deck = createSessionDeck({ spawnImpl });
  const first = deck.launch({ cwd: dir });
  const second = deck.launch({ cwd: dir });
  assert.equal(first.warning, null, "the first launch has nothing to collide with");
  assert.match(second.warning || "", /shared cwd collision/, "the colliding launch carries the warning");
  assert.deepEqual(deck.stop(first.sessionId), { ok: true, sessionId: first.sessionId, stopped: true });
  assert.deepEqual(procs[0].kills, ["SIGTERM"], "pid:null ⇒ stub kill, never process.kill(-pid)");
  assert.throws(() => deck.stop(first.sessionId), /unknown session/);
});
