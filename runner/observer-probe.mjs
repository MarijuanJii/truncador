/**
 * Truncador — Observer visual assertion probe (runner/observer-probe.mjs)
 * v0.3.0-dev Pass 2: turns a local screenshot (PNG/JPEG/WebP ≤ 4 MB) into a
 * compact OpenAI-compatible multimodal request and routes it to whichever node
 * advertises the "observer" role via selectNodeForRole() in node-registry.mjs
 * (locked specialists first, slotsIdle cap respected, slot acquired + released).
 * The prompt asks for a ≤180-token verdict: { pass, summary, issues[] }.
 * Requests carry the same HMAC-SHA256 X-Truncador-Sig scheme as the runner when
 * a shared secret is configured (signing duplicated here on purpose — importing
 * truncador-runner would be circular). Zero runtime npm dependencies.
 */

import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { createHmac } from "node:crypto";

export const IMAGE_TYPES = Object.freeze({
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
});
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB ceiling on the source image
export const OBSERVER_MAX_TOKENS = 180; // verdict stays surgical (token budget)
const DEFAULT_PROMPT = "Inspect this screenshot of the running app. Reply ONLY with compact JSON: "
  + '{"pass": true|false, "summary": "<=25 words", "issues": ["<short issue>", ...]}. '
  + "Flag layout breakage, unreadable text, missing UI or error overlays.";

/** Validate a local image path; returns { path, mime, bytes } or throws Error(.code). */
export function validateImageFile(imagePath) {
  const p = String(imagePath || "").trim();
  if (!p) throw Object.assign(new Error("imagePath is required"), { code: "IMAGE_REQUIRED" });
  let st;
  try { st = statSync(p); } catch (err) { throw Object.assign(new Error(`image not found: ${p}`), { code: "IMAGE_NOT_FOUND" }); }
  if (!st.isFile()) throw Object.assign(new Error("imagePath is not a file"), { code: "IMAGE_NOT_FOUND" });
  const mime = IMAGE_TYPES[extname(p).toLowerCase()];
  if (!mime) throw Object.assign(new Error(`unsupported image type "${extname(p)}" (png/jpg/jpeg/webp only)`), { code: "IMAGE_TYPE" });
  if (st.size > MAX_IMAGE_BYTES) throw Object.assign(new Error(`image ${st.size} bytes exceeds ${MAX_IMAGE_BYTES}`), { code: "IMAGE_TOO_LARGE" });
  if (!st.size) throw Object.assign(new Error("image is empty"), { code: "IMAGE_EMPTY" });
  return { path: p, mime, bytes: st.size };
}

/** Bytes → base64 data URI (browser Web API atob/btoa equivalents via Buffer). */
export function toDataUri(buf, mime) {
  return `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
}

/** Compact OpenAI-compatible multimodal /v1/chat/completions body (≤180 tokens out). */
export function buildChatPayload({ dataUri, prompt = DEFAULT_PROMPT }) {
  return {
    model: "truncador-observer",
    stream: false,
    max_tokens: OBSERVER_MAX_TOKENS,
    messages: [{
      role: "user",
      content: [
        { type: "text", text: String(prompt) },
        { type: "image_url", image_url: { url: String(dataUri) } },
      ],
    }],
  };
}

/** HMAC-SHA256 headers, same scheme as truncador-runner (ts.method.path.body). */
export function signHeaders(secret, method, path, body = "", ts = Date.now()) {
  const sig = createHmac("sha256", String(secret)).update(`${ts}.${method}.${path}.${body}`).digest("hex");
  return { "x-truncador-sig": sig, "x-truncador-timestamp": String(ts) };
}

/** Parse the model's ≤180-token verdict; tolerates code fences and prose padding. */
export function parseVerdict(text) {
  const raw = String(text || "").trim().replace(/^```[a-z]*\s*/i, "").replace(/```\s*$/, "");
  let obj = null;
  try { obj = JSON.parse(raw); } catch (err) {
    const a = raw.indexOf("{"); const b = raw.lastIndexOf("}");
    if (a >= 0 && b > a) { try { obj = JSON.parse(raw.slice(a, b + 1)); } catch (e2) { obj = null; } }
  }
  if (!obj || typeof obj !== "object") {
    return { pass: false, summary: raw.slice(0, 240) || "empty verdict", issues: ["unparseable observer verdict"] };
  }
  const issues = Array.isArray(obj.issues) ? obj.issues.map((s) => String(s).slice(0, 160)).slice(0, 8) : [];
  return { pass: obj.pass === true || obj.pass === "true", summary: String(obj.summary || "").slice(0, 240), issues };
}

/**
 * Create the probe. Options: { registry (node-registry instance), fetchImpl,
 * secret (optional shared HMAC key for peer nodes), llamaUrl }.
 * Returns { inspect({ imagePath, prompt }) } → verdict { pass, summary, issues[], nodeId }.
 */
export function createObserverProbe(opts = {}) {
  const registry = opts.registry;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  if (!registry || typeof registry.selectNodeForRole !== "function") {
    throw new Error("observer-probe: a node registry with selectNodeForRole is required");
  }

  async function inspect({ imagePath, prompt } = {}) {
    const img = validateImageFile(imagePath); // throws IMAGE_* on bad input
    const node = registry.selectNodeForRole("observer", { acquire: true });
    if (!node) return { error: "NO_OBSERVER_NODE", isolated: false };
    try {
      const body = JSON.stringify(buildChatPayload({ dataUri: toDataUri(readFileSync(img.path), img.mime), prompt }));
      const url = `${String(node.url || "").replace(/\/+$/, "")}/v1/chat/completions`;
      const headers = { "content-type": "application/json" };
      if (opts.secret) Object.assign(headers, signHeaders(opts.secret, "POST", "/v1/chat/completions", body));
      const res = await fetchImpl(url, { method: "POST", headers, body });
      if (!res || res.ok === false) throw new Error(`observer node ${node.id} responded ${res ? res.status : "?"}`);
      const json = await res.json();
      const text = json && json.choices && json.choices[0] && json.choices[0].message
        && json.choices[0].message.content || "";
      return { ...parseVerdict(text), nodeId: node.id };
    } finally {
      registry.release(node.id); // hand the slot back — single-slot boxes stay honest
    }
  }

  return { inspect };
}

/**
 * HTTP handler for POST /observer/inspect (HMAC auth happens in truncador-runner).
 * Payload: { imagePath, prompt? }. Maps outcomes to { status, body }:
 * 200 verdict | 400 bad image | 503 no observer node | 502 unreachable.
 */
export function createObserverHandler(opts = {}) {
  const audit = opts.audit || null;
  const probe = opts.probe || createObserverProbe(opts);
  return async function handleObserverInspect(payload = {}) {
    let out;
    try { out = await probe.inspect({ imagePath: payload.imagePath, prompt: payload.prompt }); } catch (err) {
      const code = String((err && err.code) || "");
      if (code.startsWith("IMAGE_")) {
        if (audit) await audit.append({ type: "observer-reject", error: code });
        return { status: 400, body: { error: code, message: String((err && err.message) || err) } };
      }
      if (audit) await audit.append({ type: "observer-error", error: String((err && err.message) || err) });
      return { status: 502, body: { error: "OBSERVER_UNREACHABLE", message: String((err && err.message) || err) } };
    }
    if (out.error === "NO_OBSERVER_NODE") {
      if (audit) await audit.append({ type: "observer-no-node" });
      return { status: 503, body: out };
    }
    if (audit) await audit.append({ type: "observer-inspect", nodeId: out.nodeId, pass: out.pass });
    return { status: 200, body: out };
  };
}
