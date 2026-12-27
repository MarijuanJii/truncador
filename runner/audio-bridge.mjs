/**
 * Truncador — Cross-Reality Voice Co-Director bridge (runner/audio-bridge.mjs)
 * v0.4.5-dev Pass 1: POST /audio/speak + POST /voice/note turn the local daemon
 * into the voice hub. Every record is redacted through TruncadorRedactor before
 * it leaves this module, appended to the audit log and broadcast over SSE so
 * any connected surface (popup, content script, peer node) can voice it with
 * the Web Speech APIs. speakImpl is an injectable seam for tests/local TTS.
 * v0.5.0-dev Pass 1 adds Cross-OS Discord voice auto-ducking: opt-in
 * startDiscordAutoDuck()/stopDiscordAutoDuck() lower music/browser sink-inputs
 * 35% while Discord voice is active and smoothly restore them 600ms after it
 * ends — pactl/wpctl argument arrays only, never a shell interpreter.
 * Zero runtime npm dependencies; both routes inherit the runner's HMAC auth.
 */

import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

export const AUDIO_SPEAK_MAX_CHARS = 4000; // one utterance, never a whole transcript
export const VOICE_NOTE_MAX_CHARS = 2000; // a voice note is a thought, not a book
export const VOICE_NOTES_KEPT = 50; // bounded ring — memory never grows without limit

/** Cheap unique id: timestamp + monotonic counter (no crypto dependency needed). */
function nextId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Route factory for truncador-runner.mjs: (pathname, rawBody) → { status, body }.
 * `audit` is awaited when an AuditLog is supplied; `onEvent(record)` fires after
 * the audit append so SSE subscribers see speak/note records in order.
 */
export function createAudioBridge({ audit = null, onEvent = null, speakImpl = null } = {}) {
  const notes = []; // bounded ring of recent voice notes (newest last)

  return async function handle(pathname, rawBody) {
    let payload = {};
    try { payload = JSON.parse(rawBody || "{}"); } catch (err) { return { status: 400, body: { error: "BAD_JSON" } }; }

    if (pathname === "/audio/speak") {
      const raw = String((payload && payload.text) || "").trim();
      if (!raw) return { status: 400, body: { error: "TEXT_REQUIRED" } };
      const text = redactor.redactString(raw).slice(0, AUDIO_SPEAK_MAX_CHARS);
      const rec = {
        id: nextId("spk"), kind: "speak", text,
        lang: String((payload && payload.lang) || "").slice(0, 35), // BCP-47-ish cap
        rate: Number.isFinite(Number(payload && payload.rate)) ? Math.min(3, Math.max(0.5, Number(payload.rate))) : 1,
        createdAt: Date.now(),
      };
      if (audit) await audit.append({ type: "audio-speak", id: rec.id, chars: text.length });
      if (onEvent) onEvent(rec); // SSE broadcast — connected surfaces voice it
      if (speakImpl) { try { await speakImpl(rec); } catch (err) { /* local TTS is optional */ } }
      return { status: 200, body: { ok: true, queued: rec.id } };
    }

    if (pathname === "/voice/note") {
      const raw = String((payload && payload.text) || "").trim();
      if (!raw) return { status: 400, body: { error: "TEXT_REQUIRED" } };
      const text = redactor.redactString(raw).slice(0, VOICE_NOTE_MAX_CHARS);
      const rec = {
        id: nextId("vnt"), kind: "note", text,
        source: String((payload && payload.source) || "voice").slice(0, 40),
        createdAt: Date.now(),
      };
      notes.push(rec);
      while (notes.length > VOICE_NOTES_KEPT) notes.shift(); // bounded ring
      if (audit) await audit.append({ type: "voice-note", id: rec.id, chars: text.length });
      if (onEvent) onEvent(rec);
      return { status: 200, body: { ok: true, note: rec, recent: notes.length } };
    }

    return { status: 404, body: { error: "NOT_FOUND" } };
  };
}

// --- v0.5.0 Cross-OS Discord voice auto-ducking (opt-in) -----------------------------------

const execFileAsync = promisify(execFile); // argument arrays only — no shell, ever

export const DUCK_VOLUME_REDUCTION = 0.35; // music/browser sink-inputs drop 35% during Discord voice
export const DUCK_RESTORE_DELAY_MS = 600; // smooth restore kicks in this long after voice ends
const DISCORD_HINT = /discord/i;
const MEDIA_HINT = /(music|browser|chrome|chromium|firefox|brave|edge|spotify|mpv|vlc|stream|youtube|web)/i;

/** Active duck session (null when idle): backend + pre-duck volumes per sink-input. */
let duckSession = null;

async function defaultExec(file, args) {
  const run = await execFileAsync(file, args, { timeout: 4000, maxBuffer: 256 * 1024 });
  return String(run.stdout || "");
}

/** pactl percent from a JSON sink-input record (front-left is 0–65536 in PulseAudio scale). */
function pactlPercent(si) {
  const vol = si && si.volume ? si.volume : {};
  const raw = Number(vol["front-left"] != null ? vol["front-left"] : 65536);
  return Math.max(0, Math.min(100, Math.round((raw / 65536) * 100)));
}

const pactlBackend = {
  name: "pactl",
  async list(exec) {
    const out = JSON.parse(await exec("pactl", ["--format=json", "list", "sink-inputs"]));
    return (Array.isArray(out) ? out : []).map((si) => ({
      id: String(si && si.info ? si.info["sink-input.id"] : ""),
      name: String(si && si.info ? (si.info["application.name"] || si.info["node.name"] || "") : ""),
      percent: pactlPercent(si),
    })).filter((s) => s.id);
  },
  async set(exec, id, percent) {
    await exec("pactl", ["set-sink-input-volume", String(id), `${Math.round(percent)}%`]);
  },
};

const wpctlBackend = {
  name: "wpctl",
  async list(exec) {
    const out = await exec("wpctl", ["status"]);
    const rows = [];
    const re = /^\s*(\d+)\.\s+(.+?)\s+\[(\d(?:\.\d+)?)\]/gm; // "  52. Firefox [0.45]" stream lines
    let m = null;
    while ((m = re.exec(out)) !== null) rows.push({ id: m[1], name: m[2], percent: Math.round(Number(m[3]) * 100) });
    return rows;
  },
  async set(exec, id, percent) {
    await exec("wpctl", ["set-volume", String(id), (percent / 100).toFixed(2)]);
  },
};

/** Duck targets: media-ish sink-inputs, Discord itself excluded. */
function pickDuckTargets(streams) {
  const others = streams.filter((s) => !DISCORD_HINT.test(s.name));
  const hinted = others.filter((s) => MEDIA_HINT.test(s.name));
  return hinted.length > 0 ? hinted : others;
}

/** Best-effort restore of every pre-duck volume recorded in a session. */
async function restoreSession(exec, session) {
  for (const [id, orig] of session.originals) {
    try { await session.backend.set(exec, id, orig.percent); } catch (err) { /* keep restoring the rest */ }
  }
}

/**
 * Start ducking (Linux: pactl, falling back to wpctl). win32/darwin return a
 * clean os-native status — their OS/Discord comms layer already ducks. Never
 * throws for missing binaries: that path reports mode "unsupported-noop".
 * Options { platform, execImpl } are test seams; execImpl(file, args) → stdout.
 */
export async function startDiscordAutoDuck(opts = {}) {
  const platform = opts.platform || process.platform;
  if (platform !== "linux") return { ok: true, mode: "os-native", ducked: 0 };
  if (duckSession) return { ok: true, mode: duckSession.backend.name, ducked: duckSession.originals.size, resumed: true };
  const exec = opts.execImpl || defaultExec;
  let backend = null;
  let streams = [];
  for (const candidate of [pactlBackend, wpctlBackend]) {
    try { streams = await candidate.list(exec); backend = candidate; break; } catch (err) { /* ENOENT or daemon down → next */ }
  }
  if (!backend) return { ok: true, mode: "unsupported-noop", ducked: 0 };
  const session = { backend, originals: new Map() };
  try {
    for (const t of pickDuckTargets(streams)) {
      session.originals.set(t.id, { name: t.name, percent: t.percent });
      await session.backend.set(exec, t.id, Math.round(t.percent * (1 - DUCK_VOLUME_REDUCTION)));
    }
  } catch (err) {
    duckSession = null;
    await restoreSession(exec, session); // always undo partial ducks before surfacing the error
    return { ok: false, mode: backend.name, ducked: 0, error: String((err && err.message) || err) };
  }
  duckSession = session;
  return { ok: true, mode: backend.name, ducked: session.originals.size };
}

/**
 * Stop ducking: waits DUCK_RESTORE_DELAY_MS so the fade-out is smooth, then
 * restores every pre-duck volume. Idempotent — a second call is a no-op.
 */
export async function stopDiscordAutoDuck(opts = {}) {
  const exec = opts.execImpl || defaultExec;
  const delay = Number.isFinite(opts.restoreDelayMs) ? opts.restoreDelayMs : DUCK_RESTORE_DELAY_MS;
  const session = duckSession;
  if (!session) return { ok: true, mode: "no-op", restored: 0 };
  duckSession = null; // a fresh start() may begin while this restore is in flight
  await new Promise((resolve) => setTimeout(resolve, delay));
  const restored = session.originals.size;
  await restoreSession(exec, session);
  return { ok: true, mode: session.backend.name, restored };
}
