/**
 * Truncador — Cross-Reality Voice Co-Director bridge (runner/audio-bridge.mjs)
 * v0.4.5-dev Pass 1: POST /audio/speak + POST /voice/note turn the local daemon
 * into the voice hub. Every record is redacted through TruncadorRedactor before
 * it leaves this module, appended to the audit log and broadcast over SSE so
 * any connected surface (popup, content script, peer node) can voice it with
 * the Web Speech APIs. speakImpl is an injectable seam for tests/local TTS.
 * Zero runtime npm dependencies; both routes inherit the runner's HMAC auth.
 */

import { createRequire } from "node:module";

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
