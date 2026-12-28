/**
 * Truncador — v0.6.0-dev Pass 1 grouped routes (runner/v060-routes.mjs)
 * ONE handler mounts every Pass 1 surface so truncador-runner.mjs stays at
 * its LOC ceiling: POST /policy/evaluate, POST /handoff/stage,
 * GET /handoff/latest, POST /contracts/verify. Chained from inside
 * createV050Routes (mounted AFTER HMAC signature verification — inherited
 * auth). Free-form strings pass through redactor.redactString before they
 * leave the daemon. Zero runtime npm dependencies.
 */

import { createRequire } from "node:module";
import { intersectStepEnvelope, loadUserCeiling, checkBranchAndTreeGuard } from "./capability-envelope.mjs";
import { sharedHandoffVault } from "./handoff-vault.mjs";
import { loadContracts, collectSourceTexts, verifyContracts } from "./contract-guard.mjs";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

/** Free-form strings get redacted + flattened before they leave the daemon. */
const safeText = (s, max = 240) => redactor.redactString(String(s == null ? "" : s)).replace(/\s+/g, " ").trim().slice(0, max);

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

function parseBody(raw) {
  try { return JSON.parse(String(raw || "") || "{}"); } catch (err) { return null; }
}

/** Send a JSON reply and report "handled" in one step. */
const json = (res, status, obj) => { sendJson(res, status, obj); return true; };

/**
 * Factory. Deps: { vault, repoRoot, env }. Returns async
 * (req, res, pathname, rawBody) => true when a Pass 1 route handled the
 * request, false to fall through (→ the caller's 404).
 */
export function createV060Routes(deps = {}) {
  const vault = deps.vault || sharedHandoffVault;
  const repoRoot = String(deps.repoRoot || process.cwd());
  const env = deps.env || process.env;

  async function handle(req, res, pathname, rawBody) {
    const method = req.method;
    if (method === "POST" && pathname === "/policy/evaluate") { // ceiling ∩ step envelope, downward-only
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      let ceiling;
      try { ceiling = loadUserCeiling({ env }); } catch (err) {
        return json(res, 403, { error: safeText(String((err && err.message) || err), 200) });
      }
      const envelope = intersectStepEnvelope({
        userCeiling: ceiling, stepEnvelope: payload.stepEnvelope || {},
        sessionId: payload.sessionId, role: payload.role,
      });
      if (payload.branch !== undefined) { // optional branch/tree guard alongside the envelope
        const guard = checkBranchAndTreeGuard({
          repoRoot: String(payload.repoRoot || repoRoot), branch: payload.branch,
          dirty: Boolean(payload.dirty), allowProtected: Boolean(payload.allowProtected),
          protectedBranches: ceiling.protectedBranches,
        });
        return json(res, guard.ok ? 200 : 409, { ok: guard.ok, envelope, branchGuard: guard });
      }
      return json(res, 200, { ok: true, envelope });
    }
    if (method === "POST" && pathname === "/handoff/stage") { // fence-free raw handoff → RAM vault
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const staged = vault.stage({ label: payload.label, rawText: payload.rawText, redact: payload.redact !== false });
      return json(res, 200, { ok: true, ...staged });
    }
    if (method === "GET" && pathname === "/handoff/latest") { // sanitized latest projection only
      const handoff = vault.latest();
      if (!handoff) return json(res, 404, { error: "EMPTY_VAULT" });
      return json(res, 200, { handoff });
    }
    if (method === "POST" && pathname === "/contracts/verify") { // pre-dispatch breaking-rename check
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const root = String(payload.repoRoot || repoRoot);
      let contracts;
      try { contracts = loadContracts({ repoRoot: root }); } catch (err) {
        return json(res, 400, { error: safeText(String((err && err.message) || err), 200) });
      }
      const report = verifyContracts({ contracts, sourceTexts: collectSourceTexts({ repoRoot: root }) });
      return json(res, report.ok ? 200 : 422, report);
    }
    return false; // not a Pass 1 path — fall through to the caller's 404
  }

  Object.assign(handle, { vault }); // seam for tests + deck wiring
  return handle;
}
