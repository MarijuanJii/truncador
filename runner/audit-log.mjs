/**
 * Truncador — append-only audit log (runner/audit-log.mjs)
 * v0.3.0-dev Pass 1: extracted from truncador-runner.mjs so the daemon stays
 * within the ≤350 LOC ceiling while growing the multi-node /nodes surface.
 * Append-only JSONL: rotates at maxBytes → <name>.1.jsonl, keeps the last
 * AUDIT_RAM_EVENTS events in RAM. v0.4.0-dev Pass 2C: with a `secret`, every
 * line is HMAC hash-chained via audit-chain.mjs (tamper evidence); without one
 * behavior is byte-identical to v0.3.0. Zero runtime npm dependencies.
 */

import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { chainLine, CHAIN_GENESIS } from "./audit-chain.mjs";

export { resolveAuditKey } from "./audit-chain.mjs"; // runner imports audit wiring from here

export const MAX_AUDIT_BYTES = 5 * 1024 * 1024; // rotate audit.jsonl at 5 MB
export const AUDIT_RAM_EVENTS = 50;

/** Append-only JSONL audit log: rotates at maxBytes → <name>.1.jsonl, RAM tail. */
export class AuditLog {
  constructor({ file, maxBytes = MAX_AUDIT_BYTES, secret = null } = {}) {
    if (!file) throw new Error("AuditLog: file is required");
    this.file = file;
    this.maxBytes = maxBytes;
    this.secret = secret == null ? null : String(secret); // set ⇒ HMAC hash-chained lines
    this.prevHash = null; // head of the chain; advances only after a durable write
    this.ram = []; // last AUDIT_RAM_EVENTS events
  }
  async append(event) {
    const rec = { at: new Date().toISOString(), ...event };
    this.ram.push(rec);
    while (this.ram.length > AUDIT_RAM_EVENTS) this.ram.shift();
    let line = JSON.stringify(rec) + "\n";
    let mac = null;
    if (this.secret != null) {
      const chained = chainLine(this.secret, this.prevHash || CHAIN_GENESIS, rec);
      line = chained.line;
      mac = chained.mac;
    }
    try {
      await mkdir(dirname(this.file), { recursive: true });
      const st = await stat(this.file).catch(() => null);
      if (st && st.size + Buffer.byteLength(line) > this.maxBytes) {
        await rename(this.file, this.file.replace(/\.jsonl$/, ".1.jsonl")); // rotate once
      }
      await appendFile(this.file, line);
      if (mac != null) this.prevHash = mac; // never advance on a failed write
    } catch (err) {
      rec.auditError = String((err && err.message) || err); // never break the caller
    }
    return rec;
  }
  recent() { return [...this.ram]; }
}
