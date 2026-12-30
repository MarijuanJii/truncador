/**
 * Truncador — v0.6.2 Notification Bay (runner/notification-bay.mjs)
 *
 * The runner-side event ring behind the extension's 🔔 bell: milestones,
 * permission requests, Architect escalations, [!CROSS_NOTE] ideas and
 * Sentinel halt/pass all land here in chronological order with an unread
 * counter. Optionally mirrors each event to an ntfy topic (webhook): v0.6.2
 * Vector D pushes strict JSON { project, milestonePct, eventType, deckPath }
 * only — never titles, details, source text or paths.
 *
 * Zero npm deps: node:https for the optional ntfy POST, in-memory ring.
 */

import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";

export const BAY_MAX_EVENTS = 200; // ring buffer size — oldest events drop off

/** Event kinds the bay understands (deck routes + extension both post these). */
export const BAY_KINDS = ["milestone", "permission", "escalation", "cross-note", "sentinel"];

/** Strip anything that looks like a secret/path from outbound webhook text. */
export function redactedTitle(text) {
  return String(text || "")
    .replace(/\/(?:home|Users|root)\/\S+/g, "<path>")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "<email>")
    .replace(/\b(sk|tok|key|secret)[-_:=][^\s"']+/gi, "<redacted>")
    .slice(0, 180);
}

/** One-line summary for a raw runner event ({type:"sentinel"|"architect",...}). */
export function summarizeRunnerEvent(ev) {
  if (!ev || typeof ev !== "object") return null;
  const step = String(ev.stepId || "").slice(0, 64);
  if (ev.type === "sentinel") {
    const pass = String(ev.status).toUpperCase() === "PASS";
    return { kind: "sentinel", title: `${pass ? "✅" : "🛑"} Sentinel ${pass ? "pass" : "halt"} — ${step}`, detail: `tokens=${ev.tokens ?? "?"} truncated=${ev.truncated ?? "?"}` };
  }
  if (ev.type === "architect" && String(ev.status) === "ESCALATION_REQUIRED") {
    return { kind: "escalation", title: `🧭 Architect escalation — ${step}`, detail: "Human decision required; reply from the bay or /deck." };
  }
  return null;
}

/**
 * Build the bay. Deps: { ntfyUrl?, deckBase? ("http://127.0.0.1:4815/deck") }.
 * Events are plain objects: { id, at, kind, title, detail, done?, actions?[] }.
 */
export function createNotificationBay(opts = {}) {
  const ntfyUrl = String(opts.ntfyUrl || "").trim();
  const events = [];
  let seq = 0;

  /** v0.6.2 Vector D: ntfy pushes carry ONLY { project, milestonePct, eventType,
   * deckPath } as JSON — never titles, details, source text or paths. */
  function notify(meta = {}) {
    if (!ntfyUrl) return;
    const lib = ntfyUrl.startsWith("https:") ? httpsRequest : httpRequest;
    const pct = Number(meta.milestonePct);
    const payload = JSON.stringify({
      project: String(meta.project || "truncador").slice(0, 64),
      milestonePct: Number.isFinite(pct) ? Math.min(100, Math.max(0, Math.round(pct))) : 0,
      eventType: BAY_KINDS.includes(meta.eventType) ? meta.eventType : "milestone",
      deckPath: String(opts.deckBase || "").slice(0, 200),
    });
    try {
      const req = lib(ntfyUrl, { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => { res.resume(); });
      req.on("error", () => {});
      req.end(payload);
    } catch (err) { /* webhook is best-effort only */ }
  }

  /** Record one bay event; returns the stored event. */
  function record(kind, title, detail = "", extra = {}) {
    const ev = { id: ++seq, at: Date.now(), kind: BAY_KINDS.includes(kind) ? kind : "milestone", title: redactedTitle(title), detail: String(detail).slice(0, 400), done: false, actions: Array.isArray(extra.actions) ? extra.actions.slice(0, 6) : [] };
    events.push(ev);
    if (events.length > BAY_MAX_EVENTS) events.splice(0, events.length - BAY_MAX_EVENTS);
    notify({ project: extra.project, milestonePct: extra.milestonePct, eventType: ev.kind }); // Vector D
    return ev;
  }

  /** Tee a raw runner audit event into the bay (sentinel PASS/halt, escalations). */
  function recordRunnerEvent(ev) {
    const s = summarizeRunnerEvent(ev);
    if (s) record(s.kind, s.title, s.detail);
  }

  /** Recent events newest-first; `since` id filters to unread window. */
  function list(sinceId = 0) {
    const rows = sinceId ? events.filter((e) => e.id > Number(sinceId)) : events.slice();
    return rows.slice().reverse();
  }

  /** Mark an event read (or fully acknowledge its actions). */
  function markDone(id, doneActions = []) {
    const ev = events.find((e) => e.id === Number(id));
    if (!ev) return null;
    ev.done = true;
    for (const a of ev.actions) if (doneActions.includes(a.id)) a.state = "resolved";
    return ev;
  }

  /** Unread count = events not yet marked done. */
  function unreadCount() { return events.filter((e) => !e.done).length; }

  return { record, recordRunnerEvent, list, markDone, unreadCount };
}
