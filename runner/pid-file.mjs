/** Truncador — PID file helper (runner/pid-file.mjs). v0.6.3: the runner writes its PID at boot so the
 * Native Messaging host (native-host.mjs) can SIGTERM exactly that process on "stop"; removed on clean exit. */

"use strict";

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const PID_FILE_DEFAULT = join(homedir(), ".config", "truncador", "runner.pid");

/** Write the PID (best effort — a read-only config dir must never crash the daemon). */
export function writePidFile(file = PID_FILE_DEFAULT, pid = process.pid) {
  try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${pid}\n`, "utf8"); } catch (err) { /* best effort */ }
}

/** Read the stored PID; null when the file is absent or malformed. */
export function readPidFile(file = PID_FILE_DEFAULT) {
  try {
    const n = Number.parseInt(readFileSync(file, "utf8").trim(), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch (err) { return null; }
}

/** Remove the file only when it still points at `pid` — never clobber a newer boot's file. */
export function removePidFile(file = PID_FILE_DEFAULT, pid = process.pid) {
  try { if (readPidFile(file) === pid) rmSync(file, { force: true }); } catch (err) { /* best effort */ }
}
