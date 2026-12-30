/**
 * Truncador — Node Cluster popup panel tests (tests/popup-nodes.test.js)
 *
 * Run with: node --test tests/popup-nodes.test.js
 * Covers v0.3.0 Pass 3: createElement-only rendering of the GET /nodes panel
 * (health pills, GPU·VRAM·slots meta, sandbox badges), the 🔒↔🔄 roleMode toggle
 * POSTed as a minimal register patch, graceful degradation when the runner is
 * unreachable (plus clean recovery), autoAi settings→client wiring, and i18n
 * resolution of every nodes.* / hint.nodes* key across all ten locale bundles.
 * The stub runner client captures calls; the fake DOM throws on any HTML sink.
 */

"use strict";

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const req = createRequire(__filename);
req("../extension/i18n.js"); // registers globalThis.TruncadorI18n (popup-nodes uses it via boot)

// --- Stub runner client — must exist before popup-nodes.js captures the global. ------------

const calls = [];      // every client().call() invocation: {method, path, body}
let clientOpts = null; // opts passed to the latest createClient()
let responder = null;  // (method, path, body) => result, or throws

globalThis.TruncadorRunnerClient = {
  DEFAULT_URL: "http://127.0.0.1:4815",
  createClient(opts) {
    clientOpts = opts;
    return {
      call: async (method, path, body) => {
        calls.push({ method, path, body });
        return responder(method, path, body);
      },
    };
  },
};

const Nodes = req("../extension/popup-nodes.js"); // also registers globalThis.TruncadorNodes

/** Minimal element stub. HTML sinks throw, so a regression to innerHTML fails loudly. */
class El {
  constructor(tag) {
    this.tag = tag; this.children = []; this.dataset = {}; this.attrs = {};
    this.handlers = {}; this.classes = new Set(); this._text = "";
    const self = this;
    this.classList = {
      toggle(name, force) {
        if (force === undefined) force = !self.classes.has(name);
        if (force) self.classes.add(name); else self.classes.delete(name);
        return force;
      },
    };
  }
  get className() { return [...this.classes].join(" "); }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v == null ? "" : v); this.children = []; } // real DOM: clears children
  append(...nodes) { for (const n of nodes) this.appendChild(n); }
  appendChild(node) { this.children.push(node); return node; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  async click() {
    const out = [];
    for (const fn of this.handlers.click || []) out.push(fn({ target: this }));
    await Promise.all(out); // handlers may be async (toggleRole/load) — let them settle
  }
  set innerHTML(_) { throw new Error("innerHTML sink used"); }
  set outerHTML(_) { throw new Error("outerHTML sink used"); }
  insertAdjacentHTML() { throw new Error("insertAdjacentHTML sink used"); }
}

function findAll(root, pred, out = []) {
  if (pred(root)) out.push(root);
  for (const c of root.children) findAll(c, pred, out);
  return out;
}
const byClass = (root, cls) => findAll(root, (n) => n.classes.has(cls));
const buttons = (root) => findAll(root, (n) => n.tag === "button");

/** chrome.storage.local-shaped stub over a plain object (same shape as the bridge tests). */
function makeStore(seed = {}) {
  const data = JSON.parse(JSON.stringify(seed));
  return {
    data,
    async get(key) { return Object.hasOwn(data, key) ? { [key]: data[key] } : {}; },
    async set(obj) { Object.assign(data, obj); },
  };
}

const i18nLoad = async (lang) => req(`../extension/locales/${lang}.json`);
const SEED = { "truncador.settings": { autoAi: { url: "http://runner.test:4815", secret: "s3cret" } } };
const NODE_A = {
  id: "alpha", label: "Studio Box", status: "online", gpu: "RTX 4090", vramMiB: 24564,
  slotsTotal: 1, slotsIdle: 1, roleMode: "dynamic", sandbox: "podman",
};
const NODE_B = {
  id: "beta", label: "Laptop", status: "offline", gpu: null, vramMiB: 0,
  slotsTotal: 1, slotsIdle: 0, roleMode: "locked", sandbox: "none",
};

/** Fresh fake DOM + boot; returns the #ptab-bridge host the panel mounted into. */
async function bootPanel(store = makeStore(SEED), resp = null) {
  const host = new El("div");
  global.document = {
    createElement: (tag) => new El(tag),
    getElementById: (id) => (id === "deck-controls" ? host : null),
  };
  calls.length = 0; clientOpts = null;
  responder = resp || (async () => ({ nodes: structuredClone([NODE_A, NODE_B]) }));
  await Nodes.boot({ store, i18nLoad });
  return host;
}

after(() => { delete global.document; delete globalThis.TruncadorRunnerClient; });

// --- Rendering ------------------------------------------------------------------------------

test("renders a row per node: health pill, GPU·VRAM·slots meta, sandbox badge, hint keys", async () => {
  const host = await bootPanel();
  assert.equal(clientOpts.url, "http://runner.test:4815"); // autoAi settings → client wiring
  assert.equal(clientOpts.secret, "s3cret");
  const rows = byClass(host, "nodes-row");
  assert.equal(rows.length, 2);
  assert.equal(byClass(rows[0], "autoai-on")[0].textContent, "🟢 Online");
  assert.equal(byClass(rows[1], "autoai-off")[0].textContent, "🔴 Offline");
  assert.equal(byClass(rows[0], "nodes-meta")[0].textContent, "RTX 4090 · 24564 MiB · 1/1");
  assert.equal(byClass(rows[1], "nodes-meta")[0].textContent, "— · 0 MiB · 0/1"); // null gpu → em dash
  assert.equal(findAll(host, (n) => n._text === "🧪 Sandbox ready").length, 1); // podman node only
  assert.equal(byClass(host, "nodes-title")[0].textContent, "Node Cluster"); // resolved via en.json
  assert.equal(byClass(host, "autoai-pill")[0].dataset.hintKey, "hint.nodesHealth");
  const roleBtns = buttons(host).filter((b) => b.classes.has("nodes-role"));
  assert.deepEqual(roleBtns.map((b) => b.textContent), ["🔄 Dynamic", "🔒 Locked"]); // mirrors roleMode
  assert.ok(roleBtns.every((b) => b.dataset.hintKey === "hint.nodesToggle"));
  const refresh = buttons(host).find((b) => b.dataset.hintKey === "hint.nodesRefresh");
  assert.ok(refresh, "refresh button carries hint.nodesRefresh");
  const gets = () => calls.filter((c) => c.method === "GET" && c.path === "/nodes").length;
  const before = gets();
  await refresh.click(); // manual re-probe forces another GET /nodes
  assert.equal(gets(), before + 1);
});

test("panel source contains zero HTML sinks, eval, or Function constructor", () => {
  const src = readFileSync(join(__dirname, "..", "extension", "popup-nodes.js"), "utf8");
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|\beval\b|new Function/);
});

// --- Role-mode toggle ------------------------------------------------------------------------

test("toggle POSTs a minimal register patch, repaints, and keeps feedback after re-render", async () => {
  const live = structuredClone([NODE_A, NODE_B]); // runner-side truth; POST merges like node-registry upsert
  const host = await bootPanel(makeStore(SEED), async (method, path, body) => {
    if (method === "GET") return { nodes: structuredClone(live) };
    const rec = live.find((n) => n.id === body.id);
    Object.assign(rec, body); // registry upsert merge semantics
    return structuredClone(rec);
  });
  await buttons(host).find((b) => b.classes.has("nodes-role")).click(); // alpha: dynamic → locked
  const post = calls.find((c) => c.method === "POST");
  assert.deepEqual(post.body, { action: "register", id: "alpha", roleMode: "locked" });
  assert.equal(live[0].roleMode, "locked");
  const [toggle] = buttons(host).filter((b) => b.classes.has("nodes-role")); // fresh tree after repaint
  assert.equal(toggle.textContent, "🔒 Locked");
  const status = byClass(host, "nodes-status")[0];
  assert.equal(status.textContent, "Studio Box: 🔒 Locked"); // feedback survives the repaint
  assert.ok(!status.classes.has("error"));
});

test("toggle failure surfaces the runner error verbatim and still repaints", async () => {
  const host = await bootPanel(makeStore(SEED), async (method) => {
    if (method === "POST") throw new Error("bad-signature");
    return { nodes: structuredClone([NODE_A]) };
  });
  await buttons(host).find((b) => b.classes.has("nodes-role")).click();
  const status = byClass(host, "nodes-status")[0];
  assert.equal(status.textContent, "bad-signature"); // runner codes stay verbatim
  assert.ok(status.classes.has("error"));
  assert.equal(byClass(host, "nodes-row").length, 1); // list survived the failed toggle
});

// --- Offline degradation ----------------------------------------------------------------------

test("unreachable runner degrades to one status line; a healthy poll clears it", async () => {
  let down = true;
  const host = await bootPanel(makeStore(SEED), async () => {
    if (down) throw new Error("ECONNREFUSED");
    return { nodes: structuredClone([NODE_A]) };
  });
  const status = byClass(host, "nodes-status")[0];
  assert.equal(status.textContent, "Runner unreachable — node list unavailable."); // en.json nodes.unreachable
  assert.ok(status.classes.has("error"));
  assert.equal(byClass(host, "nodes-row").length, 0);
  down = false;
  await Nodes.load(); // next poll recovers
  assert.equal(status.textContent, ""); // stale banner clears on recovery
  assert.ok(!status.classes.has("error"));
  assert.equal(byClass(host, "nodes-row").length, 1);
  responder = async () => ({ error: "nope" }); // a 200 with an unexpected shape degrades too
  await Nodes.load();
  assert.equal(status.textContent, "Runner unreachable — node list unavailable.");
});

test("falls back to the default runner URL and empty secret when no autoAi settings are saved", async () => {
  const host = await bootPanel(makeStore());
  assert.equal(clientOpts.url, "http://127.0.0.1:4815");
  assert.equal(clientOpts.secret, "");
  assert.equal(byClass(host, "nodes-row").length, 2); // panel still mounts and renders
});

// --- i18n -------------------------------------------------------------------------------------

test("every nodes.* / hint.nodes* key the panel uses exists in all ten locale bundles", async () => {
  const src = readFileSync(join(__dirname, "..", "extension", "popup-nodes.js"), "utf8");
  const used = [...new Set([
    ...src.matchAll(/"nodes\.[a-z][A-Za-z]*"/g),
    ...src.matchAll(/"hint\.nodes[A-Z][A-Za-z]*"/g),
  ].map((m) => m[0].slice(1, -1)))].sort();
  assert.equal(used.length, 16); // twelve Pass-3 keys + four Pass-4 tier/thermal keys
  for (const lang of ["en", "zh-CN", "zh-TW", "es", "ru", "ja", "ko", "de", "fr", "pt-BR"]) {
    const bundle = req(`../extension/locales/${lang}.json`);
    for (const key of used) assert.ok(key in bundle, `${lang}.json missing ${key}`);
  }
  // And nothing renders as a raw dotted key — every label went through i18n.
  const host = await bootPanel();
  const leaked = findAll(host, (n) => /^(nodes|hint)\./.test(n._text));
  assert.equal(leaked.length, 0);
});
