/**
 * Truncador — Self-Healing Antibody immune memory (runner/antibody-store.mjs)
 * v0.4.5-dev Pass 1: the Sentinel gate already detects repeated failures, but a
 * fresh boot forgets them. This module remembers every fail signature
 * (`stepId|diffSignature`) so a known-bad step can be healed or quarantined
 * before it burns tokens again. Records persist to a JSON file next to the
 * audit log; the in-memory Map is the hot path, disk is only for restarts.
 * Zero runtime npm dependencies.
 */

import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

export const ANTIBODY_HEAL_THRESHOLD = 2; // ≥2 fails on one signature → suggest heal
export const ANTIBODY_QUARANTINE_THRESHOLD = 4; // ≥4 → quarantine the step until healed
export const ANTIBODY_MAX_SIGNATURES = 500; // bounded memory: evict oldest when full

/** Fail-signature key shared with sentinel-gate's internal map. */
export function antibodyKey(stepId, diffSignature) {
  return `${stepId || "?"}|${diffSignature || ""}`;
}

/**
 * Immune-memory store.
 * @param {{ dir?: string|null }} opts `dir` = directory for antibodies.json (null keeps memory-only).
 */
export function createAntibodyStore({ dir = null } = {}) {
  const file = dir ? join(dir, "antibodies.json") : null;
  /** @type {Map<string, {stepId: string, diffSignature: string, fails: number, lastFailAt: number, quarantined: boolean, healed: boolean}>} */
  const records = new Map();

  function load() {
    if (!file) return;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      for (const [key, rec] of Object.entries(raw || {})) {
        if (rec && typeof rec === "object") records.set(key, rec);
      }
    } catch (err) { /* corrupt file → start clean */ }
  }

  function save() {
    if (!file) return;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const obj = Object.fromEntries(records);
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(obj, null, 2));
      renameSync(tmp, file); // atomic-ish swap: never leave a half-written memory
    } catch (err) { /* disk trouble must not break the run */ }
  }

  load();

  return {
    /** Record one failure; returns the antibody record after update. */
    recordFail(stepId, diffSignature, now = Date.now()) {
      const key = antibodyKey(stepId, diffSignature);
      const prev = records.get(key) || { stepId: String(stepId || "?"), diffSignature: String(diffSignature || ""), fails: 0, lastFailAt: 0, quarantined: false, healed: false };
      prev.fails += 1;
      prev.lastFailAt = now;
      if (prev.fails >= ANTIBODY_QUARANTINE_THRESHOLD) prev.quarantined = true;
      records.set(key, prev);
      while (records.size > ANTIBODY_MAX_SIGNATURES) {
        const oldest = records.keys().next().value; // Map preserves insertion order
        if (oldest === undefined) break;
        records.delete(oldest);
      }
      save();
      return prev;
    },

    /** Mark a signature healed after a pass; clears quarantine. */
    recordHeal(stepId, diffSignature) {
      const key = antibodyKey(stepId, diffSignature);
      const rec = records.get(key);
      if (!rec) return null;
      rec.healed = true;
      rec.quarantined = false;
      save();
      return rec;
    },

    /** Pure verdict for the gate/UI: "ok" | "heal" | "quarantine". */
    verdict(stepId, diffSignature) {
      const rec = records.get(antibodyKey(stepId, diffSignature));
      if (!rec || rec.healed) return { status: "ok", fails: 0 };
      if (rec.quarantined || rec.fails >= ANTIBODY_QUARANTINE_THRESHOLD) return { status: "quarantine", fails: rec.fails };
      if (rec.fails >= ANTIBODY_HEAL_THRESHOLD) return { status: "heal", fails: rec.fails };
      return { status: "ok", fails: rec.fails };
    },

    /** Snapshot for audit/SSE consumers. */
    snapshot() {
      return Array.from(records.values()).map((r) => ({ ...r }));
    },

    reset() { records.clear(); save(); },
  };
}
