#!/usr/bin/env node
/**
 * Truncador — local orchestration daemon (runner/truncador-runner.mjs)
 * v0.4.0-dev Pass 2A: loopback-only HTTP + SSE server, zero runtime npm deps.
 *   - Node registry with deterministic selectNodeForRole() routing, role locks and
 *     the Ed25519 ZK peer handshake (zk-peer-auth.mjs); HMAC-SHA256 request sigs
 *     over `${ts}.${method}.${path}.${body}` with a ≤60s replay window.
 *   - Anti-DNS-rebinding gate + 1 MB body cap + slowloris idle timeout (http-gate.mjs);
 *     boot secret rotates to a fresh 0600 file unless TRUNCADOR_SECRET is set in env.
 *   - Append-only audit.jsonl; FIFO mutex; idempotent dispatch; 20s stall watchdog;
 *     process-group cleanup on TRUNCADOR_KILL / shutdown.
 */

import { createServer } from "node:http"; import { writePidFile, removePidFile } from "./pid-file.mjs"; // v0.6.3: PID file for the native-host "stop" command
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGate } from "./sentinel-gate.mjs";
import { createSessionDeck } from "./session-deck.mjs";
import { createShelveManager } from "./shelve-manager.mjs";
import { createNodeRegistry, createGpuTempReader } from "./node-registry.mjs";
import { KNOWN_PEERS_FILE_DEFAULT } from "./tofu-pins.mjs"; // v0.5.0: persistent TOFU pins (CLI default)
import { hostGateOk, readBody, corsPreflight, SLOWLORIS_TIMEOUT_MS } from "./http-gate.mjs"; // v0.4.0 Pass 2A + v0.6.2 CORS preflight
import { createZkPeerAuth } from "./zk-peer-auth.mjs"; // v0.4.0 Pass 2A: Ed25519 peer handshake
import { createSandboxHandler } from "./sandbox-runner.mjs"; // v0.3.0 Pass 2: rootless podman sandbox
import { createObserverHandler } from "./observer-probe.mjs"; // v0.3.0 Pass 2: visual assertion probe
import { createProjectRoutes } from "./project-init.mjs"; // v0.4.0 Pass 1: zero-git bootstrap + Game Dev gate
import { createAudioBridge } from "./audio-bridge.mjs"; // v0.4.5 Pass 1: Cross-Reality Voice Co-Director bridge
import { createAntibodyStore } from "./antibody-store.mjs"; // v0.4.5 Pass 1: Self-Healing Antibody immune memory
import { createBanditRouter } from "./bandit-router.mjs"; // v0.4.5 Pass 2: UCB1 bandit model routing
import { createLeaseManager } from "./lease-manager.mjs"; // v0.4.5 Pass 2: scoped teammate directory leases
import { createTimelapseLedger } from "./timelapse-ledger.mjs"; // v0.4.5 Pass 2: Sentinel PASS timelapse ledger
import { createDeckRoutes } from "./deck-routes.mjs"; import { createV050Routes } from "./v050-routes.mjs"; // v0.5.0 Web Cockpit PWA + Pass 2 grouped routes
import { handleModelPolicy } from "./model-policy-routes.mjs"; // v0.7.0: operator-locked model policy (403 POLICY_LOCKED for unsigned/AI callers)
import { createNotificationBay } from "./notification-bay.mjs"; // v0.6.2: 🔔 Notification Bay event ring + ntfy webhook
import { createGitIsolation } from "./git-isolation.mjs"; // v0.6.2: branch/worktree isolation + PASS micro-checkpoints
import { resolveBootSecret } from "./boot-secret.mjs"; // v0.4.5 Pass 1: extracted to keep the daemon under the LOC ceiling
import { REPLAY_WINDOW_MS, signRequest, verifySignature } from "./http-auth.mjs"; // v0.4.5 Pass 2: HMAC auth extraction
import { AuditLog, MAX_AUDIT_BYTES, AUDIT_RAM_EVENTS, resolveAuditKey } from "./audit-log.mjs";

export { AuditLog, MAX_AUDIT_BYTES, AUDIT_RAM_EVENTS, resolveBootSecret, signRequest, verifySignature, REPLAY_WINDOW_MS }; // extracted modules keep their public surface
export const RUNNER_VERSION = "0.7.2";
export const DEFAULT_PORT = 4815;
export const DEFAULT_HOST = "127.0.0.1"; // loopback only — never bind 0.0.0.0
export const DEFAULT_WATCHDOG_MS = 20_000; // token-stall watchdog

/** Parse a request body as JSON; null on malformed input → routes reply BAD_JSON. */
function parseJsonBody(raw) { try { return JSON.parse(raw || "{}"); } catch (err) { return null; } }

// --- Serialized FIFO mutex -----------------------------------------------------------

/** FIFO mutex: every call waits for all previously queued calls to settle. */
export function createMutex() {
  let tail = Promise.resolve();
  return function run(fn) {
    const result = tail.then(() => fn());
    tail = result.catch(() => {}); // keep the chain alive after failures
    return result;
  };
}

// --- Tracked child processes (process groups + stall watchdog) ------------------------

const tracked = new Set(); // live { proc, timer, ac } entries

/** SIGKILL a whole process group (detached spawn ⇒ negative pid). */
export function killGroup(proc) {
  try { process.kill(-proc.pid, "SIGKILL"); } catch (err) { /* already gone */ }
}

/** Spawn `cmd args` in its own group; resolve { code, stdout, stderr, stalled }. */
export function spawnTracked(cmd, args = [], { watchdogMs = DEFAULT_WATCHDOG_MS, onChunk } = {}) {
  return new Promise((resolve) => {
    const proc = spawn(cmd || process.execPath, args, { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const ac = new AbortController(); // stall signal handle
    const entry = { proc, timer: null, ac };
    tracked.add(entry);
    let out = "", err = "", stalled = false;
    const arm = () => { // re-arm the 20s token-stall watchdog on every chunk
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => { stalled = true; ac.abort(); killGroup(proc); }, watchdogMs);
    };
    proc.stdout.on("data", (d) => { out += d; if (onChunk) onChunk(String(d)); arm(); });
    proc.stderr.on("data", (d) => { err += d; if (onChunk) onChunk(String(d)); arm(); });
    const finish = (code) => {
      clearTimeout(entry.timer);
      tracked.delete(entry);
      resolve({ code: Number.isFinite(code) ? code : 1, stdout: out, stderr: err, stalled });
    };
    proc.on("close", finish);
    proc.on("error", (e) => { err += String((e && e.message) || e); finish(1); });
    arm();
  });
}

/** TRUNCADOR_KILL: SIGKILL every tracked process group. */
export function killAllTracked() {
  const n = tracked.size;
  for (const entry of [...tracked]) { clearTimeout(entry.timer); entry.ac.abort(); killGroup(entry.proc); }
  return n;
}

// --- HTTP + SSE server ------------------------------------------------------------------

const send = (res, status, obj) => { const body = JSON.stringify(obj); res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) }); res.end(body); };

/**
 * Create the runner. Options: { port, host, secret, auditDir, maxAuditBytes, watchdogMs,
 * spawnImpl, shelveDir, execImpl } — test seams (fake spawns, temp shelve dir, fake git).
 * Returns { server, listen, shutdown, audit, gate, secret, sessions, shelve, nodes, port }.
 */
export function createRunner(opts = {}) {
  const host = opts.host || DEFAULT_HOST;
  const port = Number.isFinite(opts.port) ? opts.port : DEFAULT_PORT;
  const secret = opts.secret || randomBytes(32).toString("hex");
  const watchdogMs = Number.isFinite(opts.watchdogMs) ? opts.watchdogMs : DEFAULT_WATCHDOG_MS;
  const auditDir = opts.auditDir || join(dirname(fileURLToPath(import.meta.url)), "audit");
  const audit = new AuditLog({ file: join(auditDir, "audit.jsonl"), maxBytes: opts.maxAuditBytes, secret: resolveAuditKey(join(auditDir, "audit.key")) });
  const mutex = createMutex();
  const idempotency = new Map(); // idempotencyKey → settled result (bounded)
  const sseClients = new Set();
  const sessions = createSessionDeck({ spawnImpl: opts.spawnImpl }); // v0.2.3 multi-session deck
  const shelve = createShelveManager({ dir: opts.shelveDir, execImpl: opts.execImpl }); // Pass 2 pause & resume
  const nodes = createNodeRegistry(opts.nodeRegistry || {}); // v0.3.0 capability handshake
  const zkAuth = createZkPeerAuth(); // v0.3.0 Pass 4: ZK peer challenges + session tokens
  const sandboxHandler = createSandboxHandler({ audit, runtime: opts.sandboxRuntime, execImpl: opts.sandboxExec });
  const observerHandler = createObserverHandler({ registry: nodes, audit, secret: opts.secret, fetchImpl: opts.fetchImpl });
  const projectRoutes = createProjectRoutes({ audit, execImpl: opts.projectExec }); // v0.4.0 Pass 1
  const audioBridge = createAudioBridge({ audit, onEvent: (rec) => sseBroadcast("voice", rec) }); // v0.4.5 Pass 1: voice hub
  const antibodies = createAntibodyStore({ dir: opts.antibodyDir || auditDir }); // immune memory survives restarts
  const banditRouter = createBanditRouter({ audit, dir: opts.banditDir || auditDir }); // v0.4.5 Pass 2: UCB1 role→model routing
  const leaseManager = createLeaseManager({ audit, onEvent: (rec) => sseBroadcast("leases", rec) }); // scoped workspace leases
  const timelapseLedger = createTimelapseLedger({ audit, onEvent: (rec) => sseBroadcast("timelapse", rec) }); // Sentinel PASS timeline
  const bay = createNotificationBay({ ntfyUrl: opts.ntfyUrl, deckBase: `http://${host}:${port}/deck` }); // v0.6.2 🔔 bell ring
  const gitIso = createGitIsolation({ repoRoot: opts.repoRoot }); // v0.6.2 isolation + micro-checkpoints
  const deckRoutes = createDeckRoutes({ version: RUNNER_VERSION, audit, antibodies, leases: leaseManager, // v0.5.0 Web Cockpit
    timelapse: timelapseLedger, nodes, banditRouter, sseClients, bay, secret }); // v0.6.2 Vector A: deck HMAC gate
  const v050 = createV050Routes({ nodes, antibodies, leases: leaseManager, banditRouter, audit }); // Pass 2 grouped routes

  const gate = createGate({
    exec: ([cmd, ...args]) => spawnTracked(cmd, args, { watchdogMs }),
    onEvent: (e) => { audit.append(e); sseBroadcast("audit", e); bay.recordRunnerEvent(e); if (e && e.type === "sentinel" && String(e.status).toUpperCase() === "PASS") void gitIso.checkpoint(e.stepId); },
  });

  function sseBroadcast(event, data) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of [...sseClients]) { try { res.write(frame); } catch (err) { sseClients.delete(res); } }
  }

  async function handleRun(payload, res) {
    const key = payload && payload.idempotencyKey;
    if (key && idempotency.has(key)) return send(res, 200, idempotency.get(key)); // idempotent replay
    const stepId = String((payload && payload.stepId) || "step");
    const diffSig = String((payload && payload.diffSignature) || "");
    const result = await mutex(() => gate.runStep({
      stepId, diffSignature: diffSig,
      command: (payload && payload.command) || [process.execPath, "-e", "process.exit(0)"],
    }));
    if (key) {
      if (idempotency.size >= 500) idempotency.delete(idempotency.keys().next().value);
      idempotency.set(key, result);
    }
    if (result.status === "PASS") antibodies.recordHeal(stepId, diffSig); else antibodies.recordFail(stepId, diffSig); // gate events lack diffSignature → derive the fail key here
    await audit.append({ type: "run", stepId: result.stepId, status: result.status });
    sseBroadcast("run", result);
    send(res, 200, result);
  }

  async function runnerShutdown() { // shared by POST /shutdown and CLI signal handlers
    killAllTracked(); removePidFile(); // process-group cleanup on daemon shutdown
    sessions.shutdown(); // v0.2.3: also tear down launched opencode sessions
    for (const res of [...sseClients]) { try { res.end(); } catch (err) { /* gone */ } }
    sseClients.clear();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  const server = createServer(async (req, res) => {
    req.setTimeout(SLOWLORIS_TIMEOUT_MS, () => req.destroy()); // idle cap: slowloris clients die
    let body = "";
    try {
      const bound = server.address(); if (!hostGateOk(req, host, bound && typeof bound === "object" ? bound.port : port)) {
        await audit.append({ type: "host-reject", host: String(req.headers.host || "") }); return send(res, 403, { error: "HOST_REJECTED" });
      }
      if (req.method === "OPTIONS") return corsPreflight(req, res); // v0.6.2: CORS preflight answered before deck dispatch + signature checks; no host-reject spam
      const url = new URL(req.url || "/", `http://${req.headers.host || host}`);
      if (await deckRoutes(req, res, url.pathname)) return; // v0.5.0: unsigned cockpit routes (loopback + Host gate)
      if (req.method !== "GET" && req.method !== "HEAD") body = await readBody(req); if (url.pathname === "/nodes/model-policy") return handleModelPolicy(req, res, url, body, { secret, audit, bay, file: opts.modelPolicyFile }); // v0.7.0: policy route dispatched right after the body read — it owns its auth, so unsigned/AI callers get 403 POLICY_LOCKED before the generic 401 below
      if (!verifySignature(secret, req.headers, req.method, url.pathname, body)) {
        await audit.append({ type: "auth-reject", method: req.method, path: url.pathname });
        return send(res, 401, { error: "BAD_SIGNATURE" });
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return send(res, 200, { ok: true, version: RUNNER_VERSION, model: process.env.TRUNCADOR_MODEL || "", gpuTempC: opts.gpuTempReader ? opts.gpuTempReader() : null });
      }
      if (req.method === "GET" && url.pathname === "/audit") return send(res, 200, { events: audit.recent() });
      if (req.method === "GET" && url.pathname === "/nodes") { // v0.3.0 capability handshake
        const fresh = url.searchParams.get("probe") !== "0"; // ?probe=0 lists without re-probing peers
        return send(res, 200, { nodes: fresh ? await nodes.probePeers() : nodes.list() });
      }
      if (req.method === "POST" && url.pathname.startsWith("/nodes")) { // register / heartbeat / zk handshake
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        if (url.pathname !== "/nodes") { const out = await zkAuth.handle(url.pathname, payload); return send(res, out.status, out.body); }
        try {
          const action = String(payload.action || "register");
          if (action === "remove") {
            const removed = nodes.remove(payload.id);
            await audit.append({ type: "node-remove", id: payload.id, removed });
            return send(res, 200, { ok: true, removed });
          }
          const rec = action === "heartbeat" ? nodes.heartbeat(payload.id, payload) : nodes.upsert(payload);
          await audit.append({ type: `node-${action}`, id: rec.id, roleMode: rec.roleMode, roles: rec.roles });
          sseBroadcast("nodes", { event: action, node: rec });
          return send(res, 200, rec);
        } catch (err) {
          return send(res, 400, { error: String((err && err.message) || err) });
        }
      }
      if (req.method === "GET" && url.pathname === "/events") { // SSE stream
        req.setTimeout(0); // long-lived stream is exempt from the slowloris idle cap
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(`event: hello\ndata: ${JSON.stringify({ version: RUNNER_VERSION })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      if (req.method === "POST" && url.pathname === "/run") {
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        return await handleRun(payload, res);
      }
      if (req.method === "POST" && (url.pathname === "/session/launch" || url.pathname === "/session/cmd")) { // v0.4.0: shared deck route
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        try {
          const launching = url.pathname === "/session/launch";
          const rec = launching ? sessions.launch(payload) : sessions.command(payload.sessionId, payload.cmd);
          await audit.append(launching ? { type: "session-launch", sessionId: rec.sessionId, cwd: rec.cwd, pid: rec.pid }
            : { type: "session-cmd", sessionId: rec.sessionId, cmd: rec.cmd });
          sseBroadcast("session", rec);
          return send(res, 200, rec);
        } catch (err) {
          return send(res, 400, { error: String((err && err.message) || err) });
        }
      }
      if (req.method === "POST" && url.pathname === "/run/shelve") { // ⏸ Pause & Shelve
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        try {
          const cwd = String((payload && payload.cwd) || "").trim();
          if (!cwd) return send(res, 400, { error: "CWD_REQUIRED" });
          let stopped = null; // cleanly stop the active session for this cwd (or the named one)
          const wanted = payload.sessionId ? String(payload.sessionId) : null;
          const match = sessions.list().find((s) => (wanted ? s.sessionId === wanted : s.cwd === cwd));
          if (match) stopped = sessions.stop(match.sessionId);
          const rec = shelve.shelve({ runId: payload.runId, cwd, checkpoint: payload.checkpoint || null,
            queue: Array.isArray(payload.queue) ? payload.queue : [] });
          await audit.append({ type: "run-shelve", runId: rec.runId, cwd, stepsLeft: rec.queue.length });
          sseBroadcast("shelve", { runId: rec.runId, cwd, stepsLeft: rec.queue.length, stopped });
          return send(res, 200, { ok: true, runId: rec.runId, headSha: rec.headSha, stepsLeft: rec.queue.length, stopped });
        } catch (err) {
          return send(res, 400, { error: String((err && err.message) || err) });
        }
      }
      if (req.method === "GET" && url.pathname === "/run/shelved") { // ▶ list shelved runs
        return send(res, 200, { runs: shelve.list() });
      }
      if (req.method === "POST" && url.pathname === "/run/resume") { // ▶ Resume Shelved Run
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        try {
          const rec = shelve.load(payload.runId);
          if (payload.cwd && String(payload.cwd).trim() !== rec.cwd) return send(res, 409, { error: "CWD_MISMATCH" });
          const actual = shelve.head(rec.cwd); // HEAD moved since shelving → refuse to resume blind
          if (actual && rec.headSha && actual !== rec.headSha) {
            return send(res, 409, { error: "GIT_HEAD_MISMATCH", expected: rec.headSha, actual });
          }
          const session = sessions.launch({ cwd: rec.cwd }); // relaunch OpenCode in the pinned cwd
          shelve.remove(rec.runId);
          await audit.append({ type: "run-resume", runId: rec.runId, cwd: rec.cwd, sessionId: session.sessionId });
          sseBroadcast("resume", { runId: rec.runId, cwd: rec.cwd, nextStep: rec.queue[0] || null });
          return send(res, 200, { ok: true, runId: rec.runId, cwd: rec.cwd, nextStep: rec.queue[0] || null,
            checkpoint: rec.checkpoint, session });
        } catch (err) {
          const msg = String((err && err.message) || err);
          return send(res, msg.startsWith("no shelved run") ? 404 : 400, { error: msg });
        }
      }
      if (req.method === "POST" && (url.pathname === "/sandbox/run" || url.pathname === "/observer/inspect")) { // v0.3.0 Pass 2
        const payload = parseJsonBody(body); if (!payload) return send(res, 400, { error: "BAD_JSON" });
        const out = url.pathname === "/sandbox/run" ? await sandboxHandler(payload) : await observerHandler(payload);
        return send(res, out.status, out.body);
      }
      if (req.method === "POST" && url.pathname === "/kill") { // TRUNCADOR_KILL
        const killed = killAllTracked();
        await audit.append({ type: "TRUNCADOR_KILL", killed });
        sseBroadcast("kill", { killed });
        return send(res, 200, { ok: true, killed });
      }
      if (req.method === "POST" && url.pathname === "/shutdown") { // ⏹ Stop Runner (respond, then tear down)
        await audit.append({ type: "runner-shutdown" });
        send(res, 200, { ok: true, shuttingDown: true });
        setTimeout(() => runnerShutdown().catch(() => {}), 50); // let the response flush first
        return;
      }
      if (req.method === "POST" && (url.pathname === "/project/init" || url.pathname === "/gamedev/check" || url.pathname === "/project/api-index")) { // v0.4.0 Pass 1 + v0.7.2 api-index
        const out = await projectRoutes(url.pathname, body); return send(res, out.status, out.body);
      }
      if (req.method === "POST" && (url.pathname === "/audio/speak" || url.pathname === "/voice/note")) { // v0.4.5 Pass 1: voice co-director bridge
        const out = await audioBridge(url.pathname, body); return send(res, out.status, out.body);
      }
      if (req.method === "GET" && url.pathname === "/antibodies") return send(res, 200, { antibodies: antibodies.snapshot() }); // immune-memory snapshot
      if (url.pathname === "/bandit/stats" || url.pathname === "/bandit/record") { const out = await banditRouter(url.pathname, body, req.method); return send(res, out.status, out.body); }
      if (url.pathname === "/leases") { const out = await leaseManager(url.pathname, body, req.method); return send(res, out.status, out.body); }
      if (url.pathname === "/timelapse") { const out = await timelapseLedger(url.pathname, body, req.method); return send(res, out.status, out.body); }
      if (await v050(req, res, url.pathname, body)) return; // v0.5.0 Pass 2: grouped quorum/shift/session/cartridge/directory/topology/briefing routes
      return send(res, 404, { error: "NOT_FOUND" });
    } catch (err) {
      if (err && err.status === 413) { // body cap exceeded → answer 413, then drop the socket
        await audit.append({ type: "body-reject" });
        send(res, 413, { error: "BODY_TOO_LARGE" });
        res.on("finish", () => req.destroy());
        return;
      }
      return send(res, 500, { error: String((err && err.message) || err) });
    }
  });

  return {
    server, secret, audit, gate, sessions, shelve, nodes, antibodies,
    bandit: banditRouter, leases: leaseManager, timelapse: timelapseLedger, bay, gitIso, // v0.4.5/v0.6.2 seams for tests/squads
    get port() { const a = server.address(); return a && typeof a === "object" ? a.port : port; },
    listen() { return new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, () => resolve(server)); }); },
    shutdown: runnerShutdown,
  };
}

// --- CLI entry (guarded so `node --test` never starts a server) --------------------------

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  let boot = null;
  try { boot = resolveBootSecret(undefined, { rotate: process.argv.includes("--rotate-secret") }); } catch (err) { console.warn(`could not load runner secret: ${err.message}`); }
  const runner = createRunner({ port: Number(process.env.TRUNCADOR_PORT || DEFAULT_PORT), host: process.env.TRUNCADOR_HOST || DEFAULT_HOST, ntfyUrl: process.env.TRUNCADOR_NTFY_URL || "", gpuTempReader: createGpuTempReader(), // TRUNCADOR_HOST: private Tailscale IP only — never 0.0.0.0
    secret: boot ? boot.secret : undefined, // v0.6.2: persisted 0600 secret reused across boots unless env-pinned or --rotate-secret
    nodeRegistry: { pinsFile: KNOWN_PEERS_FILE_DEFAULT } }); // v0.5.0: TOFU pins survive restarts (env can override)
  await runner.listen(); writePidFile(); // v0.6.3: record PID so native-host "stop" can SIGTERM it
  console.log(`truncador-runner v${RUNNER_VERSION} listening on http://${process.env.TRUNCADOR_HOST || DEFAULT_HOST}:${runner.port}`);
  console.log(boot ? (boot.rotated ? "rotated a fresh 0600 runner secret" : boot.reused ? "loaded existing 0600 runner secret" : "using TRUNCADOR_SECRET from env") : "secret not persisted");
  const fleet = await runner.nodes.probePeers(); // v0.3.0: probe local + peers once at boot
  for (const n of fleet) console.log(`node ${n.id} [${n.status}] roles=${n.roles.join(",") || "-"} slots=${n.slotsIdle}/${n.slotsTotal}`);
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { await runner.shutdown(); process.exit(0); });
}
