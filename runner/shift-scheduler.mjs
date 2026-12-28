/**
 * Truncador — adaptive shift scheduler (runner/shift-scheduler.mjs)
 * v0.5.0-dev Pass 2: role swapping between workhorse and architect nodes,
 * gated by hysteresis (never swap for an empty queue), a swaps-per-hour
 * circuit breaker, VRAM pre-flight (nvidia-smi → rocm-smi seam) and a lease
 * conflict re-check immediately before dispatch. Ships a role-scoped Session
 * Ledger per node (~/.config/truncador/sessions/<id>.json, 0600, env
 * override) whose 👑 Grand Ledger is clipped to ≤2,400 tokens and sliced per
 * role, plus an architect inbox where urgent items preempt the workhorse at
 * the next atomic step boundary — never mid-write. Readiness is event-driven:
 * poll /health until it answers or loadTimeoutMs elapses (no fixed sleeps).
 * Zero runtime npm dependencies; routes inherit the runner's HMAC auth.
 */

import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { clipTokens } from "./timelapse-ledger.mjs";

export const SHIFT_MODES = ["off", "auto-swap"];
export const LEDGER_TOKEN_CAP = 2_400; // 👑 Grand Ledger ceiling — a ledger, not a repo dump
export const SESSION_DIR_DEFAULT = join(homedir(), ".config", "truncador", "sessions");
export const SWAP_WINDOW_MS = 3_600_000; // rolling hour for the circuit breaker
export const LOAD_SAMPLE_CAP = 50; // rolling loadMs telemetry ring
export const READY_POLL_MS = 250; // health probe cadence — first check is immediate

/** Session ledger dir: TRUNCADOR_SESSION_DIR override, else ~/.config/truncador/sessions. */
export function resolveSessionDir(env = process.env) {
  return String(env.TRUNCADOR_SESSION_DIR || SESSION_DIR_DEFAULT);
}

/** Sanitize a session id into a safe single path segment. */
const safeId = (id) => String(id || "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) || "session";

/**
 * Role-scoped ledger view: the architect sees everything; scout/verifier/
 * observer roles get a compact slice (roster headers + a short ledger head,
 * no inbox receipts, no full Grand Ledger).
 */
export function sliceLedgerForRole(ledger, role) {
  if (!ledger || typeof ledger !== "object") return null;
  const r = String(role || "").toLowerCase();
  if (r === "architect") return JSON.parse(JSON.stringify(ledger)); // full copy
  return {
    sessionId: ledger.sessionId,
    role: r,
    nodeRoster: (Array.isArray(ledger.nodeRoster) ? ledger.nodeRoster : []).map((n) => ({
      id: n && n.id, roles: Array.isArray(n && n.roles) ? n.roles : [], status: n && n.status,
    })),
    grandLedger: clipTokens(String(ledger.grandLedger || ""), LEDGER_TOKEN_CAP / 4),
    compact: true,
  };
}

/** Parse `nvidia-smi --query-gpu=memory.free` CSV → min free MiB across GPUs. */
export function parseNvidiaFreeMiB(out) {
  const vals = String(out || "").split(/\r?\n/).map((l) => Number(l.trim())).filter(Number.isFinite);
  return vals.length ? Math.min(...vals) : null;
}

/** Parse `rocm-smi --showmeminfo vram` byte pairs → free MiB (total − used). */
export function parseRocmFreeMiB(out) {
  const nums = [...String(out || "").matchAll(/Memory \(B\):\s*(\d+)/gi)].map((m) => Number(m[1]));
  if (nums.length < 2) return null;
  return Math.max(0, Math.round((nums[1] - nums[0]) / 1_048_576)); // rocm prints used before total
}

/**
 * Scheduler factory. Seams: execImpl (smi probes), fetchImpl (health polls),
 * now (clock), loadTimeoutMs, maxSwapsPerHour, vramFloorMiB, sessionDir.
 */
export function createShiftScheduler({ execImpl = null, fetchImpl = globalThis.fetch, now = () => Date.now(),
  loadTimeoutMs = 120_000, maxSwapsPerHour = 6, vramFloorMiB = 2_048, sessionDir = null } = {}) {
  let mode = "off"; // default off: swapping is opt-in per operator
  const ledgers = new Map(); // sessionId → ledger record (RAM mirror of disk)
  const inbox = []; // { item, urgent, enqueuedAt } — architect preemption queue
  const swapStamps = []; // swap timestamps inside the rolling hour
  const loadSamples = []; // rolling loadMs telemetry ring
  let writing = false; // true mid-write: step boundaries only while false

  const dir = () => sessionDir || resolveSessionDir();
  const ledgerFile = (sessionId) => join(dir(), `${safeId(sessionId)}.json`);

  function saveLedger(rec) { // 0600 file: ledgers may quote workspace context
    mkdirSync(dir(), { recursive: true });
    writeFileSync(ledgerFile(rec.sessionId), JSON.stringify(rec, null, 2), { mode: 0o600 });
    return ledgerFile(rec.sessionId);
  }

  function upsertLedger({ sessionId, nodeRoster, grandLedger } = {}) {
    const id = String(sessionId || "").trim();
    if (!id) throw new Error("sessionId required");
    const rec = {
      sessionId: id, updatedAt: now(),
      nodeRoster: Array.isArray(nodeRoster) ? nodeRoster : [],
      grandLedger: clipTokens(String(grandLedger || ""), LEDGER_TOKEN_CAP), // hard ≤2,400-token cap
    };
    ledgers.set(id, rec);
    saveLedger(rec);
    return rec;
  }

  function loadLedger(sessionId) {
    const id = String(sessionId || "");
    if (ledgers.has(id)) return ledgers.get(id);
    try {
      const rec = JSON.parse(readFileSync(ledgerFile(id), "utf8"));
      ledgers.set(id, rec);
      return rec;
    } catch (err) { return null; }
  }

  /** Queue an architect inbox item; urgent items jump the queue at step boundaries. */
  function enqueueArchitectInbox(item, { urgent = false } = {}) {
    const rec = { item, urgent: Boolean(urgent), enqueuedAt: now() };
    inbox.push(rec);
    try { // receipt line survives restarts; RAM queue stays authoritative meanwhile
      mkdirSync(dir(), { recursive: true });
      appendFileSync(join(dir(), "architect-inbox.jsonl"), `${JSON.stringify(rec)}\n`, { mode: 0o600 });
    } catch (err) { /* best-effort receipt */ }
    return rec;
  }

  /** Drain one item at an atomic step boundary. busy/writing ⇒ defer, never mid-write. */
  function takeNextStep({ busy = false } = {}) {
    if (busy || writing || !inbox.length) return { stepped: false, deferred: Boolean(busy || writing), item: null };
    const ui = inbox.findIndex((r) => r.urgent); // urgent preempts the workhorse queue
    const [rec] = inbox.splice(ui === -1 ? 0 : ui, 1);
    return { stepped: true, item: rec.item, urgent: rec.urgent };
  }

  /** Event-driven readiness: probe now, then every READY_POLL_MS until timeoutMs. */
  async function waitForReady({ url = "http://127.0.0.1:4815/health", timeoutMs = loadTimeoutMs, probeImpl = null } = {}) {
    const started = now();
    const deadline = started + Math.max(READY_POLL_MS, Number(timeoutMs) || loadTimeoutMs);
    const probe = probeImpl || (async () => Boolean((await fetchImpl(url)) && (await Promise.resolve(true))) && true);
    for (;;) {
      let ok = false;
      try { ok = Boolean(await probe()); } catch (err) { ok = false; }
      if (ok) return { ready: true, waitedMs: now() - started };
      if (now() >= deadline) return { ready: false, timedOut: true, waitedMs: now() - started };
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    }
  }

  /** VRAM pre-flight seam: nvidia-smi first, rocm-smi fallback, null when neither exists. */
  async function vramFreeMiB() {
    const run = execImpl || ((cmd, args) => new Promise((resolve) => {
      execFile(cmd, args, { timeout: 2_000, windowsHide: true }, (err, stdout) => resolve({ ok: !err, out: String(stdout || "") }));
    }));
    const nv = await run("nvidia-smi", ["--query-gpu=memory.free", "--format=csv,noheader,nounits"]);
    if (nv.ok) {
      const freeMiB = parseNvidiaFreeMiB(nv.out);
      if (freeMiB != null) return { source: "nvidia-smi", freeMiB };
    }
    const rocm = await run("rocm-smi", ["--showmeminfo", "vram"]);
    if (rocm.ok) {
      const freeMiB = parseRocmFreeMiB(rocm.out);
      if (freeMiB != null) return { source: "rocm-smi", freeMiB };
    }
    return { source: null, freeMiB: null }; // no smi tooling → pre-flight skips (cpu-only tiers)
  }

  const recentSwaps = () => swapStamps.filter((t) => t > now() - SWAP_WINDOW_MS).length;

  /** Hysteresis + breaker + VRAM floor + lease re-check, all before a swap lands. */
  async function requestSwap({ nodeId, queuedSteps = 0, leaseCheck = null } = {}) {
    if (mode !== "auto-swap") return { ok: false, reason: "MODE_OFF" };
    const steps = Number(queuedSteps);
    if (!Number.isFinite(steps) || steps <= 0) return { ok: false, reason: "IDLE_NO_SWAP" }; // never swap for an empty queue
    if (recentSwaps() >= maxSwapsPerHour) return { ok: false, reason: "SWAP_BREAKER" };
    const vram = await vramFreeMiB();
    if (vram.freeMiB != null && vram.freeMiB < vramFloorMiB) return { ok: false, reason: "VRAM_SHORT", freeMiB: vram.freeMiB };
    if (typeof leaseCheck === "function") { // re-check ownership right before dispatch
      const conflict = await leaseCheck(nodeId);
      if (conflict) return { ok: false, reason: "LEASE_CONFLICT", conflict };
    }
    swapStamps.push(now());
    return { ok: true, nodeId: nodeId || null, swappedAt: now(), vram };
  }

  function recordLoad(loadMs) {
    const n = Number(loadMs);
    if (!Number.isFinite(n) || n < 0) return;
    loadSamples.push(Math.round(n));
    while (loadSamples.length > LOAD_SAMPLE_CAP) loadSamples.shift();
  }

  function loadTelemetry() {
    if (!loadSamples.length) return { samples: 0, avgMs: 0, p95Ms: 0, maxMs: 0 };
    const sorted = [...loadSamples].sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    return { samples: sorted.length, avgMs: Math.round(sum / sorted.length),
      p95Ms: sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)], maxMs: sorted[sorted.length - 1] };
  }

  function setMode(next) {
    const m = String(next || "");
    if (!SHIFT_MODES.includes(m)) throw new Error(`shift-scheduler: bad mode "${m}"`);
    mode = m;
    return { ok: true, mode };
  }

  function state() {
    return {
      mode, swapsLastHour: recentSwaps(), maxSwapsPerHour, writing,
      load: loadTelemetry(), inboxDepth: inbox.length, sessions: [...ledgers.keys()],
    };
  }

  const handle = (pathname, rawBody, method) => ({ status: 503, body: { error: "NO_SHIFT_HANDLER" } }); // routes live in v050-routes.mjs
  Object.assign(handle, {
    state, setMode, requestSwap, waitForReady, vramFreeMiB, recordLoad, loadTelemetry,
    enqueueArchitectInbox, takeNextStep, upsertLedger, loadLedger, saveLedger,
    beginWrite: () => { writing = true; }, endWrite: () => { writing = false; },
  });
  return handle;
}
