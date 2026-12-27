/**
 * Truncador — HTTP gate + body cap (runner/http-gate.mjs)
 * v0.4.0-dev Pass 2A: anti-DNS-rebinding defense for the loopback daemon plus
 * slowloris/overflow caps, extracted from truncador-runner.mjs so both the
 * server and the tests can exercise them directly. Zero runtime npm deps.
 *   - Host must be strictly in the allowlist (bound host:port + canonical
 *     127.0.0.1:4815 / localhost:4815) — a rebinding domain never matches.
 *   - An Origin header, when present, must be a chrome-/moz-extension:// URL;
 *     Sec-Fetch-Site: cross-site is always rejected (browser CSRF signal).
 *   - Request bodies are capped at MAX_BODY_BYTES (hard byte count, decoded
 *     as UTF-8 only after the cap passes); idle requests get SLOWLORIS_TIMEOUT_MS.
 */

export const MAX_BODY_BYTES = 1_000_000; // ~1 MB — generous for JSON control payloads
export const SLOWLORIS_TIMEOUT_MS = 5_000; // idle cap applied per request by the runner

const EXTENSION_ORIGIN_RE = /^(chrome|moz)-extension:\/\//;

/** Strict Host allowlist: the actual bound host:port plus the canonical loopback pair. */
export function allowedHosts(host, port) {
  return new Set([`${host}:${port}`, "127.0.0.1:4815", "localhost:4815"]);
}

/** True only for allowlisted Host, extension-only Origin (when present), same-site fetches. */
export function hostGateOk(req, host, port) {
  if (!allowedHosts(host, port).has(String(req.headers.host || ""))) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !EXTENSION_ORIGIN_RE.test(String(origin))) return false;
  if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") return false;
  return true;
}

/**
 * Read a request body with a hard byte cap. On overflow rejects with an Error
 * carrying `status: 413` — the socket is NOT destroyed here so the runner can
 * still deliver the 413 response, then drops the connection on res "finish".
 */
export function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on("data", (c) => {
      if (over) return;
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        over = true;
        const err = new Error("body too large");
        err.status = 413;
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
