/**
 * Truncador — scoped directory leases (runner/lease-manager.mjs)
 * v0.4.5-dev Pass 2: 5–10 teammates share one workspace without stepping on
 * each other. Each peer acquires a scoped lease (`[!LEASE: files="src/combat/*"]`
 * glob or an exact file path), default 15m TTL, auto-expiring on disconnect or
 * drain; overlapping claims from another peer are rejected with 409
 * LEASE_CONFLICT plus the active owner's metadata. Expiry is lazy (swept on
 * every operation) and `now` is an injectable seam so tests can age leases.
 * Zero runtime npm dependencies; routes inherit the runner's HMAC auth.
 */

export const LEASE_DEFAULT_TTL_MS = 15 * 60_000; // 15 minutes — the teammate default
export const LEASE_MIN_TTL_MS = 1_000; // never hand out a lease that expires instantly
export const LEASE_MAX_TTL_MS = 60 * 60_000; // hard cap even when a peer asks for more

/** Fixed prefix of a scope: everything before the first wildcard (whole scope when literal). */
function scopeCore(scope) {
  const i = scope.search(/[*?]/);
  return i === -1 ? scope : scope.slice(0, i);
}

/**
 * True when two scopes can cover the same path: exact match, or one scope's
 * full text starts with the other's wildcard-free core (glob prefix overlap).
 * "src/combat/*" overlaps "src/combat/player.js"; "docs/*" does not.
 */
export function scopesOverlap(a, b) {
  const x = String(a || "").replace(/\/+$/, "");
  const y = String(b || "").replace(/\/+$/, "");
  if (!x || !y) return false;
  if (x === y) return true;
  return y.startsWith(scopeCore(x)) || x.startsWith(scopeCore(y));
}

/** Clamp a requested TTL into [LEASE_MIN_TTL_MS, LEASE_MAX_TTL_MS], defaulting when absent. */
export function clampTtl(ttlMs) {
  const n = Number(ttlMs);
  if (!Number.isFinite(n) || n <= 0) return LEASE_DEFAULT_TTL_MS;
  return Math.min(LEASE_MAX_TTL_MS, Math.max(LEASE_MIN_TTL_MS, Math.round(n)));
}

/**
 * Lease manager factory for truncador-runner.mjs: handle(pathname, rawBody,
 * method) → { status, body }. Returns the handler with .leases/.acquire/
 * .renew/.release/.releaseNode seams attached (drain + disconnect paths call
 * releaseNode directly; everything else goes through POST /leases).
 */
export function createLeaseManager({ audit = null, onEvent = null, now = () => Date.now() } = {}) {
  /** @type {Map<string, {leaseId: string, nodeId: string, scope: string, acquiredAt: number, expiresAt: number}>} */
  const leases = new Map();

  function sweep() { // lazy auto-expiry: disconnects and drains need no bookkeeping
    for (const [id, lease] of leases) if (lease.expiresAt <= now()) leases.delete(id);
  }

  function nextId() { return `lse-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }

  function findConflict(nodeId, scope) { // first active lease from ANOTHER peer that overlaps
    for (const lease of leases.values()) {
      if (lease.nodeId !== nodeId && scopesOverlap(lease.scope, scope)) return lease;
    }
    return null;
  }

  async function acquire(payload) {
    const nodeId = String((payload && payload.nodeId) || "").trim();
    const scope = String((payload && payload.scope) || "").trim();
    if (!nodeId || !scope) return { status: 400, body: { error: "MISSING_FIELDS", need: ["nodeId", "scope"] } };
    sweep();
    const conflict = findConflict(nodeId, scope);
    if (conflict) { // another peer owns overlapping ground → hand back the owner metadata
      return { status: 409, body: { error: "LEASE_CONFLICT", owner: { leaseId: conflict.leaseId, nodeId: conflict.nodeId, scope: conflict.scope, expiresAt: conflict.expiresAt } } };
    }
    const ttlMs = clampTtl(payload && payload.ttlMs);
    const lease = { leaseId: nextId(), nodeId, scope, acquiredAt: now(), ttlMs, expiresAt: now() + ttlMs };
    leases.set(lease.leaseId, lease);
    if (audit) await audit.append({ type: "lease-acquire", leaseId: lease.leaseId, nodeId, scope, ttlMs });
    if (onEvent) onEvent({ event: "acquire", lease });
    return { status: 200, body: { ok: true, lease } };
  }

  async function renew(payload) {
    const leaseId = String((payload && payload.leaseId) || "");
    sweep(); // an expired lease is gone — it can no longer be renewed
    const lease = leases.get(leaseId);
    if (!lease) return { status: 404, body: { error: "LEASE_NOT_FOUND", leaseId } };
    const nodeId = String((payload && payload.nodeId) || "").trim();
    if (nodeId && nodeId !== lease.nodeId) { // only the owner may extend someone else's lease
      return { status: 403, body: { error: "LEASE_FORBIDDEN", owner: lease.nodeId } };
    }
    const ttlMs = payload && payload.ttlMs !== undefined ? clampTtl(payload.ttlMs) : lease.ttlMs; // renew reuses the original duration unless told otherwise
    lease.expiresAt = now() + ttlMs; // same-owner renewal restarts the clock
    if (audit) await audit.append({ type: "lease-renew", leaseId, nodeId: lease.nodeId, expiresAt: lease.expiresAt });
    if (onEvent) onEvent({ event: "renew", lease: { ...lease } });
    return { status: 200, body: { ok: true, lease: { ...lease } } };
  }

  async function release(payload) {
    const leaseId = String((payload && payload.leaseId) || "");
    const nodeId = String((payload && payload.nodeId) || "").trim();
    let released = 0;
    if (leaseId && leases.has(leaseId)) { leases.delete(leaseId); released = 1; }
    else if (nodeId) { // drain path: drop every lease this peer still holds
      for (const [id, lease] of [...leases]) if (lease.nodeId === nodeId) { leases.delete(id); released += 1; }
    }
    if (!released) return { status: 404, body: { error: "LEASE_NOT_FOUND", leaseId: leaseId || undefined, nodeId: nodeId || undefined } };
    if (audit) await audit.append({ type: "lease-release", leaseId: leaseId || undefined, nodeId: nodeId || undefined, released });
    if (onEvent) onEvent({ event: "release", released });
    return { status: 200, body: { ok: true, released } };
  }

  const handle = async (pathname, rawBody, method = "POST") => {
    if (method === "GET" && pathname === "/leases") {
      sweep();
      const active = Array.from(leases.values()).sort((a, b) => a.acquiredAt - b.acquiredAt);
      return { status: 200, body: { leases: active, count: active.length } };
    }
    if (method === "POST" && pathname === "/leases") {
      let payload = {};
      try { payload = JSON.parse(rawBody || "{}"); } catch (err) { return { status: 400, body: { error: "BAD_JSON" } }; }
      const action = String((payload && payload.action) || "acquire");
      if (action === "acquire") return acquire(payload);
      if (action === "renew") return renew(payload);
      if (action === "release") return release(payload);
      return { status: 400, body: { error: "BAD_ACTION", actions: ["acquire", "renew", "release"] } };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  };

  handle.leases = () => { sweep(); return Array.from(leases.values()); };
  handle.acquire = acquire;
  handle.renew = renew;
  handle.release = release;
  handle.releaseNode = (nodeId) => { // disconnect/drain hook: drop everything this peer holds
    let released = 0;
    for (const [id, lease] of [...leases]) if (lease.nodeId === nodeId) { leases.delete(id); released += 1; }
    return released;
  };
  return handle;
}
