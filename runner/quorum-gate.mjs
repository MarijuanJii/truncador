/**
 * Truncador — shadow-architect quorum gate (runner/quorum-gate.mjs)
 * v0.5.0-dev Pass 2: destructive work needs 2-of-2 agreement between the
 * primary architect and its shadow before anything ships; ordinary steps run
 * solo on the primary verdict with the shadow as an advisory echo. When the
 * primary times out, authority fails over to the shadowArchitect instead of
 * stalling the queue. Escalation is graduated: local retries first, then one
 * redacted cloud rescue (with ≤2 post-rescue local verify turns), then a hard
 * stop for a human. Zero runtime npm dependencies; routes inherit HMAC auth.
 */

/** Path fragments that mark a step destructive even without an explicit flag. */
export const DESTRUCTIVE_PATH_PATTERNS = [".truncador/", "security", "auth", "secrets"];

/** Verdict statuses the gate understands; anything else normalizes to FAIL. */
export const VERDICT_STATUSES = ["PASS", "FAIL", "TIMEOUT"];

/** True when any step path touches a protected fragment (case-insensitive). */
export function isDestructivePaths(paths) {
  if (!Array.isArray(paths)) return false;
  return paths.some((p) => DESTRUCTIVE_PATH_PATTERNS.some((pat) => String(p || "").toLowerCase().includes(pat)));
}

/** Normalize a verdict ({status} or bare string) to { status } or null when absent. */
export function normalizeVerdict(verdict) {
  if (verdict == null) return null;
  const raw = String((verdict && verdict.status) || verdict).toUpperCase();
  return { status: VERDICT_STATUSES.includes(raw) ? raw : "FAIL" };
}

/**
 * Decide one step's outcome. Returns { ok, mode, dangerous, failover, ... }:
 *   - mode "solo":     non-destructive; the primary verdict alone governs.
 *   - mode "quorum":   destructive; 2-of-2 agreement required (both PASS).
 *   - mode "failover": primary timed out/absent; shadowArchitect decides.
 */
export function evaluateQuorum({ step, primaryVerdict, shadowVerdict, destructive } = {}) {
  const paths = Array.isArray(step && step.paths) ? step.paths : [];
  const dangerous = Boolean(destructive) || isDestructivePaths(paths);
  const primary = normalizeVerdict(primaryVerdict);
  const shadow = normalizeVerdict(shadowVerdict);
  if (!dangerous) {
    return { ok: Boolean(primary && primary.status === "PASS"), mode: "solo", dangerous: false, failover: false };
  }
  const primaryDown = !primary || primary.status === "TIMEOUT";
  if (primaryDown) { // failover: the shadow is the sole authority for this step
    if (!shadow || shadow.status === "TIMEOUT") {
      return { ok: false, mode: "failover", dangerous: true, failover: true, reason: "NO_SHADOW_VERDICT" };
    }
    return { ok: shadow.status === "PASS", mode: "failover", dangerous: true, failover: true, authority: "shadowArchitect" };
  }
  if (!shadow || shadow.status === "TIMEOUT") {
    return { ok: false, mode: "quorum", dangerous: true, failover: false, reason: "SHADOW_MISSING" };
  }
  const agreed = primary.status === shadow.status;
  return { ok: agreed && primary.status === "PASS", mode: "quorum", dangerous: true, failover: false, agreed };
}

/** Post-rescue local verify turns are capped so a rescue can never run away. */
export const CLOUD_RESCUE_VERIFY_TURNS = 2;

/**
 * Graduated escalation ladder. Returns { tier, ... } where tier is one of:
 *   "local-solo"   — attempts < 2: keep trying locally, no cloud involved.
 *   "cloud-rescue" — attempts >= 2 and a rescue budget remains: send ONE
 *                    redacted packet out, then ≤2 local verify turns.
 *   "human-halt"   — attempts >= 4 or the rescue budget is spent: stop and
 *                    page a human; no further automatic retries.
 */
export function resolveEscalationTier({ attempts, cloudRescuesUsed, maxCloudRescues = 1 } = {}) {
  const tries = Math.max(0, Math.floor(Number(attempts) || 0));
  const used = Math.max(0, Math.floor(Number(cloudRescuesUsed) || 0));
  const max = Math.max(0, Math.floor(Number(maxCloudRescues) || 0));
  if (tries < 2) return { tier: "local-solo", attempts: tries, cloudRescuesUsed: used, maxCloudRescues: max };
  if (tries >= 4 || used >= max) return { tier: "human-halt", attempts: tries, cloudRescuesUsed: used, maxCloudRescues: max };
  return {
    tier: "cloud-rescue", attempts: tries, cloudRescuesUsed: used, maxCloudRescues: max,
    redactedPacket: true, postRescueVerifyTurns: CLOUD_RESCUE_VERIFY_TURNS,
  };
}
