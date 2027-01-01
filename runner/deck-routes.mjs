/**
 * Truncador — v0.5.0 local Web Cockpit PWA routes (runner/deck-routes.mjs)
 *
 * Serves the installable /deck cockpit: static assets, a read-only JSON
 * snapshot (/deck/state) and a sanitizing SSE stream (/deck/events). These
 * routes are deliberately NOT HMAC-signed — a browser EventSource cannot
 * carry signing headers — and rely on the loopback bind + Host-header gate
 * (http-gate.mjs) that already runs before dispatch. Everything exposed here
 * is a whitelisted projection: no runner secret, no audit key, no local
 * filesystem paths, no peer public keys or URLs.
 *
 * The StreamSync drawer iframe is hardcoded to the workers.dev origin and
 * locked down by CSP (frame-src). v0.6.4: the client-side URL switcher was
 * removed — the embedded app handles playback itself; isAllowedStreamUrl()
 * stays as server-side defense-in-depth for any stream URL it may receive.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TIMELAPSE_MAX_ENTRIES } from "./timelapse-ledger.mjs";
import { readBody } from "./http-gate.mjs"; // v0.6.2: bay POST endpoints parse bodies inline
import { verifySignature } from "./http-auth.mjs"; // v0.6.2 Vector A: HMAC-gate the bay mutation seam
import { topologyNodes, antibodyRules, latestSentinelPass } from "./v050-routes.mjs"; // shared sanitize
import { loadContracts, verifyContracts, collectSourceTexts } from "./contract-guard.mjs";
import { createArchitectMemory } from "./architect-memory.mjs";
import { criticOnlyDiff } from "./diff-critic.mjs"; // v0.7.0: skeptic diff critic (builder-excuse stripper)
import { checkDiffBudget } from "./sentinel-gate.mjs"; // v0.7.1: human-audit diff budget → DIFF_BUDGET_EXCEEDED
import { sharedHandoffVault } from "./handoff-vault.mjs"; // same RAM vault the signed /handoff routes use
import { SANDBOX_MODES, detectStack, buildAttackPlan } from "./breakit-planner.mjs"; // v0.7.2 🧨 sandboxed adversarial audit planner

const DECK_DIR = join(dirname(fileURLToPath(import.meta.url)), "deck");

/** v0.6.2 /deck i18n: extension locale bundles, gated by a strict 10-locale allowlist. */
const DECK_LOCALES_DIR = join(DECK_DIR, "..", "..", "extension", "locales");
const DECK_LOCALE_LANGS = new Set(["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"]);
const LOCALE_ROUTE_RE = /^\/deck\/locales\/([\w-]{2,10})\.json$/;

/** The one origin the sandboxed StreamSync drawer iframe may load. */
export const STREAMSYNC_URL = "https://streamsync-web.streamsync-app.workers.dev/";
const STREAMSYNC_ORIGIN = "https://streamsync-web.streamsync-app.workers.dev";

/** HTTPS-only multi-stream switcher allowlist (deck client mirrors this list). */
const STREAM_HOSTS = ["twitch.tv", "youtube.com", "youtu.be", "kick.com"];

/** True only for https:// URLs on an allowlisted streaming host (or subdomain). */
export function isAllowedStreamUrl(raw) {
  let u;
  try { u = new URL(String(raw || "")); } catch (err) { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return STREAM_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Static route table — user input never touches disk paths, only these keys. */
const ASSET_TABLE = [
  ["/deck", "index.html", "text/html; charset=utf-8"],
  ["/deck/app.js", "app.js", "text/javascript; charset=utf-8"],
  ["/deck/i18n.js", "i18n.js", "text/javascript; charset=utf-8"], // v0.6.2: deck cockpit i18n module
  ["/deck/style.css", "style.css", "text/css; charset=utf-8"],
  ["/deck/icon.svg", "icon.svg", "image/svg+xml"],
  ["/manifest.webmanifest", "manifest.webmanifest", "application/manifest+json"],
];

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  "connect-src 'self'", `frame-src ${STREAMSYNC_ORIGIN}`, "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

/** Whitelisted node projection — url/publicKey/shell/sandbox never leave. */
const NODE_FIELDS = ["id", "label", "os", "tier", "status", "roles", "roleMode", "slotsIdle", "slotsTotal", "gpuTempC"];
/** Whitelisted audit-feed projection — session/shelve events carry cwd and are dropped upstream. */
const FEED_FIELDS = ["at", "type", "stepId", "status", "nodeId", "leaseId", "scope", "released", "killed"];
const LEASE_FIELDS = ["leaseId", "nodeId", "scope", "acquiredAt", "ttlMs", "expiresAt"];
const FRAME_FIELDS = ["sha", "stepId", "summary", "say", "tokens", "at"]; // thumbnail stripped: may be a path

/** Unsigned JSON card endpoints the deck client hydrates via loadCard(). */
const DECK_JSON_ROUTES = new Set(["/deck/state", "/deck/topology", "/deck/briefing", "/deck/handoff",
  "/deck/policy", "/deck/archive", "/deck/bay"]); // v0.6.2: 🔔 Notification Bay ring (GET list)

const NODE_ACTIONS = new Set(["register", "heartbeat", "update"]);
const LEASE_EVENTS = new Set(["acquire", "renew", "release"]);

/** Shallow-copy only the named fields that are present. */
function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj && obj[f] !== undefined) out[f] = obj[f];
  return out;
}

/**
 * Fail-closed SSE sanitizer: only known events pass, each reduced to a
 * whitelisted projection. Unknown event names are dropped, never forwarded.
 */
export function sanitizeDeckEvent(event, data) {
  if (event === "run") return pick(data, ["status", "stepId"]);
  if (event === "audit") return pick(data, FEED_FIELDS);
  if (event === "nodes") {
    const action = String((data && data.event) || "");
    if (!NODE_ACTIONS.has(action)) return null;
    return { event: action, node: pick(data && data.node, NODE_FIELDS) };
  }
  if (event === "leases") {
    const ev = String((data && data.event) || "");
    if (!LEASE_EVENTS.has(ev)) return null;
    if (ev === "release") return { event: ev, released: Number(data.released) || 0 };
    return { event: ev, lease: pick(data.lease, LEASE_FIELDS) };
  }
  if (event === "timelapse") return pick(data, FRAME_FIELDS);
  if (event === "kill") return { killed: Array.isArray(data && data.killed) ? data.killed.map(String) : [] };
  if (event === "voice") return pick(data, ["id", "kind", "text", "lang", "rate", "source", "createdAt"]);
  return null;
}

const FRAME_RE = /^event: ([a-z]+)\ndata: ([\s\S]*)\n\n$/;

/** Re-encode one broadcast frame through sanitizeDeckEvent; null → drop. */
export function resanitizeFrame(frame) {
  const m = FRAME_RE.exec(String(frame));
  if (!m) return null;
  let data;
  try { data = JSON.parse(m[2]); } catch (err) { return null; }
  const safe = sanitizeDeckEvent(m[1], data);
  return safe == null ? null : `event: ${m[1]}\ndata: ${JSON.stringify(safe)}\n\n`;
}

/** v0.6.2 Vector A: unauthenticated projections never carry absolute paths,
 * secret-ish metadata or long prompt fragments — full detail needs a valid HMAC. */
const SECRET_KEY_RE = /(secret|token|apikey|api_key|password|passwd|credential|authorization|cookie)/i;
const ABS_PATH_RE = /\/(?:home|Users|root|tmp|var|etc|opt|srv|mnt)\b[^\s"'`,;:)\]}]*/g;
const WIN_PATH_RE = /\b[A-Za-z]:\\[^\s"'`,;:)\]}]*/g;
const SCRUB_TEXT_CAP = 240;

export function scrubText(text) {
  let s = String(text == null ? "" : text).replace(ABS_PATH_RE, "[path]").replace(WIN_PATH_RE, "[path]");
  if (s.length > SCRUB_TEXT_CAP) s = `${s.slice(0, 180)}…`;
  return s;
}

export function scrubSnapshot(value) {
  if (Array.isArray(value)) return value.map(scrubSnapshot);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEY_RE.test(k) ? "[redacted]" : scrubSnapshot(v);
    return out;
  }
  return typeof value === "string" ? scrubText(value) : value;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

/**
 * Build the deck route handler. Deps: { version, audit, antibodies, leases,
 * timelapse, nodes, banditRouter, sseClients, bay, secret } — read-only seams
 * from createRunner (secret unlocks full /deck/state detail + bay mutations).
 * Returns async (req, res, pathname) => true when the deck handled the request.
 */
export function createDeckRoutes(deps = {}) {
  const version = String(deps.version || "");
  const sseClients = deps.sseClients;
  const secret = String(deps.secret || ""); // v0.6.2 Vector A: HMAC key for gated deck detail
  const handoffVault = deps.vault || sharedHandoffVault; // tests inject an isolated vault

  /** v0.6.2 Vector A: true when the request carries a valid HMAC for this route. */
  function deckSigned(req, pathname, body = "") {
    return !!secret && verifySignature(secret, req.headers, String(req.method || "GET"), pathname, body);
  }

  function serveAsset(req, res, [routePath, fileName, type]) {
    let body;
    try { body = readFileSync(join(DECK_DIR, fileName)); } catch (err) { return sendJson(res, 500, { error: "ASSET_MISSING" }); }
    const headers = { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" };
    if (type.startsWith("text/html")) headers["content-security-policy"] = CSP;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  }

  /** v0.6.2 /deck i18n: serve one allowlisted extension locale bundle as JSON. */
  function serveLocale(req, res, lang) {
    let body;
    try { body = readFileSync(join(DECK_LOCALES_DIR, `${lang}.json`)); } catch (err) { return sendJson(res, 500, { error: "LOCALE_MISSING" }); }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  function openStream(req, res) {
    req.setTimeout(0); // long-lived stream exempt from the slowloris idle cap, like /events
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
    res.write(`event: hello\ndata: ${JSON.stringify({ version })}\n\n`);
    // Duck-typed client: the runner broadcasts frames into write(); we only
    // forward what sanitizeDeckEvent lets through, so unsafe events (session/
    // shelve/resume carry cwd) can never reach a deck browser.
    const client = {
      write(frame) { const out = resanitizeFrame(frame); if (out != null) res.write(out); },
      end() { try { res.end(); } catch (err) { /* already gone */ } },
    };
    sseClients.add(client);
    req.on("close", () => sseClients.delete(client));
  }

  function snapshot() {
    const frames = deps.timelapse.entries().map((e) => pick(e, FRAME_FIELDS));
    const leases = deps.leases.leases();
    return {
      version,
      nodes: deps.nodes.list().map((n) => pick(n, NODE_FIELDS)),
      antibodies: deps.antibodies.snapshot(),
      leases: { leases: leases.map((l) => pick(l, LEASE_FIELDS)), count: leases.length },
      timelapse: { entries: frames, count: frames.length, cap: TIMELAPSE_MAX_ENTRIES },
      feed: deps.audit.recent().map((e) => pick(e, FEED_FIELDS)).slice(-50),
    };
  }

  /** Pass 2 cards for the deck: same sanitized projections /topology and /briefing serve signed. */
  function topologySnapshot() {
    const arms = deps.banditRouter && typeof deps.banditRouter.stats === "function" ? deps.banditRouter.stats() : [];
    return {
      nodes: topologyNodes(deps.nodes),
      ucb1: arms.map((a) => ({ role: a.role, model: a.model, pulls: a.pulls | 0, passRate: a.passRate })),
      antibodies: antibodyRules(deps.antibodies, 8).map((r) => ({ stepId: r.stepId, fails: r.fails, quarantined: r.quarantined })),
    };
  }

  function briefingSnapshot() {
    const leases = deps.leases && typeof deps.leases.leases === "function" ? deps.leases.leases() : [];
    return { latestSentinelPass: latestSentinelPass(deps.audit), activeLeases: leases.length, antibodyRules: antibodyRules(deps.antibodies) };
  }

  /** v0.6.0-dev Pass 2 card: contract lock status (counts only, never source text). */
  function policySnapshot() {
    const root = deps.repoRoot || process.cwd();
    let contracts = null;
    try { contracts = loadContracts({ repoRoot: root }); } catch (err) { /* no lockfile in this checkout */ }
    let verify = { ok: true, checked: 0, violations: [] };
    if (contracts) {
      try { verify = verifyContracts({ contracts, sourceTexts: collectSourceTexts({ repoRoot: root }) }); } catch (err) { /* keep defaults */ }
    }
    return {
      contracts: contracts && { routes: contracts.routes.length, directives: contracts.directives.length, responseKeys: contracts.responseKeys.length },
      verify: { ok: !!verify.ok, checked: verify.checked | 0, violations: (verify.violations || []).slice(0, 12) },
    };
  }

  /** v0.6.0-dev Pass 2 card: architect archive — metadata only, never note bodies. */
  function archiveSnapshot() {
    let notes = [];
    try { notes = createArchitectMemory({ env: deps.env }).liveNotes(); } catch (err) { /* no archive yet */ }
    const rows = notes.slice().sort((a, b) => b.weight - a.weight).slice(0, 12)
      .map((n) => ({ id: String(n.id).slice(0, 32), tags: (n.tags || []).slice(0, 6).map(String), weight: Number(n.weight) || 0 }));
    return { notes: rows, count: notes.length };
  }

  return async function deckRoutes(req, res, pathname) {
    const asset = ASSET_TABLE.find(([p]) => p === pathname);
    const jsonRoute = DECK_JSON_ROUTES.has(pathname);
    const locale = LOCALE_ROUTE_RE.exec(pathname);
    const localeOk = !!(locale && DECK_LOCALE_LANGS.has(locale[1])); // allowlist hit → safe filename
    if (deps.bay && req.method === "POST" && (pathname === "/deck/bay" || pathname === "/deck/bay/done")) return bayRoute(req, res, pathname);
    if (req.method === "POST" && pathname === "/deck/antibody/clear") return antibodyClearRoute(req, res, pathname); // v0.7.0: Clear-Antibody — HMAC-gated immune-memory wipe
    if (req.method === "POST" && pathname === "/deck/diff/critique") return diffCritiqueRoute(req, res, pathname); // v0.7.0: skeptic verification of builder diffs
    if (req.method === "POST" && pathname === "/deck/breakit/plan") return breakitPlanRoute(req, res, pathname); // v0.7.2 🧨 sandboxed adversarial audit plan
    if (!asset && !jsonRoute && pathname !== "/deck/events" && !localeOk) return false;
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD", "content-type": "application/json" });
      res.end(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }));
      return true;
    }
    if (asset) { serveAsset(req, res, asset); return true; } // explicit true: the writers return undefined
    if (localeOk) { serveLocale(req, res, locale[1]); return true; }
    if (pathname === "/deck/state") { const full = snapshot(); sendJson(res, 200, deckSigned(req, pathname) ? full : scrubSnapshot(full)); return true; } // v0.6.2 Vector A: unsigned → scrubbed
    if (pathname === "/deck/topology") { sendJson(res, 200, topologySnapshot()); return true; }
    if (pathname === "/deck/briefing") { sendJson(res, 200, briefingSnapshot()); return true; }
    if (pathname === "/deck/handoff") { sendJson(res, 200, { handoff: handoffVault.latest() }); return true; }
    if (pathname === "/deck/policy") { sendJson(res, 200, policySnapshot()); return true; }
    if (pathname === "/deck/archive") { sendJson(res, 200, archiveSnapshot()); return true; }
    if (pathname === "/deck/bay") { sendJson(res, 200, { events: deps.bay.list(), unread: deps.bay.unreadCount() }); return true; } // v0.6.2 🔔
    openStream(req, res);
    return true;
  };

  /** v0.6.2 🔔 POST seam: cockpit/extension record + acknowledge bay events — HMAC-gated (Vector A). */
  async function bayRoute(req, res, pathname) {
    let raw = "";
    try { raw = await readBody(req); } catch (err) { return sendJson(res, 413, { error: "BODY_TOO_LARGE" }); }
    if (!deckSigned(req, pathname, raw)) return sendJson(res, 401, { error: "AUTH_REQUIRED" }); // Vector A: no unsigned bay mutations
    let payload = null;
    try { payload = JSON.parse(raw || "{}"); } catch (err) { return sendJson(res, 400, { error: "BAD_JSON" }); }
    if (pathname === "/deck/bay") {
      const ev = deps.bay.record(String(payload.kind || "milestone"), String(payload.title || ""), String(payload.detail || ""));
      return sendJson(res, 200, { ok: true, event: ev, unread: deps.bay.unreadCount() });
    }
    const ev = deps.bay.markDone(payload.id, Array.isArray(payload.actions) ? payload.actions : []);
    return ev ? sendJson(res, 200, { ok: true, event: ev, unread: deps.bay.unreadCount() }) : sendJson(res, 404, { error: "NO_SUCH_EVENT" });
  }

  /** v0.7.0 Clear-Antibody: wipe immune memory. HMAC-gated like bayRoute — the deck PWA has no secret, so only the operator's signed extension call lands. */
  async function antibodyClearRoute(req, res, pathname) {
    let raw = "";
    try { raw = await readBody(req); } catch (err) { return sendJson(res, 413, { error: "BODY_TOO_LARGE" }); }
    if (!deckSigned(req, pathname, raw)) return sendJson(res, 401, { error: "AUTH_REQUIRED" });
    const before = deps.antibodies.snapshot().length;
    deps.antibodies.reset();
    if (deps.audit) await deps.audit.append({ type: "antibody-clear", cleared: before });
    return sendJson(res, 200, { ok: true, cleared: before });
  }

  /** v0.7.0 skeptic diff critic: HMAC-gated; strips builder excuses from a raw unified diff and reports what actually changed (metadata only). */
  async function diffCritiqueRoute(req, res, pathname) {
    let raw = "";
    try { raw = await readBody(req); } catch (err) { return sendJson(res, 413, { error: "BODY_TOO_LARGE" }); }
    if (!deckSigned(req, pathname, raw)) return sendJson(res, 401, { error: "AUTH_REQUIRED" });
    let payload = null;
    try { payload = JSON.parse(raw || "{}"); } catch (err) { return sendJson(res, 400, { error: "BAD_JSON" }); }
    const critique = criticOnlyDiff(payload.diff);
    const budgetWarning = checkDiffBudget(critique); // v0.7.1: null when within the audit budget
    if (deps.audit) await deps.audit.append({ type: "diff-critique", verdict: critique.verdict, files: critique.fileCount, claims: critique.suspiciousClaims });
    return sendJson(res, 200, { ok: true, critique, ...(budgetWarning ? { warning: budgetWarning } : {}) });
  }

  /** v0.7.2 🧨 BREAKIT planner: HMAC-gated attack-surface plan for a repo — pure metadata + static scan, zero network, zero workspace writes. */
  async function breakitPlanRoute(req, res, pathname) {
    let raw = "";
    try { raw = await readBody(req); } catch (err) { return sendJson(res, 413, { error: "BODY_TOO_LARGE" }); }
    if (!deckSigned(req, pathname, raw)) return sendJson(res, 401, { error: "AUTH_REQUIRED" });
    let payload = null;
    try { payload = JSON.parse(raw || "{}"); } catch (err) { return sendJson(res, 400, { error: "BAD_JSON" }); }
    const dir = String((payload && payload.dir) || deps.repoRoot || process.cwd());
    const plan = buildAttackPlan(dir, detectStack(dir));
    if (deps.audit) await deps.audit.append({ type: "breakit-plan", dir, engine: plan.engine, surfaces: plan.surfaces.length, skipped: plan.skipped.length });
    return sendJson(res, 200, { ok: true, modes: SANDBOX_MODES, plan });
  }
}
