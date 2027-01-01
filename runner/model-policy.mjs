/**
 * Truncador — v0.7.0 operator-locked model policy (runner/model-policy.mjs)
 *
 * ~/.config/truncador/model-policy.json (mode 0600) is the single source of
 * truth for which models the fleet may use: excludedModels[] bans models
 * fleet-wide, roleModels{} pins one model per role, and strictPin:true makes
 * routing fail closed when a pinned model is offered by no online node.
 * Missing file → permissive default; corrupt/unreadable file → fail-closed
 * strict (strictPin true) so a damaged policy can never silently widen access.
 * Writes are validated, atomic (temp + rename) and chmod 0600 — only the
 * operator's signed POST (model-policy-routes.mjs) ever reaches writeModelPolicy.
 * Zero runtime npm dependencies.
 */

import { readFileSync, writeFileSync, mkdirSync, chmodSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

export const POLICY_FILE_DEFAULT = join(homedir(), ".config", "truncador", "model-policy.json");
export const POLICY_ROLES = ["workhorse", "verifier", "observer", "distiller", "scribe", "saboteur", "audio"]; // mirrors node-registry NODE_ROLES
const PERMISSIVE = () => ({ excludedModels: [], roleModels: {}, strictPin: false });

/** Validate + normalize one policy object; throws on anything the operator did not mean. */
function validatePolicy(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("model-policy: object required");
  const excluded = input.excludedModels === undefined ? [] : input.excludedModels;
  if (!Array.isArray(excluded) || excluded.some((m) => typeof m !== "string" || !m.trim())) {
    throw new Error("model-policy: excludedModels must be an array of non-empty strings");
  }
  const roleModels = input.roleModels === undefined ? {} : input.roleModels;
  if (!roleModels || typeof roleModels !== "object" || Array.isArray(roleModels)) throw new Error("model-policy: roleModels must be an object");
  for (const [role, model] of Object.entries(roleModels)) {
    if (!POLICY_ROLES.includes(role)) throw new Error(`model-policy: unknown role "${role}"`);
    if (typeof model !== "string" || !model.trim()) throw new Error(`model-policy: roleModels.${role} must be a non-empty string`);
  }
  const strictPin = input.strictPin === undefined ? false : input.strictPin;
  if (typeof strictPin !== "boolean") throw new Error("model-policy: strictPin must be a boolean");
  return { excludedModels: [...new Set(excluded.map((m) => m.trim()))], roleModels: { ...roleModels }, strictPin };
}

/** Read the policy file. Missing → permissive default; corrupt → fail-closed strict. */
export function readModelPolicy(opts = {}) {
  const file = opts.file || POLICY_FILE_DEFAULT;
  let raw = null;
  try { raw = readFileSync(file, "utf8"); } catch (err) { return PERMISSIVE(); }
  try { return validatePolicy(JSON.parse(raw)); } catch (err) { return { ...PERMISSIVE(), strictPin: true, corrupt: true }; }
}

/** Validate + atomically persist a policy (temp file + rename, mode 0600). Returns the stored policy. */
export function writeModelPolicy(input, opts = {}) {
  const policy = validatePolicy(input);
  const file = opts.file || POLICY_FILE_DEFAULT;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600); // rename is atomic; the mode lands before the swap so no window serves a loose file
  renameSync(tmp, file);
  return policy;
}
