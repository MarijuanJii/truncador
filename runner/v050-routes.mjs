/**
 * Truncador — v0.5.0 Pass 2 grouped routes (runner/v050-routes.mjs)
 * ONE handler mounts every Pass 2 surface so truncador-runner.mjs grows by a
 * single `if` line: /quorum/check, /escalation/next, /shift/state,
 * /session/ledger, /cartridges/load, /directory/peers, /topology, /briefing.
 * Mounted AFTER HMAC signature verification (inherited auth). /topology and
 * /briefing are whitelist-sanitized: no urls, keys, paths, or prompt text —
 * anything free-form passes through redactor.redactString before it ships.
 * Zero runtime npm dependencies.
 */

import { basename } from "node:path";
import { createRequire } from "node:module";
import { evaluateQuorum, resolveEscalationTier } from "./quorum-gate.mjs";
import { createShiftScheduler, sliceLedgerForRole } from "./shift-scheduler.mjs";
import { loadCartridge, CARTRIDGE_FILE } from "./cartridge-loader.mjs";
import { createDirectoryClient } from "./directory-client.mjs";
import { createV060Routes } from "./v060-routes.mjs"; // Pass 1 routes chain off the end of handle()
import { createV060Pass2Routes } from "./v060-pass2-routes.mjs"; // v0.6.0 Pass 2 chains before Pass 1

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

/** Whitelist projection: only listed fields survive — the core of sanitization. */
function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj && obj[f] !== undefined) out[f] = obj[f];
  return out;
}

/** Free-form strings get redacted + flattened before they leave the daemon. */
const safeText = (s, max = 240) => redactor.redactString(String(s == null ? "" : s)).replace(/\s+/g, " ").trim().slice(0, max);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

function parseBody(raw) {
  try { return JSON.parse(String(raw || "") || "{}"); } catch (err) { return null; }
}

/** Send a JSON reply and report "handled" in one step. */
const json = (res, status, obj) => { sendJson(res, status, obj); return true; };

/** Node topology rows: id/roles/status/tier/GPU/slots only — never url or keys. */
export function topologyNodes(nodes) {
  const list = Array.isArray(nodes) ? nodes : (nodes && typeof nodes.list === "function" ? nodes.list() : []);
  return list.map((n) => ({
    id: safeText(n.id, 64), roles: Array.isArray(n.roles) ? n.roles.map((r) => safeText(r, 24)) : [],
    status: n.status === "online" ? "online" : "offline", tier: n.tier === "host" ? "host" : "sidecar",
    gpu: safeText(n.gpu, 48) || null, gpuTempC: Number.isFinite(n.gpuTempC) ? n.gpuTempC : null,
    vramMiB: Number.isFinite(n.vramMiB) ? n.vramMiB : 0, slotsIdle: n.slotsIdle | 0, slotsTotal: n.slotsTotal | 0,
  }));
}

/** Antibody rows for /briefing: newest first, sanitized step ids. */
export function antibodyRules(antibodies, limit = 3) {
  const snap = antibodies && typeof antibodies.snapshot === "function" ? antibodies.snapshot() : [];
  return [...snap].sort((a, b) => String(b.lastFailAt || "").localeCompare(String(a.lastFailAt || "")))
    .slice(0, limit).map((r) => ({ stepId: safeText(r.stepId, 64), fails: r.fails | 0,
      quarantined: Boolean(r.quarantined), healed: Boolean(r.healed), lastFailAt: r.lastFailAt || null }));
}

/** Latest Sentinel PASS from the audit tail (gate events land there verbatim). */
export function latestSentinelPass(audit) {
  const events = audit && typeof audit.recent === "function" ? audit.recent() : [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const e = events[i];
    if (e && e.type === "sentinel" && e.status === "PASS") {
      return { stepId: safeText(e.stepId, 64), at: e.at || e.ts || null };
    }
  }
  return null;
}

/**
 * Factory. Deps: { nodes, antibodies, leases, banditRouter, audit, scheduler,
 * directoryClient, env }. Returns async (req, res, pathname, rawBody) => true
 * when a Pass 2 route handled the request, false to fall through (→ 404).
 */
export function createV050Routes(deps = {}) {
  const nodes = deps.nodes;
  const antibodies = deps.antibodies;
  const leases = deps.leases;
  const banditRouter = deps.banditRouter;
  const audit = deps.audit;
  const scheduler = deps.scheduler || createShiftScheduler({ sessionDir: deps.sessionDir });
  const directory = deps.directoryClient || createDirectoryClient({ env: deps.env, privateKey: deps.directoryPrivateKey || null });
  const v060 = deps.v060 || createV060Routes({ vault: deps.vault, repoRoot: deps.repoRoot, env: deps.env });
  const pass2 = deps.pass2 || createV060Pass2Routes({ memory: deps.memory, banditRouter, audit,
    env: deps.env, repoRoot: deps.repoRoot, configDir: deps.configDir, fallback: v060 });

  async function handle(req, res, pathname, rawBody) {
    const method = req.method;
    if (method === "POST" && pathname === "/quorum/check") { // 2-of-2 quorum + shadow failover verdict
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      return json(res, 200, evaluateQuorum(payload));
    }
    if (method === "POST" && pathname === "/escalation/next") { // graduated local → cloud-rescue → human-halt ladder
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      return json(res, 200, resolveEscalationTier(payload));
    }
    if (pathname === "/shift/state") { // GET reads scheduler state; POST sets mode or requests a guarded swap
      if (method === "GET") return json(res, 200, scheduler.state());
      if (method !== "POST") return false;
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      try {
        if (payload.mode !== undefined) return json(res, 200, scheduler.setMode(payload.mode));
        const out = await scheduler.requestSwap({ nodeId: payload.nodeId, queuedSteps: payload.queuedSteps });
        return json(res, out.ok ? 200 : 409, out);
      } catch (err) { return json(res, 400, { error: String((err && err.message) || err) }); }
    }
    if (pathname === "/session/ledger") { // GET lists sessions; POST upserts or slices for a role
      if (method === "GET") {
        const ids = scheduler.state().sessions;
        return json(res, 200, { sessions: ids.map((id) => safeText(id, 80)) });
      }
      if (method !== "POST") return false;
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      try {
        if (payload.action === "slice") { // role-scoped view — compact for scout/verifier/observer
          const rec = scheduler.loadLedger(String(payload.sessionId || ""));
          if (!rec) return json(res, 404, { error: "NO_SESSION" });
          return json(res, 200, sliceLedgerForRole(rec, payload.role));
        }
        return json(res, 200, pick(scheduler.upsertLedger(payload), ["sessionId", "updatedAt"]));
      } catch (err) { return json(res, 400, { error: String((err && err.message) || err) }); }
    }
    if (method === "POST" && pathname === "/cartridges/load") { // strict schema + optional Ed25519 verify
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      let out;
      try {
        if (payload.file) { // only a literal truncador-pack.json may be loaded from disk
          if (basename(String(payload.file)) !== CARTRIDGE_FILE) return json(res, 400, { error: "BAD_FILE" });
          out = loadCartridge({ file: String(payload.file), signatureB64: payload.signatureB64 || null,
            publicKey: process.env.TRUNCADOR_CARTRIDGE_PUBKEY || null });
        } else {
          out = loadCartridge({ raw: JSON.stringify(payload.pack || payload),
            signatureB64: payload.signatureB64 || null, publicKey: process.env.TRUNCADOR_CARTRIDGE_PUBKEY || null });
        }
      } catch (err) { return json(res, 400, { error: "LOAD_FAILED" }); }
      return json(res, out.ok ? 200 : 422, out);
    }
    if (method === "GET" && pathname === "/directory/peers") { // opt-in directory: metadata-only peer list
      const out = await directory.listPeers();
      return json(res, out.ok ? 200 : 503, out);
    }
    if (method === "GET" && pathname === "/topology") { // node/role/GPU + UCB1 arms + antibody graph, sanitized
      const arms = banditRouter && typeof banditRouter.stats === "function" ? banditRouter.stats() : [];
      return json(res, 200, {
        nodes: topologyNodes(nodes),
        ucb1: arms.map((a) => ({ role: safeText(a.role, 24), model: safeText(a.model, 64), pulls: a.pulls | 0, passRate: a.passRate })),
        antibodies: antibodyRules(antibodies, 8).map((r) => ({ stepId: r.stepId, fails: r.fails, quarantined: r.quarantined })),
      });
    }
    if (method === "GET" && pathname === "/briefing") { // Morning Briefing: Sentinel PASS + lease count + new antibodies
      const active = leases && typeof leases.leases === "function" ? leases.leases().length : 0;
      return json(res, 200, {
        latestSentinelPass: latestSentinelPass(audit), activeLeases: active, antibodyRules: antibodyRules(antibodies),
      });
    }
    return pass2(req, res, pathname, rawBody); // not a v0.5.0 path — chain v0.6.0 Pass 2 → Pass 1 → the runner's 404
  }

  Object.assign(handle, { scheduler, directory, v060, pass2 }); // seams for tests + deck wiring
  return handle;
}