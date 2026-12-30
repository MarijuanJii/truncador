/**
 * Truncador — boot secret persistence (runner/boot-secret.mjs)
 * v0.4.5-dev Pass 1: extracted from truncador-runner.mjs to keep the daemon
 * under the ≤350 LOC ceiling while the voice bridge + antibody memory land.
 * v0.6.2: the 0600 secret now persists across boots — TRUNCADOR_SECRET env
 * wins; otherwise an existing valid (>=32-char) file is loaded and reused.
 * A fresh secret is generated only when the file is missing/invalid or
 * `--rotate-secret` was passed.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const DEFAULT_SECRET_PATH = join(homedir(), ".config", "truncador", "runner.secret");

/** Boot secret: env pin wins; else reuse a valid >=32-char file secret; rotate only when missing/invalid or opts.rotate. */
export function resolveBootSecret(secretPath = DEFAULT_SECRET_PATH, opts = {}) {
  if (process.env.TRUNCADOR_SECRET) return { secret: process.env.TRUNCADOR_SECRET, rotated: false };
  mkdirSync(dirname(secretPath), { recursive: true, mode: 0o700 });
  let existing = "";
  try { existing = readFileSync(secretPath, "utf8").trim(); } catch (err) { /* missing file → rotate below */ }
  if (!opts.rotate && /^\S{32,}$/.test(existing)) {
    chmodSync(secretPath, 0o600); // repair loose permissions on the reused file
    return { secret: existing, rotated: false, reused: true };
  }
  const secret = randomBytes(32).toString("hex");
  writeFileSync(secretPath, `${secret}\n`, { mode: 0o600 });
  chmodSync(secretPath, 0o600); // writeFileSync ignores mode on pre-existing files
  return { secret, rotated: true };
}
