/**
 * Truncador — signed local-runner HTTP client (extension/runner-client.js)
 * v0.2.3 Pass 1: HMAC-SHA256 over `${ts}.${method}.${path}.${body}` sent as
 * x-truncador-sig / x-truncador-timestamp — byte-identical to the runner's
 * signRequest (Node crypto). Zero deps: Web Crypto + fetch only. Every route,
 * including GET /health, is signature-gated by the runner.
 */

"use strict";

(() => {
  const DEFAULT_URL = "http://127.0.0.1:4815";

  /** hex HMAC-SHA256(secret, `${ts}.${method}.${path}.${body}`) — same bytes as Node. */
  async function signRequest(secret, ts, method, path, body = "") {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(String(secret)),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const buf = await crypto.subtle.sign("HMAC", key, enc.encode(`${ts}.${method}.${path}.${body}`));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** Create a signed runner client. Options: { url, secret, fetchImpl }. */
  function createClient(opts = {}) {
    const url = opts.url || DEFAULT_URL;
    const doFetch = opts.fetchImpl || ((u, init) => fetch(u, init));
    async function call(method, path, body) {
      const payload = body == null ? "" : JSON.stringify(body);
      const ts = String(Date.now());
      const sig = await signRequest(opts.secret || "", ts, method, path, payload);
      const res = await doFetch(`${url}${path}`, {
        method,
        headers: { "content-type": "application/json", "x-truncador-sig": sig, "x-truncador-timestamp": ts },
        body: payload || undefined,
      });
      const data = await res.json();
      // v0.6.2: non-enumerable status echo so callers can tell 401 (bad secret) from a network miss
      if (data && typeof data === "object") Object.defineProperty(data, "__status", { value: res.status, enumerable: false });
      return data;
    }
    return { call, health: () => call("GET", "/health", null) };
  }

  const api = { DEFAULT_URL, signRequest, createClient };
  globalThis.TruncadorRunnerClient = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
