/**
 * Truncador — multi-session deck (runner/session-deck.mjs)
 * v0.2.3: launch and drive long-lived `opencode` sessions pinned to a working
 * directory (cwd). Each session gets a deterministic sessionId + pid; slash
 * commands (/new /compact /undo /status) are written strictly to the target
 * session's stdin. v0.7.0: a per-session command cap (TRUNCADOR_SESSION_MAX_TURNS,
 * default 40, counted over the session lifetime) halts runaway loops with a
 * SESSION_TURN_CAP error — relaunch or stop the session to start over.
 * Zero runtime npm dependencies (node:child_process, node:fs).
 */

import { spawn as nodeSpawn } from "node:child_process";
import { statSync } from "node:fs";

export const SESSION_CMDS = ["/new", "/compact", "/undo", "/status"];
export const DEFAULT_SESSION_MAX_TURNS = 40; // v0.7.0: per-session command cap (runaway-loop guard)
const DEFAULT_BIN = process.env.TRUNCADOR_OPENCODE_BIN || "opencode";
const TAIL_BYTES = 4096; // retained stdout/stderr tail per session (debug aid)

/**
 * Create a session deck. Options: { spawnImpl, bin } — `spawnImpl` is injected
 * by tests so no real `opencode` binary is required. Returns
 * { launch, command, stop, list, shutdown }.
 */
export function createSessionDeck(opts = {}) {
  const spawnImpl = opts.spawnImpl || nodeSpawn;
  const bin = opts.bin || DEFAULT_BIN;
  const envMax = Number(opts.maxTurns === undefined ? process.env.TRUNCADOR_SESSION_MAX_TURNS : opts.maxTurns);
  const maxTurns = Number.isFinite(envMax) && envMax > 0 ? Math.floor(envMax) : DEFAULT_SESSION_MAX_TURNS;
  const sessions = new Map(); // sessionId → { proc, cwd, pid, startedAt, tail, error, turns }
  let counter = 0;

  /** Spawn `bin` with cwd pinned; deterministic `sess-NNN` id unless given one. */
  function launch({ cwd, sessionId } = {}) {
    const dir = String(cwd == null ? "" : cwd).trim();
    if (!dir) throw new Error("session/launch: cwd is required");
    let st = null;
    try { st = statSync(dir); } catch (err) { throw new Error(`cwd not found: ${dir}`); }
    if (!st.isDirectory()) throw new Error(`cwd is not a directory: ${dir}`);
    const id = String(sessionId == null ? "" : sessionId).trim() || `sess-${String(++counter).padStart(3, "0")}`;
    if (sessions.has(id)) throw new Error(`sessionId already active: ${id}`);
    const collision = [...sessions.values()].find((s) => s.cwd === dir);
    const warning = collision
      ? `shared cwd collision: session ${collision.sessionId || "?"} already runs in ${dir}`
      : null;
    const proc = spawnImpl(bin, [], { cwd: dir, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    const entry = { sessionId: id, proc, cwd: dir, pid: proc.pid || null, startedAt: new Date().toISOString(), tail: "", error: null, turns: 0 };
    sessions.set(id, entry);
    proc.on("error", (err) => { entry.error = String((err && err.message) || err); });
    proc.on("exit", () => { if (sessions.get(id) === entry) sessions.delete(id); });
    const keepTail = (chunk) => { entry.tail = `${entry.tail}${chunk}`.slice(-TAIL_BYTES); };
    if (proc.stdout) proc.stdout.on("data", (d) => keepTail(String(d)));
    if (proc.stderr) proc.stderr.on("data", (d) => keepTail(String(d)));
    return { sessionId: id, pid: entry.pid, cwd: dir, bin, warning };
  }

  /** Write one allowed slash command to the target session's stdin only. */
  function command(sessionId, cmd) {
    const id = String(sessionId == null ? "" : sessionId).trim();
    const entry = sessions.get(id);
    if (!entry) throw new Error(`unknown session: ${id}`);
    if (entry.error) throw new Error(`session ${id} failed to start: ${entry.error}`);
    const c = String(cmd == null ? "" : cmd).trim().toLowerCase();
    if (!SESSION_CMDS.includes(c)) throw new Error(`unsupported slash command: ${cmd}`);
    if (!entry.proc.stdin || entry.proc.stdin.destroyed) throw new Error(`session stdin closed: ${id}`);
    if (entry.turns >= maxTurns) throw new Error(`session turn cap reached (${maxTurns}): ${id} — stop or relaunch the session`); // v0.7.0 runaway guard
    entry.turns += 1;
    entry.proc.stdin.write(`${c}\n`);
    return { ok: true, sessionId: id, cmd: c };
  }

  /** Cleanly stop one session: SIGTERM its process group, then drop it from the deck. */
  function stop(sessionId) {
    const id = String(sessionId == null ? "" : sessionId).trim();
    const entry = sessions.get(id);
    if (!entry) throw new Error(`unknown session: ${id}`);
    try {
      if (entry.pid) process.kill(-entry.pid, "SIGTERM"); // detached spawn ⇒ group kill
      else if (entry.proc && entry.proc.kill) entry.proc.kill("SIGTERM");
    } catch (err) { /* already gone */ }
    sessions.delete(id);
    return { ok: true, sessionId: id, stopped: true };
  }

  /** Snapshot of live sessions (id, pid, cwd, start time, command turns used). */
  function list() {
    return [...sessions.values()].map((s) => ({
      sessionId: s.sessionId, pid: s.pid, cwd: s.cwd, startedAt: s.startedAt, turns: s.turns,
    }));
  }

  /** Kill every live session process group; used on daemon shutdown. */
  function shutdown() {
    let killed = 0;
    for (const entry of sessions.values()) {
      try {
        if (entry.pid) process.kill(-entry.pid, "SIGKILL");
        else if (entry.proc && entry.proc.kill) entry.proc.kill("SIGKILL");
        killed += 1;
      } catch (err) { /* already gone */ }
    }
    sessions.clear();
    return killed;
  }

  return { launch, command, stop, list, shutdown };
}
