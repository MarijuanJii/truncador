/**
 * Truncador — multi-node capability registry (runner/node-registry.mjs)
 * v0.3.0-dev Pass 1: tracks the local node plus LAN/Tailscale worker nodes and
 * their capabilities (os, shell, sandbox, gpu, vramMiB, roles, roleMode,
 * llama-server slots). Peers come from TRUNCADOR_NODES (JSON array or
 * comma-separated URLs) or ~/.config/truncador/nodes.json and are probed via
 * GET /health + llama-server /props (total_slots) and /slots (idle count).
 * selectNodeForRole() is deterministic: roleMode "locked" specialists first,
 * then "dynamic" nodes, always respecting the slotsIdle concurrency cap
 * (max_subagents = total_slots — a single-slot box runs subagents 1–2 at a
 * time sequentially). v0.3.0 Pass 4 adds host/sidecar tiers and thermal
 * failover: peers hotter than maxTempC (default 82°C) are routed around and
 * the registry reports why via fallbackReason. The registry itself stays
 * fetch-only; createGpuTempReader() caches nvidia-smi for the runner /health.
 * v0.4.0-dev Pass 2C hardening: probe bodies are capped at MAX_PROBE_BODY_BYTES
 * (a hostile/buggy peer can't OOM the runner), untrusted strings are ANSI-stripped
 * before they reach terminals/logs, and Ed25519 public keys are TOFU-pinned per
 * node id — a peer that swaps its key after first registration is rejected.
 */

import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createTofuPinStore, resolvePinsFile } from "./tofu-pins.mjs";
import { readModelPolicy } from "./model-policy.mjs"; // v0.7.0: operator-locked model policy (exclusions + strict pins)

export const NODE_ROLES = ["workhorse", "verifier", "observer", "distiller", "scribe", "saboteur", "audio"];
export const ROLE_MODES = ["locked", "dynamic"];
export const OS_VALUES = ["linux", "win32", "darwin"];
export const SHELL_VALUES = ["bash", "pwsh"];
export const SANDBOX_VALUES = ["podman", "docker", "none"];
export const NODE_STATUSES = ["online", "offline"];
export const NODE_TIERS = ["host", "sidecar"]; // 👑 host = this machine, 🛰️ sidecar = peer box
export const DEFAULT_MAX_TEMP_C = 82; // throttle ceiling: gpuTempC above this ⇒ routed around
export const LOCAL_NODE_ID = "local";
export const DEFAULT_LLAMA_URL = "http://127.0.0.1:8081";
export const DEFAULT_PROBE_TIMEOUT_MS = 1_200;
export const NODES_FILE_DEFAULT = join(homedir(), ".config", "truncador", "nodes.json");
export const MAX_PROBE_BODY_BYTES = 256 * 1024; // probe response cap: peers are untrusted
export const PUB_HEX_RE = /^[0-9a-f]{88}$/i; // Ed25519 SPKI DER (44 B), same shape as zk-peer-auth

const toInt = (v, dflt) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
};

/** Strip ANSI escape sequences (CSI / OSC / lone ESC) from untrusted peer strings. */
export function stripAnsi(s) {
  const re = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]?/g;
  let out = String(s == null ? "" : s);
  let prev = null;
  while (prev !== out) { prev = out; out = out.replace(re, ""); } // fixed point: no escape survives
  return out;
}

/**
 * Read a fetch response as JSON with a hard byte cap. Streams the body when
 * possible so an over-cap peer aborts early instead of buffering forever;
 * falls back to res.json() for non-streaming responses (test fakes).
 */
export async function readCappedJson(res, maxBytes = MAX_PROBE_BODY_BYTES) {
  const body = res && res.body;
  if (!body || typeof body.getReader !== "function") return res.json();
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (Buffer.byteLength(text) > maxBytes) throw new Error(`probe body exceeds ${maxBytes} bytes`);
    }
  } finally {
    reader.cancel().catch(() => {}); // never leak the connection, even on overflow
  }
  return JSON.parse(text + decoder.decode());
}

/** True when a node's GPU temperature exceeds its throttle ceiling (default 82°C). */
export const isThrottled = (n) => Boolean(n) && n.gpuTempC != null
  && n.gpuTempC > (Number.isFinite(n.maxTempC) ? n.maxTempC : DEFAULT_MAX_TEMP_C);

/** Validate + normalize one node record; throws on unknown ids or bad enums. */
export function normalizeNode(input = {}) {
  const id = stripAnsi(input.id).trim();
  if (!id) throw new Error("node-registry: id is required");
  const url = stripAnsi(input.url).trim().replace(/\/+$/, "");
  if (!url) throw new Error(`node-registry: node "${id}" needs a url`);
  const hostOs = OS_VALUES.includes(process.platform) ? process.platform : "linux";
  const os = input.os == null ? hostOs : String(input.os);
  if (!OS_VALUES.includes(os)) throw new Error(`node-registry: ${id} bad os "${os}"`);
  const shell = input.shell == null ? (os === "win32" ? "pwsh" : "bash") : String(input.shell);
  if (!SHELL_VALUES.includes(shell)) throw new Error(`node-registry: ${id} bad shell "${shell}"`);
  const sandbox = input.sandbox == null ? "none" : String(input.sandbox);
  if (!SANDBOX_VALUES.includes(sandbox)) throw new Error(`node-registry: ${id} bad sandbox "${sandbox}"`);
  const roleMode = input.roleMode == null ? "dynamic" : String(input.roleMode);
  if (!ROLE_MODES.includes(roleMode)) throw new Error(`node-registry: ${id} bad roleMode "${roleMode}"`);
  const roles = [...new Set((Array.isArray(input.roles) ? input.roles : []).map(String))];
  for (const r of roles) {
    if (!NODE_ROLES.includes(r)) throw new Error(`node-registry: ${id} bad role "${r}"`);
  }
  // Tier: explicit input wins; otherwise loopback/local ids are the host, peers are sidecars.
  const isLocal = id === LOCAL_NODE_ID || /^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i.test(url);
  const tier = input.tier == null ? (isLocal ? "host" : "sidecar") : String(input.tier);
  if (!NODE_TIERS.includes(tier)) throw new Error(`node-registry: ${id} bad tier "${tier}"`);
  const rawTemp = Number(input.gpuTempC);
  const gpuTempC = input.gpuTempC == null || !Number.isFinite(rawTemp) || rawTemp < -40 || rawTemp > 150 ? null : rawTemp;
  const maxTempC = Number.isFinite(Number(input.maxTempC)) && Number(input.maxTempC) > 0 ? Number(input.maxTempC) : DEFAULT_MAX_TEMP_C;
  const status = NODE_STATUSES.includes(input.status) ? input.status : "offline";
  const slotsTotal = Math.max(1, toInt(input.slotsTotal, 1));
  const models = [...new Set((Array.isArray(input.models) ? input.models : []).map((m) => stripAnsi(String(m == null ? "" : m)).trim()).filter(Boolean))].slice(0, 64); // v0.7.0: discovered model ids, capped
  return {
    id, url, os, shell, sandbox, roleMode, roles, models, status, tier, gpuTempC, maxTempC,
    label: stripAnsi(input.label).trim() || id,
    gpu: input.gpu == null ? null : stripAnsi(input.gpu),
    publicKey: input.publicKey == null ? null : String(input.publicKey), // Ed25519 SPKI hex (TOFU-pinned)
    vramMiB: toInt(input.vramMiB, 0), slotsTotal,
    slotsIdle: Math.min(slotsTotal, toInt(input.slotsIdle, 0)),
    lastSeenAt: input.lastSeenAt || null,
    probedAt: input.probedAt || null,
  };
}

/** Parse TRUNCADOR_NODES: a JSON array of node objects, or comma-separated URLs. */
export function parseNodesEnv(raw) {
  const text = String(raw == null ? "" : raw).trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    const arr = JSON.parse(text); // throws on malformed JSON — caller decides
    if (!Array.isArray(arr)) throw new Error("node-registry: TRUNCADOR_NODES must be an array");
    return arr.map((n) => normalizeNode(n));
  }
  return text.split(",").map((s) => s.trim()).filter(Boolean)
    .map((url, i) => normalizeNode({ id: `peer-${i + 1}`, label: url, url }));
}

/** Load peer node configs from ~/.config/truncador/nodes.json ([] when absent/bad). */
export function loadPeerNodes(file = NODES_FILE_DEFAULT) {
  let arr = null;
  try { arr = JSON.parse(readFileSync(file, "utf8")); } catch (err) { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const entry of arr) {
    try { out.push(normalizeNode(entry)); } catch (err) { /* skip malformed peer */ }
  }
  return out;
}

/**
 * Probe one node over the wire: GET /health, then llama-server /props
 * (total_slots) and /slots (idle = not is_processing). Never throws — an
 * unreachable node comes back status "offline" with slotsIdle 0.
 */
export async function probeNode(node, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  const base = String(node.url).replace(/\/+$/, "");
  const stamp = new Date().toISOString();
  try {
    const health = await fetchImpl(`${base}/health`, { signal: ac.signal });
    if (!health || health.ok === false) throw new Error(`health ${health ? health.status : "?"}`);
    let gpuTempC = node.gpuTempC;
    try { // peer /health may carry its own GPU temperature (nvidia-smi backed)
      const body = await readCappedJson(health);
      const t = Number(body && (body.gpuTempC != null ? body.gpuTempC : body.temperature));
      if (Number.isFinite(t) && t > -40 && t < 150) gpuTempC = t;
    } catch (err) { /* health body not JSON — keep last known temp */ }
    let slotsTotal = node.slotsTotal;
    let slotsIdle = node.slotsIdle;
    try { // /props → total_slots (single-slot boxes report 1)
      const props = await readCappedJson(await fetchImpl(`${base}/props`, { signal: ac.signal }));
      if (props && Number.isFinite(props.total_slots)) slotsTotal = Math.max(1, props.total_slots);
    } catch (err) { /* no /props — keep configured slots */ }
    try { // /slots → idle concurrency headroom right now
      const slots = await readCappedJson(await fetchImpl(`${base}/slots`, { signal: ac.signal }));
      if (Array.isArray(slots)) slotsIdle = slots.filter((s) => s && !s.is_processing).length;
    } catch (err) { /* no /slots — keep previous idle count */ }
    let models = node.models; // v0.7.0: /v1/models → ids the operator policy filters on; keep last known if absent
    try { const l = await readCappedJson(await fetchImpl(`${base}/v1/models`, { signal: ac.signal })); if (Array.isArray(l)) models = normalizeNode({ ...node, models: l.map((m) => String((m && (m.id || m.name)) || "")) }).models; } catch { /* no /v1/models */ }
    return { ...node, status: "online", slotsTotal, slotsIdle: Math.min(slotsTotal, slotsIdle), models, probedAt: stamp };
  } catch (err) {
    return { ...node, status: "offline", slotsIdle: 0, error: String((err && err.message) || err), probedAt: stamp };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Local-host llama-server probe with port fallback: llama.cpp's default is
 * 8080, Truncador's documented default is 8081 (TRUNCADOR_LLAMA_URL). Try
 * both so either setup lights the `local` node up; the winning URL sticks.
 */
export async function probeLocalNode(node, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  let last = null;
  for (const url of [...new Set(["http://127.0.0.1:8080", node.url])]) {
    last = await probeNode({ ...node, url }, fetchImpl, timeoutMs);
    if (last.status === "online") return last; // whichever port answered becomes the node URL
  }
  return last;
}

/**
 * Cached nvidia-smi GPU temperature reader for the runner's own /health.
 * Lazy + non-blocking: the first call kicks off one background execFile and
 * returns null; later calls return the cached reading until ttlMs expires.
 * execImpl is injectable so unit tests never spawn a process.
 */
export function createGpuTempReader({ execImpl, ttlMs = 5_000 } = {}) {
  const run = execImpl || ((cmd, args, cb) => execFile(cmd, args, { timeout: 2_000 }, cb));
  let cached = null; // { t, at }
  let inflight = false;
  return function readGpuTempC() {
    if (cached && Date.now() - cached.at < ttlMs) return cached.t;
    if (!inflight) {
      inflight = true;
      run("nvidia-smi", ["--query-gpu=temperature.gpu", "--format=csv,noheader,nounits"], (err, stdout) => {
        inflight = false;
        const t = Number(String(stdout == null ? "" : stdout).trim());
        if (!err && Number.isFinite(t) && t > -40 && t < 150) cached = { t, at: Date.now() };
      });
    }
    return cached ? cached.t : null;
  };
}

/**
 * Create the registry. Options: { fetchImpl, nodesFile, envRaw, localUrl,
 * probeTimeoutMs, localRoles, pinsFile, pinStore, modelPolicy }. Auto-registers
 * the local node (127.0.0.1) on boot. Returns { upsert, register, heartbeat,
 * get, list, remove, selectNodeForRole, acquire, release, probePeers, nodes,
 * getPinnedKey, unpin }.
 */
export function createNodeRegistry(opts = {}) {
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const probeTimeoutMs = Number.isFinite(opts.probeTimeoutMs) ? opts.probeTimeoutMs : DEFAULT_PROBE_TIMEOUT_MS;
  const nodesFile = opts.nodesFile || NODES_FILE_DEFAULT;
  const envRaw = opts.envRaw !== undefined ? opts.envRaw : process.env.TRUNCADOR_NODES;
  const nodes = new Map(); // id → normalized record
  // v0.5.0: TOFU pins persist via tofu-pins store (inert unless a pins file path is set)
  const pinStore = opts.pinStore || createTofuPinStore({ file: resolvePinsFile(opts) });
  const pins = new Map(pinStore.all()); // id → lowercase pinned key; survives remove() + restarts

  /** Register or update one node (partial updates merge over the stored record). */
  function upsert(input = {}) {
    const id = String(input.id || "").trim();
    if (!id) throw new Error("node-registry: id is required");
    const base = nodes.has(id) ? { ...nodes.get(id) } : {};
    for (const [k, v] of Object.entries(input)) {
      if (v !== undefined) base[k] = v; // heartbeat/update may omit untouched fields
    }
    const rec = normalizeNode(base);
    if (rec.publicKey != null) { // TOFU: first key seen pins the id; a swap is rejected
      if (!PUB_HEX_RE.test(rec.publicKey)) throw new Error(`node-registry: ${id} bad publicKey (need 88 hex chars)`);
      const pinned = pins.get(id);
      if (pinned == null) { pins.set(id, rec.publicKey.toLowerCase()); pinStore.set(id, rec.publicKey); }
      else if (pinned !== rec.publicKey.toLowerCase()) {
        throw new Error(`node-registry: ${id} Ed25519 key mismatch (TOFU pin)`);
      }
    }
    nodes.set(id, rec);
    return rec;
  }

  /** Liveness ping: refresh lastSeenAt and mark the node online. */
  function heartbeat(id, patch = {}) {
    return upsert({ ...patch, id, status: "online", lastSeenAt: new Date().toISOString() });
  }

  const get = (id) => nodes.get(String(id)) || null;
  const remove = (id) => nodes.delete(String(id));
  const list = () => [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id));

  /**
   * Deterministic role router: online nodes offering `role` with idle slots.
   * roleMode "locked" specialists win over "dynamic" fallbacks; ties break on
   * more slotsIdle first, then id — so the same fleet always routes the same.
   * { acquire: true } reserves one slot (slotsIdle -= 1) for the caller.
   * Thermal failover: nodes hotter than maxTempC are routed around while any
   * cooler candidate exists; if only hot nodes remain the best one is still
   * returned but tagged fallbackReason "thermal_throttle" so callers can log
   * the degraded pick (null still means "nothing eligible", unchanged).
   * v0.7.0 model policy: nodes whose discovered models are ALL excluded get
   * skipped; strictPin + a roleModels pin fails closed (null) if no node offers it.
   */
  function selectNodeForRole(role, { acquire = false } = {}) {
    const wanted = String(role || ""); const policy = opts.modelPolicy || readModelPolicy(); // operator lock: missing file → permissive, corrupt → strictPin
    let candidates = list().filter((n) => n.status === "online" && n.slotsIdle > 0 && n.roles.includes(wanted));
    if (policy.excludedModels && policy.excludedModels.length) {
      const banned = new Set(policy.excludedModels); candidates = candidates.filter((n) => !Array.isArray(n.models) || n.models.length === 0 || n.models.some((m) => !banned.has(m)));
    }
    const pinnedModel = policy.strictPin && policy.roleModels ? policy.roleModels[wanted] : null;
    if (pinnedModel) candidates = candidates.filter((n) => Array.isArray(n.models) && n.models.includes(pinnedModel)); // strict pin ⇒ fail closed
    const cool = candidates.filter((n) => !isThrottled(n));
    const pool = cool.length > 0 ? cool : candidates; // hot node still beats an empty fleet
    pool.sort((a, b) => {
      if (a.roleMode !== b.roleMode) return a.roleMode === "locked" ? -1 : 1;
      return (b.slotsIdle - a.slotsIdle) || a.id.localeCompare(b.id);
    });
    const pick = pool[0] || null;
    if (!pick) return null;
    if (!acquire) return { ...pick, fallbackReason: cool.length === 0 ? "thermal_throttle" : null };
    const rec = nodes.get(pick.id);
    rec.slotsIdle = Math.max(0, rec.slotsIdle - 1); // max_subagents = total_slots cap
    return { ...rec, fallbackReason: cool.length === 0 ? "thermal_throttle" : null };
  }

  /** Release a reserved slot back to the node (capped at slotsTotal). */
  function release(id) {
    const rec = nodes.get(String(id));
    if (!rec) return null;
    rec.slotsIdle = Math.min(rec.slotsTotal, rec.slotsIdle + 1);
    return { ...rec };
  }

  /** Merge configured peers (TRUNCADOR_NODES + nodes.json), then probe every node. */
  async function probePeers() {
    const peers = [];
    try { peers.push(...parseNodesEnv(envRaw)); } catch (err) { /* bad env — ignore, keep local */ }
    for (const peer of loadPeerNodes(nodesFile)) peers.push(peer);
    for (const peer of peers) upsert(peer);
    const probed = await Promise.all(list().map((n) =>
      n.id === LOCAL_NODE_ID ? probeLocalNode(n, fetchImpl, probeTimeoutMs) : probeNode(n, fetchImpl, probeTimeoutMs)));
    for (const rec of probed) nodes.set(rec.id, rec);
    return list();
  }

  // Auto-register the local node on boot; capabilities get refreshed by probing.
  upsert({
    id: LOCAL_NODE_ID,
    label: "local",
    url: opts.localUrl || process.env.TRUNCADOR_LLAMA_URL || DEFAULT_LLAMA_URL,
    roles: Array.isArray(opts.localRoles) ? opts.localRoles : ["workhorse"],
    sandbox: process.env.TRUNCADOR_SANDBOX || "none",
  });

  const getPinnedKey = (id) => pins.get(String(id)) || null;
  const unpin = (id) => { // operator action: accept a rotated key (CLI-only, no HTTP route)
    const had = pins.delete(String(id));
    if (had) pinStore.delete(id);
    return had;
  };

  return {
    upsert, register: upsert, heartbeat, get, remove, list, selectNodeForRole, release, probePeers, nodes,
    acquire: (r) => selectNodeForRole(r, { acquire: true }), getPinnedKey, unpin,
  };
}
