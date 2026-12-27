/**
 * Truncador — Cross-Reality Voice Co-Director (extension/voice-director.js)
 * v0.4.5-dev Pass 1: parses [!SAY:] / [!ASK_VOICE:] directives out of assistant
 * replies and voices them with the browser Web Speech APIs — speechSynthesis for
 * TTS, SpeechRecognition for one-shot STT. Parsing/splitting seams are pure and
 * exported so Node tests run headless; synth/recognition impls are injectable.
 * Text is redacted through TruncadorRedactor before it ever reaches a speaker.
 * Zero npm dependencies; no dynamic HTML anywhere (textContent only).
 */

"use strict";

(() => {
  const SAY_MAX_CHARS = 4000; // same cap as the runner audio-bridge: one utterance, never a transcript
  const UTT_MAX_CHARS = 240; // speechSynthesis truncates long utterances → split at sentence bounds

  const redactorRef = () => (globalThis.TruncadorRedactor && globalThis.TruncadorRedactor.redactString)
    ? globalThis.TruncadorRedactor.redactString : (s) => String(s == null ? "" : s);

  /**
   * Parse [!SAY: text] / [!ASK_VOICE: text] directives (bare tokens allowed).
   * Pure. @returns {Array<{kind: "say"|"ask_voice", text: string, index: number}>}
   */
  function parseDirectives(text) {
    const src = String(text == null ? "" : text);
    const re = /\[!(SAY|ASK_VOICE)(?::\s*([\s\S]*?))?\]/g;
    const out = [];
    let m;
    while ((m = re.exec(src)) !== null) {
      out.push({ kind: m[1] === "SAY" ? "say" : "ask_voice", text: String(m[2] || "").trim(), index: m.index });
    }
    return out;
  }

  /** Remove directive tokens so the remaining prose stays clean. Pure. */
  function stripDirectives(text) {
    const cleaned = String(text == null ? "" : text).replace(/\[!(?:SAY|ASK_VOICE)(?::[^\]]*)?\]/g, "");
    return cleaned.replace(/[ \t]{2,}/g, " ").trim();
  }

  /** Split long text into ≤UTT_MAX_CHARS utterances at sentence/newline bounds. Pure. */
  function splitUtterances(text) {
    const src = String(text == null ? "" : text).trim();
    if (!src) return [];
    if (src.length <= UTT_MAX_CHARS) return [src];
    const sentences = src.split(/(?<=[.!?。！？])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
    const out = [];
    let cur = "";
    for (const s of sentences) {
      cur = cur ? `${cur} ${s}` : s;
      while (cur.length > UTT_MAX_CHARS) { // one oversized sentence → hard-split, never drop
        out.push(cur.slice(0, UTT_MAX_CHARS));
        cur = cur.slice(UTT_MAX_CHARS);
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function getSpeech() { return typeof globalThis.speechSynthesis !== "undefined" ? globalThis.speechSynthesis : null; }

  function getRecognitionCtor() {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    return g.SpeechRecognition || g.webkitSpeechRecognition || null;
  }

  /**
   * Speak text via TTS. Redacts first, splits into utterances, queues them.
   * @param {object} opts { lang, rate, synth, UtteranceCtor } — impls injectable for tests.
   */
  function speak(text, opts = {}) {
    const synth = opts.synth || getSpeech();
    const Utts = opts.UtteranceCtor || (typeof globalThis.SpeechSynthesisUtterance !== "undefined" ? globalThis.SpeechSynthesisUtterance : null);
    if (!synth || !Utts) return { ok: false, spoken: 0, reason: "UNSUPPORTED" };
    const clean = redactorRef()(String(text == null ? "" : text)).slice(0, SAY_MAX_CHARS).trim();
    const parts = splitUtterances(clean);
    if (!parts.length) return { ok: true, spoken: 0 };
    const rate = Number.isFinite(Number(opts.rate)) ? Math.min(3, Math.max(0.5, Number(opts.rate))) : 1;
    for (const p of parts) {
      const u = new Utts(p);
      if (opts.lang) u.lang = String(opts.lang);
      u.rate = rate;
      synth.speak(u);
    }
    return { ok: true, spoken: parts.length };
  }

  /** Cancel anything queued/playing. */
  function stopSpeaking(opts = {}) {
    const synth = opts.synth || getSpeech();
    if (synth && typeof synth.cancel === "function") synth.cancel();
  }

  /**
   * One-shot STT: resolve { ok, transcript } after a single utterance.
   * Unsupported/failed recognition resolves (never rejects) so callers stay simple.
   * @param {object} opts { lang, RecognitionCtor } — impl injectable for tests.
   */
  function listen(opts = {}) {
    const Ctor = opts.RecognitionCtor || getRecognitionCtor();
    if (!Ctor) return Promise.resolve({ ok: false, transcript: "", reason: "UNSUPPORTED" });
    return new Promise((resolve) => {
      let rec;
      try { rec = new Ctor(); } catch (err) { resolve({ ok: false, transcript: "", reason: "START_FAILED" }); return; }
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      if (opts.lang) rec.lang = String(opts.lang);
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        let text = "";
        const res = (e && e.results) || [];
        for (const r of res) text += String((r[0] && r[0].transcript) || "");
        finish({ ok: true, transcript: text.trim() });
      };
      rec.onerror = () => finish({ ok: false, transcript: "", reason: "ERROR" });
      rec.onend = () => finish({ ok: false, transcript: "", reason: "ENDED" }); // safety net when no result arrives
      try { rec.start(); } catch (err) { finish({ ok: false, transcript: "", reason: "START_FAILED" }); }
    });
  }

  /**
   * Scan one reply and voice its [!SAY:] directives; counts [!ASK_VOICE:] for the caller.
   * Pure of DOM/side effects beyond the injected synth. @returns report object.
   */
  function scanAndVoice(text, opts = {}) {
    const dirs = parseDirectives(text);
    const says = dirs.filter((d) => d.kind === "say");
    let spoken = 0;
    for (const d of says) {
      const lang = typeof opts.langFor === "function" ? opts.langFor(d) : (opts.lang || "");
      const r = speak(d.text, { ...opts, lang });
      if (r.ok) spoken += r.spoken;
    }
    return { directives: dirs, sayCount: says.length, askVoiceCount: dirs.length - says.length, spoken };
  }

  const api = { SAY_MAX_CHARS, UTT_MAX_CHARS, parseDirectives, stripDirectives, splitUtterances, speak, stopSpeaking, listen, scanAndVoice };

  // Expose for content.js <script>, popup <script>, and Node tests.
  globalThis.TruncadorVoiceDirector = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
