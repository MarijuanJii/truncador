/**
 * Truncador — boot secret rotation (runner/boot-secret.mjs)
 * v0.4.5-dev Pass 1: extracted from truncador-runner.mjs to keep the daemon
 * under the ≤350 LOC ceiling while the voice bridge + antibody memory land.
 * TRUNCADOR_SECRET env wins; otherwise rotate a fresh 0600 file every boot so
 * a leaked secret file can never sign requests for the next run.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const DEFAULT_SECRET_PATH = join(homedir(), ".config", "truncador", "runner.secret");

/** Boot secret: TRUNCADOR_SECRET env wins; otherwise rotate a fresh 0600 file every boot. */
export function resolveBootSecret(secretPath = DEFAULT_SECRET_PATH) {
  if (process.env.TRUNCADOR_SECRET) return { secret: process.env.TRUNCADOR_SECRET, rotated: false };
  mkdirSync(dirname(secretPath), { recursive: true, mode: 0o700 });
  const secret = randomBytes(32).toString("hex");
  writeFileSync(secretPath, `${secret}\n`, { mode: 0o600 });
  chmodSync(secretPath, 0o600); // writeFileSync ignores mode on pre-existing files
  return { secret, rotated: true };
}
