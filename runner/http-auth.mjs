/**
 * Truncador — HMAC request auth (runner/http-auth.mjs)
 * v0.4.5-dev Pass 2: extracted from truncador-runner.mjs to keep the daemon
 * under the LOC ceiling while the bandit router, lease manager and timelapse
 * ledger routes land. Signs/verifies X-Truncador-Sig over
 * `${ts}.${method}.${path}.${body}` with a ≤60s replay window.
 * Zero runtime npm dependencies (node:crypto only).
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const REPLAY_WINDOW_MS = 60_000;

/** Sign a request: HMAC-SHA256(secret, `${ts}.${method}.${path}.${body}`) hex. */
export function signRequest(secret, ts, method, path, body = "") {
  return createHmac("sha256", String(secret)).update(`${ts}.${method}.${path}.${body}`).digest("hex");
}

/** Verify X-Truncador-Sig + X-Truncador-Timestamp (≤60s replay window). */
export function verifySignature(secret, headers, method, path, body = "") {
  const sig = headers["x-truncador-sig"];
  const ts = Number(headers["x-truncador-timestamp"]);
  if (typeof sig !== "string" || !/^[0-9a-f]{64}$/i.test(sig) || !Number.isFinite(ts)) return false;
  if (Math.abs(Date.now() - ts) > REPLAY_WINDOW_MS) return false; // replay window
  const expected = Buffer.from(signRequest(secret, ts, method, path, body), "hex");
  const actual = Buffer.from(sig, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
