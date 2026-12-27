/**
 * Truncador — HMAC hash-chained audit log (runner/audit-chain.mjs)
 * v0.4.0-dev Pass 2C: tamper evidence for runner/audit/audit.jsonl. Every line
 * carries { chain: { prev, mac } } where mac = HMAC-SHA256(auditKey, prev + "." +
 * JSON.stringify(record)) — the same HMAC primitive as request signing, keyed by
 * a stable 0600 audit key (NOT the per-boot runner secret). Editing, deleting,
 * duplicating or reordering any line breaks the chain; verifyAuditChain() reports
 * the first broken line. Tail truncation is only detectable against an externally
 * recorded head mac (the CLI prints it — ship audit.jsonl off-box or read-only).
 * Zero runtime npm dependencies; also a CLI: node runner/audit-chain.mjs [file].
 */

import { createHmac, randomBytes } from "node:crypto";
import { readFileSync, existsSync, mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CHAIN_GENESIS = "0".repeat(64); // prev hash of the very first line
const AUDIT_DIR = join(dirname(fileURLToPath(import.meta.url)), "audit");

/** HMAC-SHA256(secret, `${prev}.${body}`) hex — same shape as signRequest(). */
export function chainMac(secret, prev, body) {
  return createHmac("sha256", String(secret)).update(`${prev}.${body}`).digest("hex");
}

/** Serialize one record into its chained JSONL line; returns { line, mac }. */
export function chainLine(secret, prevHash, rec) {
  const body = JSON.stringify(rec);
  const mac = chainMac(secret, prevHash, body);
  return { line: `${JSON.stringify({ ...rec, chain: { prev: prevHash, mac } })}\n`, mac };
}

/**
 * Verify a chained audit log. Follows one rotation generation: <base>.1.jsonl
 * (if present) is verified first, then the live file, carrying the head hash.
 * Every line's prev/mac linkage is strict — edits, deletes, duplicates,
 * reorders and inserts all fail. Genesis is soft: rotation overwrites .1.jsonl,
 * so after two rotations the surviving head legitimately continues a lost
 * history; that (indistinguishable from a deleted archive) reports
 * fromGenesis:false instead of failing. Archive runner/audit/ to restore full
 * genesis coverage. Tail truncation needs an externally recorded head mac.
 */
export function verifyAuditChain(file, secret) {
  const rotated = file.replace(/\.jsonl$/, ".1.jsonl");
  const files = [existsSync(rotated) ? rotated : null, existsSync(file) ? file : null].filter(Boolean);
  let prev = CHAIN_GENESIS;
  let count = 0;
  let fromGenesis = true; // false ⇒ history before the surviving head is gone
  for (const f of files) {
    const lines = readFileSync(f, "utf8").split("\n").filter((l) => l.trim());
    for (let i = 0; i < lines.length; i++) {
      let rec = null;
      try { rec = JSON.parse(lines[i]); } catch (err) { return bad(f, i + 1, "malformed JSON"); }
      const { chain, ...rest } = rec || {};
      if (!chain || typeof chain !== "object") return bad(f, i + 1, "missing chain field");
      if (chain.prev !== prev) {
        if (count === 0 && prev === CHAIN_GENESIS) fromGenesis = false; // lost head: keep verifying links
        else return bad(f, i + 1, "prev hash mismatch");
      }
      if (chain.mac !== chainMac(secret, chain.prev, JSON.stringify(rest))) {
        return bad(f, i + 1, "mac mismatch");
      }
      prev = chain.mac;
      count++;
    }
  }
  return { ok: true, count, files: files.length, head: prev, fromGenesis };
}

const bad = (file, line, reason) => ({ ok: false, file, line, reason });

/**
 * Stable audit key: TRUNCADOR_AUDIT_KEY env wins; otherwise read-or-create a
 * 0600 hex key file (default: alongside the log). A corrupt existing key file
 * throws — fail closed rather than silently start a new chain.
 */
export function resolveAuditKey(path = join(AUDIT_DIR, "audit.key")) {
  if (process.env.TRUNCADOR_AUDIT_KEY) return process.env.TRUNCADOR_AUDIT_KEY.trim();
  let existing = null;
  try { existing = readFileSync(path, "utf8").trim(); } catch (err) { /* first boot */ }
  if (existing != null) {
    if (!/^[0-9a-f]{32,}$/i.test(existing)) throw new Error(`audit-chain: key file ${path} is corrupt`);
    return existing;
  }
  const key = randomBytes(32).toString("hex");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${key}\n`, { mode: 0o600 });
  chmodSync(path, 0o600); // writeFileSync ignores mode on pre-existing files
  return key;
}

// --- CLI: node runner/audit-chain.mjs [file] [--key path] -----------------------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const keyAt = args.indexOf("--key");
  const file = args.filter((a, i) => a !== "--key" && (keyAt < 0 || i < keyAt))[0] || join(AUDIT_DIR, "audit.jsonl");
  try {
    const result = verifyAuditChain(file, resolveAuditKey(keyAt >= 0 ? args[keyAt + 1] : undefined));
    if (!result.ok) {
      console.error(`BROKEN ${result.file} line ${result.line}: ${result.reason}`);
      process.exit(1);
    }
    console.log(`ok   ${file}: ${result.count} chained events across ${result.files} file(s)`);
    if (!result.fromGenesis) {
      console.warn("WARN chain head continues a lost history (rotated away or deleted archive);" +
        " archive runner/audit/ to restore genesis coverage");
    }
    console.log(`head ${result.head} — record this to detect tail truncation`);
  } catch (err) {
    console.error(`FAIL ${String((err && err.message) || err)}`);
    process.exit(1);
  }
}
