/**
 * Truncador — Bandit model router (runner/bandit-router.mjs)
 * v0.4.5-dev Pass 2: the local llama-server is single-slot, so role→model picks
 * must earn their place. Every (role, model, outcomePass, latencyMs) outcome is
 * recorded in a bounded 500-entry JSONL telemetry log (path validated through
 * fs-guard.mjs); selectBestArm() scores arms with deterministic UCB1 — untried
 * arms are explored first, then the highest pass-rate arm wins with ties broken
 * by lower average latency. Roles mirror node-registry's NODE_ROLES subset.
 * Zero runtime npm dependencies; routes inherit the runner's HMAC auth.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertSafeWorkspacePath } from "./fs-guard.mjs";

export const BANDIT_ROLES = ["workhorse", "verifier", "observer", "audio"];
export const BANDIT_TELEMETRY_MAX = 500; // bounded ring: memory + JSONL never grow past this
const UCB1_EXPLORE = Math.SQRT2; // classic UCB1 exploration constant

/** Stats-map key for one arm. */
export function banditArmKey(role, model) { return `${role}|${model}`; }

/** Read one arm out of a Map-or-object stats table, tolerating missing entries. */
function armOf(stats, role, model) {
  const rec = stats instanceof Map ? stats.get(banditArmKey(role, model)) : (stats || {})[banditArmKey(role, model)];
  return { pulls: Number(rec && rec.pulls) || 0, passes: Number(rec && rec.passes) || 0, totalLatencyMs: Number(rec && rec.totalLatencyMs) || 0 };
}

/**
 * Deterministic UCB1 pick for `role` among `candidates`. Untried arms are
 * explored first (candidate order); afterwards score = passRate +
 * sqrt(2·ln(N)/n), ties → lower avg latency, then model name. Pure function.
 */
export function selectBestArm(role, candidates, stats) {
  const list = Array.from(candidates || []).filter((m) => typeof m === "string" && m.trim());
  if (!list.length) return null;
  let totalPulls = 0;
  for (const model of list) totalPulls += armOf(stats, role, model).pulls;
  let best = null;
  for (const model of list) {
    const arm = armOf(stats, role, model);
    if (arm.pulls === 0) return model; // explore untried arms first, deterministically
    const score = arm.passes / arm.pulls + UCB1_EXPLORE * Math.sqrt(Math.log(Math.max(2, totalPulls)) / arm.pulls);
    const avgLatency = arm.totalLatencyMs / arm.pulls;
    const better = !best || score > best.score + 1e-9
      || (Math.abs(score - best.score) <= 1e-9 && (avgLatency < best.avgLatency - 1e-9
        || (Math.abs(avgLatency - best.avgLatency) <= 1e-9 && model < best.model)));
    if (better) best = { model, score, avgLatency };
  }
  return best ? best.model : null;
}

/**
 * Route factory for truncador-runner.mjs: handle(pathname, rawBody, method) →
 * { status, body }. `dir` enables the JSONL telemetry log (fs-guard validated);
 * without it the router is memory-only. Returns the handler with .stats/.record
 * seams attached so tests and future squads can drive it without HTTP.
 */
export function createBanditRouter({ audit = null, dir = null, onEvent = null } = {}) {
  const stats = new Map(); // "role|model" → { pulls, passes, totalLatencyMs }
  const ring = []; // bounded telemetry records (newest last, ≤ BANDIT_TELEMETRY_MAX)
  let file = null;
  if (dir) {
    try { mkdirSync(dir, { recursive: true }); file = assertSafeWorkspacePath(dir, join(dir, "bandit-telemetry.jsonl")); }
    catch (err) { file = null; } // guard rejected the dir → memory-only telemetry
  }

  function bumpArm(role, model, pass, latencyMs) {
    const key = banditArmKey(role, model);
    const arm = stats.get(key) || { pulls: 0, passes: 0, totalLatencyMs: 0 };
    arm.pulls += 1;
    if (pass) arm.passes += 1;
    arm.totalLatencyMs += latencyMs;
    stats.set(key, arm);
  }

  function loadTelemetry() { // rebuild ring + stats from disk on boot; corrupt lines are skipped
    if (!file || !existsSync(file)) return;
    try {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        if (!line.trim()) continue;
        let rec = null; try { rec = JSON.parse(line); } catch (err) { continue; }
        if (!rec || !BANDIT_ROLES.includes(rec.role) || typeof rec.model !== "string" || !rec.model) continue;
        ring.push(rec); while (ring.length > BANDIT_TELEMETRY_MAX) ring.shift();
        bumpArm(rec.role, rec.model, !!rec.pass, Number(rec.latencyMs) || 0);
      }
    } catch (err) { /* unreadable file → start clean */ }
  }

  function persist(rewrote) { // append the newest line, or rewrite the whole ring after an eviction
    if (!file) return;
    try {
      if (rewrote) { const tmp = `${file}.tmp`; writeFileSync(tmp, ring.map((r) => JSON.stringify(r)).join("\n") + "\n"); renameSync(tmp, file); }
      else appendFileSync(file, `${JSON.stringify(ring[ring.length - 1])}\n`);
    } catch (err) { /* disk trouble must not break routing */ }
  }

  function record(role, model, outcomePass, latencyMs = 0) {
    const rec = { role, model: String(model).slice(0, 80), pass: !!outcomePass, latencyMs: Math.max(0, Number(latencyMs) || 0), at: Date.now() };
    ring.push(rec);
    let rewrote = false;
    if (ring.length > BANDIT_TELEMETRY_MAX) { ring.shift(); rewrote = true; } // bounded eviction
    bumpArm(role, rec.model, rec.pass, rec.latencyMs);
    persist(rewrote);
    return rec;
  }

  function snapshot() {
    return Array.from(stats.entries()).map(([key, arm]) => ({
      role: key.split("|")[0], model: key.split("|")[1], pulls: arm.pulls, passes: arm.passes,
      passRate: arm.pulls ? arm.passes / arm.pulls : 0,
      avgLatencyMs: arm.pulls ? Math.round(arm.totalLatencyMs / arm.pulls) : 0,
    })).sort((a, b) => a.role.localeCompare(b.role) || a.model.localeCompare(b.model));
  }

  loadTelemetry();

  const handle = async (pathname, rawBody, method = "POST") => {
    if (method === "GET" && pathname === "/bandit/stats") {
      return { status: 200, body: { roles: BANDIT_ROLES, arms: snapshot(), telemetry: ring.length } };
    }
    if (method === "POST" && pathname === "/bandit/record") {
      let payload = {};
      try { payload = JSON.parse(rawBody || "{}"); } catch (err) { return { status: 400, body: { error: "BAD_JSON" } }; }
      const role = String((payload && payload.role) || "");
      const model = String((payload && payload.model) || "").trim();
      if (!BANDIT_ROLES.includes(role)) return { status: 400, body: { error: "BAD_ROLE", roles: BANDIT_ROLES } };
      if (!model) return { status: 400, body: { error: "MODEL_REQUIRED" } };
      const rec = record(role, model, !!(payload && payload.outcomePass), Number(payload && payload.latencyMs));
      if (audit) await audit.append({ type: "bandit-record", role, model: rec.model, pass: rec.pass });
      if (onEvent) onEvent(rec); // SSE broadcast — connected surfaces see routing outcomes
      return { status: 200, body: { ok: true, record: rec, telemetry: ring.length } };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  };

  handle.stats = snapshot;
  handle.record = record;
  handle.select = (role, candidates) => selectBestArm(role, candidates, stats);
  handle.ring = ring;
  return handle;
}
