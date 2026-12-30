/**
 * Truncador Deck — cockpit client (runner/deck/app.js)
 *
 * Hydrates from GET /deck/state, then live-updates over the sanitizing SSE
 * stream at /deck/events. DOM is built strictly with createElement +
 * textContent (no HTML injection of any kind). The StreamSync drawer hands
 * allowlisted https:// stream URLs to the sandboxed iframe via postMessage —
 * the iframe src itself never changes and stays locked to workers.dev.
 */

const $ = (id) => document.getElementById(id);

/** Mirror of deck-routes.mjs STREAM_HOSTS (kept in sync; server re-checks). */
const STREAM_HOSTS = ["twitch.tv", "youtube.com", "youtu.be", "kick.com"];
const STREAMSYNC_ORIGIN = "https://streamsync-web.streamsync-app.workers.dev";
const FEED_CAP = 50;

/** Create an element with optional class + text in one shot. */
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = String(text);
  return node;
}

/** Allowlist check mirroring isAllowedStreamUrl() on the server. */
function allowedStreamUrl(raw) {
  let u;
  try { u = new URL(String(raw || "")); } catch (err) { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return STREAM_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

const state = { nodeLabels: new Map(), frames: [] };

function nodeLabel(id) {
  return state.nodeLabels.get(String(id)) || String(id);
}

/* ---------- renderers (all textContent-only) ---------- */

function renderNodes(nodes) {
  const list = $("nodes");
  list.textContent = "";
  state.nodeLabels = new Map();
  for (const n of nodes || []) {
    state.nodeLabels.set(n.id, n.label || n.id);
    const row = el("li", `node ${n.status === "online" ? "ok" : "off"}`);
    row.append(
      el("span", "dot2", ""),
      el("strong", null, n.label || n.id),
      el("span", "muted", `${n.os || "?"} · ${n.tier || "?"} · ${n.status}`),
      el("span", "muted", `slots ${n.slotsIdle ?? 0}/${n.slotsTotal ?? 0}`),
    );
    if (n.gpuTempC != null) row.append(el("span", "muted", `${n.gpuTempC}°C`));
    list.append(row);
  }
  if (!nodes || nodes.length === 0) list.append(el("li", "muted", "No peers registered."));
}

function feedRow(item) {
  const row = el("li", `feed-item ${item.status === "FAIL" ? "bad" : item.status === "PASS" ? "good" : ""}`);
  const head = el("span", "feed-head", null);
  head.append(el("strong", null, item.type || "?"), el("span", "muted", item.stepId || ""));
  row.append(head);
  if (item.status) row.append(el("span", "status", item.status));
  if (item.nodeId) row.append(el("span", "muted", nodeLabel(item.nodeId)));
  if (item.scope) row.append(el("code", "scope", item.scope));
  if (item.at) row.append(el("span", "muted time", new Date(item.at).toLocaleTimeString()));
  return row;
}

function prependFeed(item) {
  const list = $("feed");
  list.prepend(feedRow(item));
  while (list.children.length > FEED_CAP) list.lastChild.remove();
}

function renderFeed(events) {
  const list = $("feed");
  list.textContent = "";
  for (const e of (events || []).slice(-FEED_CAP).reverse()) list.append(feedRow(e));
  if (!list.children.length) list.append(el("li", "muted", "No audit activity yet."));
}

function renderAntibodies(rows) {
  const list = $("antibodies");
  list.textContent = "";
  for (const a of rows || []) {
    const row = el("li", `ab ${a.quarantined ? "quarantine" : a.healed ? "healed" : ""}`);
    row.append(
      el("strong", null, a.stepId || "?"),
      el("span", "muted", `fails ${a.fails ?? 0}`),
      el("span", "status", a.quarantined ? "QUARANTINED" : a.healed ? "healed" : "watching"),
    );
    list.append(row);
  }
  if (!rows || rows.length === 0) list.append(el("li", "muted", "Immune memory is empty."));
}

function renderLeases(data) {
  const list = $("leases");
  const chips = $("lease-labels");
  list.textContent = "";
  chips.textContent = "";
  for (const l of (data && data.leases) || []) {
    const row = el("li", "lease");
    row.append(
      el("strong", null, nodeLabel(l.nodeId)),
      el("code", "scope", l.scope || ""),
      el("span", "muted", `until ${new Date(l.expiresAt).toLocaleTimeString()}`),
    );
    list.append(row);
    chips.append(el("span", "chip", `${nodeLabel(l.nodeId)} · ${l.scope || "lease"}`));
  }
  if (!list.children.length) {
    list.append(el("li", "muted", "No active leases."));
    chips.append(el("span", "chip muted", "no teammates on the board"));
  }
}

function setFrames(entries) {
  state.frames = entries || [];
  const scrubber = $("scrubber");
  scrubber.disabled = state.frames.length === 0;
  scrubber.max = String(Math.max(0, state.frames.length - 1));
  scrubber.value = String(Math.max(0, state.frames.length - 1));
  renderFrame();
}

function renderFrame() {
  const box = $("frame-detail");
  box.textContent = "";
  const f = state.frames[Number($("scrubber").value)];
  if (!f) { box.append(el("span", "muted", "No PASS frames recorded yet.")); return; }
  box.append(
    el("strong", null, f.stepId || "?"),
    el("span", "muted", f.at ? new Date(f.at).toLocaleString() : ""),
    el("p", "summary", f.summary || ""),
  );
  if (f.say) box.append(el("p", "say", `“${f.say}”`));
}

/* ---------- Pass 2 cards: Live Topology + Morning Briefing ---------- */

function renderTopology(data) {
  const list = $("topology");
  const chips = $("ucb1");
  list.textContent = "";
  chips.textContent = "";
  for (const n of (data && data.nodes) || []) {
    const row = el("li", `node ${n.status === "online" ? "ok" : "off"}`);
    row.append(
      el("strong", null, n.id),
      el("span", "muted", `${n.tier} · ${(n.roles || []).join(",") || "?"}`),
      el("span", "muted", `slots ${n.slotsIdle ?? 0}/${n.slotsTotal ?? 0}`),
    );
    if (n.gpu) row.append(el("span", "muted", n.gpu));
    if (n.vramMiB) row.append(el("span", "muted", `${Math.round(n.vramMiB / 1024)} GiB`));
    if (n.gpuTempC != null) row.append(el("span", "muted", `${n.gpuTempC}°C`));
    list.append(row);
  }
  if (!list.children.length) list.append(el("li", "muted", "No nodes reporting."));
  for (const a of (data && data.ucb1) || []) {
    chips.append(el("span", "chip", `${a.role}→${a.model} · ${a.pulls} pulls · ${(100 * (a.passRate || 0)).toFixed(0)}%`));
  }
}

function renderBriefing(data) {
  const list = $("briefing");
  list.textContent = "";
  const pass = data && data.latestSentinelPass;
  if (pass) {
    const row = el("li", "ab healed");
    row.append(el("strong", null, `Sentinel PASS · ${pass.stepId || "?"}`),
      el("span", "muted", pass.at ? new Date(pass.at).toLocaleString() : ""));
    list.append(row);
  } else {
    list.append(el("li", "muted", "No Sentinel PASS recorded yet."));
  }
  const leaseRow = el("li", "lease");
  leaseRow.append(el("strong", null, `Active leases: ${(data && data.activeLeases) || 0}`));
  list.append(leaseRow);
  for (const r of (data && data.antibodyRules) || []) {
    const row = el("li", `ab ${r.quarantined ? "quarantine" : ""}`);
    row.append(el("strong", null, r.stepId || "?"), el("span", "muted", `fails ${r.fails ?? 0}`),
      el("span", "status", r.quarantined ? "QUARANTINED" : "watching"));
    list.append(row);
  }
}

/* ---------- Pass 2 cards: Policy & Contracts + Architect Archive ---------- */
function renderPolicy(data) {
  const list = $("policy"); list.textContent = "";
  const v = (data && data.verify) || {}, c = (data && data.contracts) || null;
  const row = el("li", `ab ${v.ok ? "healed" : "quarantine"}`);
  row.append(el("strong", null, v.ok ? "Contracts locked ✓" : "Contract violations!"), el("span", "muted", `${v.checked ?? 0} checked`));
  list.append(row); if (c) row.append(el("span", "muted", `${c.routes}r/${c.directives}d/${c.responseKeys}k`));
  for (const x of v.violations || []) list.append(el("li", "feed-item bad", `${x.kind}: ${x.token}`));
}

function renderArchive(data) {
  const list = $("archive"); list.textContent = "";
  for (const n of (data && data.notes) || []) {
    const row = el("li", "lease"); list.append(row);
    row.append(el("strong", null, n.id), el("span", "muted", `w ${n.weight.toFixed(2)}`), el("code", "scope", (n.tags || []).join(",")));
  }
  if (!list.children.length) list.append(el("li", "muted", "Architect archive empty — no lessons yet."));
}

/* ---------- Pass 1 card: Raw Handoff Vault drawer ---------- */

function renderHandoff(data) {
  const box = $("handoff-raw");
  const meta = $("handoff-meta");
  const h = data && data.handoff;
  if (!h) {
    box.value = "";
    meta.textContent = "Vault empty — nothing staged yet.";
    return;
  }
  box.value = String(h.text == null ? "" : h.text); // server already redacted + stripped control chars
  meta.textContent = `${h.label} · ${h.bytes} bytes · staged ${new Date(h.createdAt).toLocaleString()}`;
}

function initHandoffCopy() {
  $("handoff-copy").addEventListener("click", async () => {
    const btn = $("handoff-copy");
    try {
      await navigator.clipboard.writeText($("handoff-raw").value);
      btn.textContent = "Copied";
    } catch (err) {
      btn.textContent = "Copy failed";
    }
    setTimeout(() => { btn.textContent = "Copy"; }, 1200);
  });
}

/* ---------- hydration + live stream ---------- */

let hydrateTimer = null;

/** Fetch one Pass 2 card endpoint; failures blank the card, never the deck. */
async function loadCard(path, render) {
  try {
    const res = await fetch(path, { cache: "no-store" });
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    render(await res.json());
  } catch (err) { /* keep last good render */ }
}

async function hydrate() {
  try {
    const res = await fetch("/deck/state", { cache: "no-store" });
    if (!res.ok) throw new Error(`state ${res.status}`);
    const s = await res.json();
    $("version").textContent = s.version || "";
    renderNodes(s.nodes);
    renderFeed(s.feed);
    renderAntibodies(s.antibodies);
    renderLeases(s.leases);
    setFrames(s.timelapse && s.timelapse.entries);
  } catch (err) {
    $("version").textContent = "offline";
  }
  await Promise.all([
    loadCard("/deck/topology", renderTopology), loadCard("/deck/briefing", renderBriefing),
    loadCard("/deck/handoff", renderHandoff), loadCard("/deck/policy", renderPolicy), loadCard("/deck/archive", renderArchive),
  ]);
}

/** Debounced re-hydrate for board-style events (nodes/leases/timelapse/kill). */
function scheduleHydrate() {
  if (hydrateTimer) return;
  hydrateTimer = setTimeout(() => { hydrateTimer = null; hydrate(); }, 300);
}

function connectStream() {
  const conn = $("conn");
  const es = new EventSource("/deck/events");
  es.onopen = () => { conn.className = "dot on"; };
  es.onerror = () => { conn.className = "dot off"; };
  es.addEventListener("run", (e) => prependFeed(JSON.parse(e.data)));
  es.addEventListener("audit", (e) => prependFeed(JSON.parse(e.data)));
  es.addEventListener("voice", (e) => {
    const v = JSON.parse(e.data);
    prependFeed({ type: `voice:${v.kind || "?"}`, stepId: v.id, at: v.createdAt });
  });
  for (const name of ["nodes", "leases", "timelapse", "kill"]) {
    es.addEventListener(name, scheduleHydrate);
  }
}

/* ---------- drawer + stream switcher ---------- */

/** v0.6.3: one seam keeps classes, hidden attr, caret and ARIA in sync. */
function setDrawer(open) {
  const drawer = $("drawer");
  drawer.classList.toggle("open", open);
  drawer.classList.toggle("closed", !open);
  const body = $("drawer-body");
  body.hidden = !open;
  body.classList.toggle("collapsed", !open); // CSS: [hidden], .collapsed → display:none
  const toggle = $("drawer-toggle");
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  const caret = toggle.querySelector(".caret"); // ▼ collapsed, ▲ expanded
  if (caret) caret.textContent = open ? "▲" : "▼";
}

function initDrawer() {
  $("drawer-toggle").addEventListener("click", () => setDrawer(!$("drawer").classList.contains("open")));
  $("switcher").addEventListener("submit", (e) => { // Watch click or Enter in the field
    e.preventDefault();
    const errBox = $("switch-error");
    const status = $("stream-status");
    const url = $("stream-url").value.trim();
    if (!allowedStreamUrl(url)) {
      errBox.textContent = "Only https:// links on twitch.tv, youtube.com, youtu.be or kick.com are allowed.";
      errBox.hidden = false;
      return;
    }
    errBox.hidden = true;
    setDrawer(true); // v0.6.3: watching always reveals the lounge first
    // The iframe stays pinned to StreamSync (CSP frame-src never widens); the
    // chosen stream is handed over via postMessage and announced in status.
    const host = new URL(url).hostname;
    $("stream-frame").contentWindow.postMessage({ type: "truncador:stream", url }, STREAMSYNC_ORIGIN);
    status.textContent = `Watching ${host} in the StreamSync Studio Lounge…`;
    status.hidden = false;
  });
}

/* ---------- boot ---------- */

$("refresh").addEventListener("click", hydrate);
$("scrubber").addEventListener("input", renderFrame);
initDrawer();
initHandoffCopy();
hydrate();
connectStream();
