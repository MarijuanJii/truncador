/**
 * Truncador — append-only audit log (runner/audit-log.mjs)
 * v0.3.0-dev Pass 1: extracted from truncador-runner.mjs so the daemon stays
 * within the ≤350 LOC ceiling while growing the multi-node /nodes surface.
 * Append-only JSONL: rotates at maxBytes → <name>.1.jsonl, keeps the last
 * AUDIT_RAM_EVENTS events in RAM. Zero runtime npm dependencies.
 */

import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";

export const MAX_AUDIT_BYTES = 5 * 1024 * 1024; // rotate audit.jsonl at 5 MB
export const AUDIT_RAM_EVENTS = 50;

/** Append-only JSONL audit log: rotates at maxBytes → <name>.1.jsonl, RAM tail. */
export class AuditLog {
  constructor({ file, maxBytes = MAX_AUDIT_BYTES } = {}) {
    if (!file) throw new Error("AuditLog: file is required");
    this.file = file;
    this.maxBytes = maxBytes;
    this.ram = []; // last AUDIT_RAM_EVENTS events
  }
  async append(event) {
    const rec = { at: new Date().toISOString(), ...event };
    this.ram.push(rec);
    while (this.ram.length > AUDIT_RAM_EVENTS) this.ram.shift();
    const line = JSON.stringify(rec) + "\n";
    try {
      await mkdir(dirname(this.file), { recursive: true });
      const st = await stat(this.file).catch(() => null);
      if (st && st.size + Buffer.byteLength(line) > this.maxBytes) {
        await rename(this.file, this.file.replace(/\.jsonl$/, ".1.jsonl")); // rotate once
      }
      await appendFile(this.file, line);
    } catch (err) {
      rec.auditError = String((err && err.message) || err); // never break the caller
    }
    return rec;
  }
  recent() { return [...this.ram]; }
}
