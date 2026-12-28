/**
 * Truncador — opt-in peer directory (runner/directory-client.mjs)
 * v0.5.0-dev Pass 2: a tiny metadata-only presence directory. DISABLED by
 * default; it activates only when TRUNCADOR_DIRECTORY_URL is https: or
 * http://127.0.0.1 (loopback dev). Heartbeats carry ONLY { nodeId, roles,
 * gpuTier, ttlSec: 60 } — never file contents, secrets, repo paths, prompts,
 * or hostnames beyond the loopback literal. Heartbeats are Ed25519-signed over
 * the canonical JSON payload so a directory can reject forgeries. Zero npm deps.
 */

import { sign, verify as verifySig } from "node:crypto";

export const HEARTBEAT_TTL_SEC = 60;
export const DIRECTORY_ENV = "TRUNCADOR_DIRECTORY_URL";
const MAX_ROLES = 8;

/** Only https: or the loopback literal is acceptable. Anything else → disabled. */
export function directoryAllowed(url) {
  let parsed;
  try { parsed = new URL(String(url || "")); } catch (err) { return false; }
  if (parsed.protocol === "https:") return true;
  return parsed.protocol === "http:" && parsed.hostname === "127.0.0.1";
}

/** Build the metadata-only heartbeat payload. Unknown fields are dropped. */
export function buildHeartbeat({ nodeId, roles = [], gpuTier = null } = {}) {
  const safeRoles = (Array.isArray(roles) ? roles : [])
    .map((r) => String(r).toLowerCase()).filter(Boolean).slice(0, MAX_ROLES);
  return {
    nodeId: String(nodeId || "").slice(0, 64),
    roles: safeRoles,
    gpuTier: gpuTier == null ? null : String(gpuTier).slice(0, 24),
    ttlSec: HEARTBEAT_TTL_SEC,
    at: new Date().toISOString(),
  };
}

/** Canonical JSON (sorted keys) so signature and verification agree byte-for-byte. */
export function canonicalize(payload) {
  const sorted = {};
  for (const k of Object.keys(payload).sort()) sorted[k] = payload[k];
  return JSON.stringify(sorted);
}

/** Sign a heartbeat with an Ed25519 private key (PEM or KeyObject). */
export function signHeartbeat(payload, privateKey) {
  const body = canonicalize(payload);
  const signature = sign(null, Buffer.from(body, "utf8"), privateKey).toString("base64");
  return { payload: JSON.parse(body), signature };
}

/** Verify a heartbeat signature against its Ed25519 public key. */
export function verifyHeartbeat({ payload, signature }, publicKey) {
  try {
    // One-shot Ed25519 verify: accepts a PEM string or a KeyObject as-is.
    return Boolean(verifySig(null, Buffer.from(canonicalize(payload || {}), "utf8"),
      publicKey, Buffer.from(String(signature || ""), "base64")));
  } catch (err) { return false; }
}

/**
 * Directory client factory. Seams: env (defaults process.env), fetchImpl,
 * nodeId, roles, gpuTier, intervalMs, privateKey (PEM/KeyObject or null →
 * unsigned heartbeats are rejected by the directory unless it is loopback dev).
 */
export function createDirectoryClient({ env = process.env, fetchImpl = globalThis.fetch,
  nodeId = "node-local", roles = [], gpuTier = null, intervalMs = HEARTBEAT_TTL_SEC * 1000,
  privateKey = null } = {}) {
  const url = String(env[DIRECTORY_ENV] || "");
  const enabled = directoryAllowed(url);
  let timer = null;
  let lastHeartbeat = null;
  let peers = [];

  async function sendOnce() {
    if (!enabled) return { ok: false, reason: "DISABLED" };
    const payload = buildHeartbeat({ nodeId, roles, gpuTier });
    const signed = privateKey ? signHeartbeat(payload, privateKey) : { payload, signature: null };
    try {
      const res = await fetchImpl(url.replace(/\/$/, "") + "/heartbeat", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(signed), signal: AbortSignal.timeout(5_000),
      });
      lastHeartbeat = { ok: res.ok, status: res.status, at: payload.at };
      return { ok: Boolean(res.ok), status: res.status };
    } catch (err) {
      lastHeartbeat = { ok: false, error: "FETCH_FAILED", at: payload.at };
      return { ok: false, reason: "FETCH_FAILED" };
    }
  }

  async function listPeers() {
    if (!enabled) return { ok: false, reason: "DISABLED", peers: [] };
    try {
      const res = await fetchImpl(url.replace(/\/$/, "") + "/peers", { signal: AbortSignal.timeout(5_000) });
      const data = res.ok ? await res.json() : null;
      peers = Array.isArray(data && data.peers) ? data.peers.filter((p) => p && p.nodeId) : [];
      return { ok: Boolean(res.ok), peers };
    } catch (err) { return { ok: false, reason: "FETCH_FAILED", peers: [] }; }
  }

  function start() {
    if (!enabled || timer) return { ok: enabled, started: Boolean(timer) };
    sendOnce(); // first beat is immediate; the interval is not a readiness sleep
    timer = setInterval(sendOnce, Math.max(1_000, Number(intervalMs) || HEARTBEAT_TTL_SEC * 1000));
    if (timer.unref) timer.unref();
    return { ok: true, started: true };
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    return { ok: true, stopped: true };
  }

  const state = () => ({ enabled, url: enabled ? url : null, lastHeartbeat, peerCount: peers.length });

  Object.assign(sendOnce, { listPeers, start, stop, state, buildHeartbeat });
  return sendOnce; // the handler itself beats; helpers hang off it like other seams
}