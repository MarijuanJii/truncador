/**
 * Truncador — v0.7.0 operator-locked model policy route (runner/model-policy-routes.mjs)
 *
 * Mounted in truncador-runner between the body read and the global HMAC check,
 * so this module owns auth for /nodes/model-policy:
 *   GET  → current policy JSON (read-only; loopback bind + Host gate still apply)
 *   POST → operator mutation. Unsigned/AI callers get 403 POLICY_LOCKED right
 *          here — they never reach verifySignature's generic 401, and no
 *          prompt/fence directive can forge the X-Truncador-Sig header. Signed
 *          POSTs validate + write the 0600 policy file (model-policy.mjs),
 *          append to audit.jsonl and ring the Notification Bay.
 * Zero runtime npm dependencies.
 */

import { verifySignature } from "./http-auth.mjs";
import { readModelPolicy, writeModelPolicy } from "./model-policy.mjs";

export const POLICY_LOCKED_BODY = { error: "POLICY_LOCKED", hint: "operator-signed POST required; AI sessions cannot mutate the model policy" };

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

/** Async (req, res, url, rawBody, deps{secret,audit,bay,file}) → JSON reply. Never rejects. */
export async function handleModelPolicy(req, res, url, rawBody, deps = {}) {
  const fileOpts = deps.file ? { file: deps.file } : {};
  try {
    if (req.method === "GET") return sendJson(res, 200, readModelPolicy(fileOpts));
    if (req.method !== "POST") return sendJson(res, 405, { error: "METHOD_NOT_ALLOWED" });
    if (!verifySignature(String(deps.secret || ""), req.headers, "POST", url.pathname, rawBody)) {
      if (deps.audit) await deps.audit.append({ type: "model-policy-reject", method: req.method, path: url.pathname });
      return sendJson(res, 403, POLICY_LOCKED_BODY);
    }
    let payload = null;
    try { payload = JSON.parse(String(rawBody || "") || "{}"); } catch (err) { return sendJson(res, 400, { error: "BAD_JSON" }); }
    const policy = writeModelPolicy(payload, fileOpts);
    if (deps.audit) await deps.audit.append({ type: "model-policy", strictPin: policy.strictPin, excluded: policy.excludedModels.length, pins: Object.keys(policy.roleModels).length });
    if (deps.bay && typeof deps.bay.record === "function") {
      deps.bay.record("permission", "Model policy updated", policy.strictPin ? "strict pin armed — role routing now fails closed" : "exclusions/pins updated by the operator");
    }
    return sendJson(res, 200, { ok: true, policy });
  } catch (err) {
    if (!res.headersSent) sendJson(res, 500, { error: "POLICY_WRITE_FAILED" });
    return undefined;
  }
}
