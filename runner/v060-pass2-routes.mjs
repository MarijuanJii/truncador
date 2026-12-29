/**
 * Truncador — v0.6.0-dev Pass 2 grouped routes (runner/v060-pass2-routes.mjs)
 * ONE handler mounts every Pass 2 surface so truncador-runner.mjs stays at its
 * LOC ceiling: POST /session/preflight (git branch + dirty-tree sentinel via
 * checkBranchAndTreeGuard), GET /architect/archive/export, POST
 * /architect/recall, POST /architect/cartridge/export (Ed25519-signed
 * truncador-pack.json of verified contrastive lessons), POST /arena/run +
 * GET /arena/leaderboard (UCB1 feed), POST /project/scan, POST /doctor/repair. Chained from inside
 * createV050Routes BEFORE the Pass 1 fall-through (inherited HMAC auth).
 * Free-form strings pass through redactor.redactString before they leave the
 * daemon; git probes use execFile arg arrays — never a shell. Zero runtime npm
 * dependencies.
 */

import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { checkBranchAndTreeGuard, loadUserCeiling } from "./capability-envelope.mjs";
import { BANDIT_ROLES } from "./bandit-router.mjs";
import { CARTRIDGE_EXPORT_MIN_WEIGHT, createArchitectMemory, resolveArchivePath } from "./architect-memory.mjs";
import { CARTRIDGE_FILE, MAX_STEPS, validateCartridge } from "./cartridge-loader.mjs";
import { probeRunnerPort, resolveConfigDir, runSafeRepairs, scanProject, writeRepairReport } from "./arena-scanner.mjs";

const require = createRequire(import.meta.url);
const redactor = require("../extension/redactor.js"); // global + module.exports seam

/** Free-form strings get redacted + flattened before they leave the daemon. */
const safeText = (s, max = 240) => redactor.redactString(String(s == null ? "" : s)).replace(/\s+/g, " ").trim().slice(0, max);

/** Env private key → PEM: accepts a PEM string or base64 of a raw 32-byte ed25519 seed. */
function cartridgePrivateKey(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (s.includes("-----BEGIN")) return s;
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(s, "base64")]);
  return `-----BEGIN PRIVATE KEY-----\n${der.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----`;
}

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

/** Git branch + dirty-tree probe: arg arrays only, never a shell. Null off-repo. */
function gitProbe(repoRoot) {
  const opts = { cwd: String(repoRoot || process.cwd()), timeout: 2_000, windowsHide: true };
  let branch = "";
  try { branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], opts).toString().trim(); } catch (err) { return null; }
  let porcelain = "";
  try { porcelain = execFileSync("git", ["status", "--porcelain"], opts).toString(); } catch (err) { /* detached probe */ }
  const files = porcelain.split("\n").filter(Boolean).map((line) => line.slice(3).trim());
  return { branch, dirty: files.length > 0, files };
}

/**
 * Factory. Deps: { memory, banditRouter, audit, env, repoRoot, configDir,
 * fallback }. Returns async (req, res, pathname, rawBody) => true when a Pass
 * 2 route handled the request, false to fall through (→ the caller's 404).
 */
export function createV060Pass2Routes(deps = {}) {
  const env = deps.env || process.env;
  const repoRoot = String(deps.repoRoot || process.cwd());
  const configDir = String(deps.configDir || resolveConfigDir(env));
  const memory = deps.memory || createArchitectMemory({ env, archivePath: deps.archivePath });
  const banditRouter = deps.banditRouter || null;
  const audit = deps.audit || null;
  const fallback = deps.fallback || (() => false);

  async function handle(req, res, pathname, rawBody) {
    const method = req.method;
    if (method === "POST" && pathname === "/session/preflight") { // branch + dirty-tree sentinel blocks writes on main/master
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const root = String(payload.repoRoot || repoRoot);
      const probe = gitProbe(root);
      if (!probe) return json(res, 424, { ok: false, error: "GIT_UNAVAILABLE", repoRoot: safeText(root, 200) });
      let protectedBranches;
      try { protectedBranches = loadUserCeiling({ env }).protectedBranches; } catch (err) { protectedBranches = undefined; }
      const guard = checkBranchAndTreeGuard({ repoRoot: root, branch: probe.branch, dirty: probe.dirty,
        allowProtected: Boolean(payload.allowProtected), protectedBranches });
      const tree = { dirty: probe.dirty, files: probe.files.slice(0, 50).map((f) => safeText(f, 200)) };
      return json(res, guard.ok ? 200 : 409, { ok: guard.ok, guard, tree });
    }
    if (method === "GET" && pathname === "/architect/archive/export") { // redacted projection of the lesson archive
      const notes = memory.liveNotes().map((n) => ({ id: safeText(n.id, 64), at: n.at || null,
        tags: n.tags.map((t) => safeText(t, 32)), text: safeText(n.text, 500), weight: n.weight }));
      return json(res, 200, { ok: true, archivePath: safeText(memory.archivePath, 200), count: notes.length, notes });
    }
    if (method === "POST" && pathname === "/architect/recall") { // budgeted BM25 recall + [!RECALL_LOG]
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const out = memory.recall(safeText(payload.query || "", 400), { budgetTokens: payload.budgetTokens });
      return json(res, 200, out);
    }
    if (method === "POST" && pathname === "/architect/cartridge/export") { // Ed25519-signed truncador-pack.json of verified lessons
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const verified = memory.verifiedPotentials(); // only weight >= CARTRIDGE_EXPORT_MIN_WEIGHT ships
      if (!verified.length) return json(res, 424, { ok: false, error: "NO_VERIFIED_LESSONS", minWeight: CARTRIDGE_EXPORT_MIN_WEIGHT });
      const steps = verified.slice(0, MAX_STEPS).map((p, i) => ({ id: `lesson-${i + 1}`, antiPattern: safeText(p.antiPattern),
        fixPattern: safeText(p.fixPattern), tags: p.tags.map((t) => safeText(t, 32)),
        weight: p.weight, solvedBy: safeText(p.solvedBy, 24) }));
      const name = String(payload.name || "truncador-contrastive").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 63);
      const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(payload.version || "")) ? String(payload.version) : "0.6.0";
      const pack = { name, version, stack: safeText(payload.stack || "generic", 80), steps,
        gates: (Array.isArray(payload.gates) ? payload.gates : []).slice(0, 12).map((g) => safeText(g, 240)) };
      const check = validateCartridge(pack); // defense in depth: the loader will re-validate on import
      if (!check.ok) return json(res, 400, { error: "BAD_PACK", errors: check.errors });
      let privateKey = cartridgePrivateKey(env.TRUNCADOR_CARTRIDGE_PRIVKEY);
      let publicKeyPem = env.TRUNCADOR_CARTRIDGE_PUBKEY || null;
      if (!privateKey) { // no operator key → mint one and hand back the public half for TRUNCADOR_CARTRIDGE_PUBKEY
        const kp = generateKeyPairSync("ed25519");
        privateKey = kp.privateKey;
        publicKeyPem = kp.publicKey.export({ type: "spki", format: "pem" }).toString();
      }
      const body = JSON.stringify(pack);
      const signature = sign(null, Buffer.from(body, "utf8"), privateKey).toString("base64");
      return json(res, 200, { ok: true, file: CARTRIDGE_FILE, signature, publicKeyPem, steps: steps.length, pack });
    }
    if (method === "POST" && pathname === "/arena/run") { // record an outcome, or ask UCB1 for the best arm
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      if (!banditRouter) return json(res, 503, { error: "NO_ROUTER" });
      const role = String(payload.role || "");
      if (!BANDIT_ROLES.includes(role)) return json(res, 400, { error: "BAD_ROLE", roles: BANDIT_ROLES });
      const model = String(payload.model || "").trim();
      if (model) { // outcome feed → UCB1 stats + audit trail
        const rec = banditRouter.record(role, model.slice(0, 80), Boolean(payload.outcomePass), Number(payload.latencyMs) || 0);
        if (audit && typeof audit.append === "function") await audit.append({ type: "arena-run", role, model: rec.model, pass: rec.pass });
        return json(res, 200, { ok: true, record: rec });
      }
      const candidates = Array.isArray(payload.candidates) ? payload.candidates : [];
      const selected = typeof banditRouter.select === "function" ? banditRouter.select(role, candidates) : null;
      return json(res, 200, { ok: true, role, selected: selected ? safeText(selected, 80) : null });
    }
    if (method === "GET" && pathname === "/arena/leaderboard") { // UCB1 arm table, sanitized
      if (!banditRouter) return json(res, 503, { error: "NO_ROUTER" });
      const arms = banditRouter.stats().map((a) => ({ role: safeText(a.role, 24), model: safeText(a.model, 64),
        pulls: a.pulls | 0, passRate: a.passRate, avgLatencyMs: a.avgLatencyMs | 0 }));
      return json(res, 200, { ok: true, roles: BANDIT_ROLES, arms });
    }
    if (method === "POST" && pathname === "/project/scan") { // stack detect + matching Skill Cartridges
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const root = String(payload.repoRoot || repoRoot);
      const cartridges = Array.isArray(payload.cartridges) ? payload.cartridges : [];
      try { return json(res, 200, scanProject({ repoRoot: root, cartridges })); } catch (err) {
        return json(res, 400, { error: safeText(String((err && err.message) || err), 200) });
      }
    }
    if (method === "POST" && pathname === "/doctor/repair") { // safe fixes only: dirs, modes, tmp debris, port probe
      const payload = parseBody(rawBody);
      if (!payload) return json(res, 400, { error: "BAD_JSON" });
      const repairs = runSafeRepairs({ configDir, env });
      const runnerPort = await probeRunnerPort({ env });
      const report = { ok: true, at: new Date().toISOString(), configDir: safeText(configDir, 200), repairs, runnerPort };
      try { writeRepairReport({ configDir, report }); } catch (err) { /* report file is best effort */ }
      return json(res, 200, report);
    }
    return fallback(req, res, pathname, rawBody); // not a Pass 2 path — chain Pass 1, then the runner's 404
  }

  Object.assign(handle, { memory, configDir, archivePath: resolveArchivePath(env) }); // seams for tests + deck wiring
  return handle;
}
