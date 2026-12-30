/** Truncador — Node Cluster popup panel (extension/popup-nodes.js). v0.3.0 Pass 4:
 * live multi-node health badges (🟢/🔴 + GPU · VRAM · idle/total slots), 👑 host /
 * 🛰️ sidecar tier badges, live gpuTempC with ⚠️ above the 82°C throttle ceiling,
 * one-click 🔒 Locked ↔ 🔄 Dynamic role-mode toggle via HMAC-signed POST /nodes
 * (the runner merges the patch onto the stored record), and a manual re-probe
 * Refresh button. DOM only — createElement + textContent, zero HTML sinks. */

"use strict";

(() => {
  const SETTINGS_KEY = "truncador.settings"; // same autoAi.{url,secret} the bridge uses
  const RC = globalThis.TruncadorRunnerClient || {};
  const DEFAULT_URL = RC.DEFAULT_URL || "http://127.0.0.1:4815";
  const NODES_EVERY_MS = 15000; // gentle re-probe cadence; Refresh forces it too
  const MAX_TEMP_C = 82; // mirrors runner DEFAULT_MAX_TEMP_C: above this the pill goes ⚠️

  let env = null, i18n = null, state = null; // injected store; own i18n; autoAi mirror
  let host = null, listEl = null, statusEl = null; // mounted refs (single view: Pro → Bridge)

  const t = (key, vars) => (i18n ? i18n.t(key, vars) : key);
  const client = () => RC.createClient({ url: state.url, secret: state.secret });

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function btn(label, cls, hintKey, onClick) {
    const b = el("button", cls, label);
    b.type = "button";
    b.dataset.hintKey = hintKey;
    b.addEventListener("click", onClick);
    return b;
  }

  const getSettings = async () => ((await env.store.get(SETTINGS_KEY)) || {})[SETTINGS_KEY] || {};

  function setStatus(msg, isError) {
    statusEl.textContent = msg || "";
    statusEl.classList.toggle("error", Boolean(isError));
  }

  /** One node row: health pill, 👑/🛰️ tier badge, label, GPU · VRAM · slots · temp, toggle. */
  function buildRow(node) {
    const online = node.status === "online";
    const row = el("div", "nodes-row");
    const health = el("span", `autoai-pill ${online ? "autoai-on" : "autoai-off"}`,
      t(online ? "nodes.online" : "nodes.offline"));
    health.dataset.hintKey = "hint.nodesHealth";
    // 👑 host = this machine, 🛰️ sidecar = peer box (runner classifies; explicit tier wins).
    const isHost = node.tier === "host";
    const tier = el("span", "autoai-pill nodes-tier", `${isHost ? "👑" : "🛰️"} ${t(isHost ? "nodes.tierHost" : "nodes.tierSidecar")}`);
    tier.dataset.hintKey = "hint.nodesTier";
    // GPU model, MiB and idle/total ratios are language-neutral technical data.
    const meta = el("span", "nodes-meta",
      `${node.gpu || "—"} · ${node.vramMiB} MiB · ${node.slotsIdle}/${node.slotsTotal}`);
    row.append(health, tier, el("span", "nodes-name", node.label || node.id), meta);
    if (node.gpuTempC != null) { // live thermal pill; ⚠️ + red above the throttle ceiling
      const hot = node.gpuTempC > MAX_TEMP_C;
      const temp = el("span", `autoai-pill nodes-temp${hot ? " nodes-temp-hot" : ""}`,
        `${node.gpuTempC}°C${hot ? ` ⚠️ ${t("nodes.thermalWarn")}` : ""}`);
      temp.dataset.hintKey = "hint.nodesHealth"; // thermal state is part of node health
      row.appendChild(temp);
    }
    if (node.sandbox && node.sandbox !== "none") {
      const sand = el("span", "autoai-pill autoai-on", t("nodes.sandboxReady"));
      sand.dataset.hintKey = "hint.nodesSandbox";
      row.appendChild(sand);
    }
    const toggle = btn(t(node.roleMode === "locked" ? "nodes.locked" : "nodes.dynamic"),
      "nodes-role", "hint.nodesToggle", () => toggleRole(node));
    row.appendChild(toggle);
    return row;
  }

  /** 🔒 ↔ 🔄: POST /nodes register merges roleMode onto the stored record (no clobber). */
  async function toggleRole(node) {
    const next = node.roleMode === "locked" ? "dynamic" : "locked";
    let msg = null, isError = false;
    try {
      const rec = await client().call("POST", "/nodes", { action: "register", id: node.id, roleMode: next });
      if (rec.error) throw new Error(rec.error);
      msg = `${node.label || node.id}: ${t(next === "locked" ? "nodes.locked" : "nodes.dynamic")}`;
    } catch (err) {
      msg = String((err && err.message) || err); isError = true; // runner codes stay verbatim
    }
    await load(); // repaint from the runner's fresh view…
    setStatus(msg, isError); // …then show the action feedback (survives the repaint)
  }

  /** GET /nodes → repaint rows; an unreachable runner degrades to one status line. */
  async function load() {
    let res = null;
    try { res = await client().call("GET", "/nodes", null); } catch (err) { res = null; }
    if (!res || !Array.isArray(res.nodes)) {
      listEl.textContent = ""; // safe clear — rows are rebuilt with createElement below
      return setStatus(t("nodes.unreachable"), true);
    }
    listEl.textContent = "";
    for (const node of res.nodes) listEl.appendChild(buildRow(node));
    setStatus("", false); // fresh view: stale unreachable/error banners clear on recovery
  }

  function mount() {
    if (typeof document === "undefined" || !document.getElementById) return; // headless: tests only
    host = document.getElementById("deck-controls");
    if (!host) return;
    const head = el("div", "autoai-head");
    head.append(el("span", "nodes-title", t("nodes.title")), btn(t("nodes.refresh"), "", "hint.nodesRefresh", load));
    listEl = el("div", "nodes-list");
    statusEl = el("span", "status nodes-status");
    statusEl.setAttribute("role", "status");
    const card = el("div", "autoai-card nodes-card");
    card.append(head, listEl, statusEl);
    host.appendChild(card);
  }

  /** Boot: load settings + own i18n, mount the card, fetch once, then poll gently. */
  async function boot(deps = {}) {
    env = Object.assign({ store: globalThis.chrome && globalThis.chrome.storage.local }, deps);
    const saved = ((await getSettings()) || {}).autoAi || {};
    state = { url: saved.url || DEFAULT_URL, secret: saved.secret || "" };
    try { i18n = globalThis.TruncadorI18n ? await TruncadorI18n.init(deps.i18nLoad) : null; }
    catch (err) { i18n = null; } // labels fall back to raw keys; the panel still works
    mount();
    if (!host) return; // not in the popup DOM — nothing mounted, nothing to poll
    await load();
    const timer = setInterval(load, NODES_EVERY_MS);
    if (timer && typeof timer.unref === "function") timer.unref(); // Node tests may exit; popup keeps polling
  }

  const api = { SETTINGS_KEY, DEFAULT_URL, NODES_EVERY_MS, boot, load, toggleRole };
  globalThis.TruncadorNodes = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // Popup context: self-mount once the DOM is parsed (scripts sit at end of <body>).
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("deck-controls")) {
    boot().catch(() => {});
  }
})();
