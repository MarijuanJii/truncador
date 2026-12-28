/**
 * Truncador — signed skill cartridges (runner/cartridge-loader.mjs)
 * v0.5.0-dev Pass 2: a cartridge is ONE JSON document (truncador-pack.json)
 * with a strict schema (name, version, stack, steps, gates). Cartridges are
 * data, never code: any executable script/hook shape is rejected outright.
 * Signatures are optional Ed25519 verify (public key via TRUNCADOR_CARTRIDGE_PUBKEY
 * or an explicit publicKey); when a signature is present it MUST verify. Every
 * prompt template passes through fence.js neutralizeUntrustedDirectives()
 * before activation so injected directives cannot steer the model. Zero npm deps.
 */

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { verify as publicVerify } from "node:crypto";

const require = createRequire(import.meta.url);
const fence = require("../extension/fence.js"); // global + module.exports seam

export const CARTRIDGE_FILE = "truncador-pack.json";
export const SCHEMA_KEYS = ["name", "version", "stack", "steps", "gates"];
export const MAX_STEPS = 24;
export const MAX_TEXT_LEN = 8_000; // per prompt template — a cartridge, not a novel

/** Keys whose mere presence marks an executable payload: hard reject. */
const EXECUTABLE_KEYS = new Set([
  "script", "scripts", "hook", "hooks", "exec", "execFile", "spawn", "shell",
  "command", "commands", "cmd", "bin", "postinstall", "preinstall", "lifecycle",
]);

/** Recursively scan a value for executable-shape keys. Returns the offending path or null. */
export function findExecutableKey(value, path = "") {
  if (Array.isArray(value)) {
    return value.map((v, i) => findExecutableKey(v, `${path}[${i}]`)).find(Boolean) || null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (EXECUTABLE_KEYS.has(k.toLowerCase())) return path ? `${path}.${k}` : k;
      const hit = findExecutableKey(v, path ? `${path}.${k}` : k);
      if (hit) return hit;
    }
  }
  return null;
}

/** Strict schema validation. Returns { ok, errors } — no partial acceptance. */
export function validateCartridge(pack) {
  const errors = [];
  if (!pack || typeof pack !== "object" || Array.isArray(pack)) return { ok: false, errors: ["PACK_NOT_OBJECT"] };
  for (const key of SCHEMA_KEYS) {
    if (!(key in pack)) errors.push(`MISSING_${key.toUpperCase()}`);
  }
  const extra = Object.keys(pack).filter((k) => !SCHEMA_KEYS.includes(k));
  if (extra.length) errors.push(`UNKNOWN_KEYS:${extra.join(",")}`);
  if (!/^[a-z0-9][a-z0-9._-]{1,62}$/i.test(String(pack.name || ""))) errors.push("BAD_NAME");
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(pack.version || ""))) errors.push("BAD_VERSION");
  if (typeof pack.stack !== "string" || !pack.stack.trim()) errors.push("BAD_STACK");
  if (!Array.isArray(pack.steps) || !pack.steps.length || pack.steps.length > MAX_STEPS) errors.push("BAD_STEPS");
  else {
    pack.steps.forEach((s, i) => {
      if (!s || typeof s !== "object") return void errors.push(`STEP_${i}_NOT_OBJECT`);
      if (typeof s.id !== "string" || !s.id.trim()) errors.push(`STEP_${i}_NO_ID`);
      const bad = findExecutableKey(s, `steps[${i}]`);
      if (bad) errors.push(`EXECUTABLE_KEY:${bad}`);
    });
  }
  if (!Array.isArray(pack.gates)) errors.push("BAD_GATES");
  const execRoot = findExecutableKey(pack, "");
  if (execRoot) errors.push(`EXECUTABLE_KEY:${execRoot}`);
  return { ok: errors.length === 0, errors };
}

/** Verify an optional Ed25519 signature over the raw pack bytes. */
export function verifySignature(rawBytes, signatureB64, publicKeyPem) {
  if (!signatureB64 || !publicKeyPem) return { verified: false, reason: "NO_SIGNATURE_OR_KEY" };
  try {
    // publicKey may be a PEM string or a KeyObject — pass either through as-is.
    const ok = publicVerify(null, Buffer.from(rawBytes), publicKeyPem, Buffer.from(String(signatureB64), "base64"));
    return { verified: Boolean(ok) };
  } catch (err) { return { verified: false, reason: "BAD_SIGNATURE" }; }
}

/** Neutralize every prompt template in the pack via fence.js before activation. */
export function sanitizePrompts(pack) {
  const steps = (pack.steps || []).map((s) => ({
    ...s,
    prompt: typeof s.prompt === "string" ? fence.neutralizeUntrustedDirectives(s.prompt) : s.prompt,
  }));
  return { ...pack, steps };
}

/**
 * Load one cartridge from disk (or a parsed object via loadPack). A signature
 * is optional; when present it must verify against the given public key.
 * Returns { ok, pack?, errors }. Sanitized prompts only — never raw templates.
 */
export function loadCartridge({ file = null, raw = null, signatureB64 = null, publicKey = null } = {}) {
  const bytes = raw != null ? Buffer.from(String(raw), "utf8") : readFileSync(file);
  let pack;
  try { pack = JSON.parse(bytes.toString("utf8")); } catch (err) { return { ok: false, errors: ["BAD_JSON"] }; }
  const check = validateCartridge(pack);
  if (!check.ok) return { ok: false, errors: check.errors };
  const sig = verifySignature(bytes, signatureB64, publicKey);
  if (signatureB64 && !sig.verified) return { ok: false, errors: ["SIGNATURE_INVALID"] };
  return { ok: true, pack: sanitizePrompts(pack), signature: sig };
}

/** Load a pack from an already-parsed JSON object (tests / in-process callers). */
export function loadPack(pack, { signatureB64 = null, publicKey = null } = {}) {
  const bytes = Buffer.from(JSON.stringify(pack), "utf8");
  return loadCartridge({ raw: bytes, signatureB64, publicKey });
}