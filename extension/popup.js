/**
 * Truncador — popup logic (popup.js)
 * Zero dependencies. DOM updates use createElement/textContent only, never
 * innerHTML on untrusted strings. Data persists in chrome.storage.local and is
 * secret-redacted before saving/exporting. Wire tags stay English; UI labels go through i18n.t().
 */

"use strict";

(() => {
  const PROFILE_KEY = "truncador.profile";
  const CHECKPOINTS_KEY = "truncador.checkpoints";
  const SETTINGS_KEY = "truncador.settings";
  const DRAFT_KEY = "truncador.draftVault";
  const LAST_GRAB_KEY = "truncador:lastGrab";
  const MAX_CHECKPOINTS = 500;

  const $ = (id) => document.getElementById(id);
  const on = (id, evt, fn) => $(id).addEventListener(evt, fn);
  const store = chrome.storage.local;
  let i18n = { t: (k, v) => k }; // replaced after locale load
  const t = (key, vars) => i18n.t(key, vars);

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function setStatus(node, message, isError) {
    node.textContent = message || "";
    node.classList.toggle("error", Boolean(isError));
    clearTimeout(node._timer);
    if (message) node._timer = setTimeout(() => { node.textContent = ""; }, 4000);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) {}
    const ta = el("textarea"); // execCommand fallback for blocked clipboard
    ta.value = text; ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta); ta.select();
    try { return document.execCommand("copy"); } catch (e) { return false; } finally { ta.remove(); }
  }

  const getJson = async (key, fb) => { const d = await store.get(key); return d[key] !== undefined ? d[key] : fb; };
  const reloadAll = async () => { await Promise.all([loadProfile(), loadSettings(), loadDraft()]); renderCheckpoints(); };
  // --- Tabs ---------------------------------------------------------------------

  document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", b === btn ? "true" : "false");
    });
    const panelId = `tab-${btn.dataset.tab}`;
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === panelId));
  }));
  // --- Profile --------------------------------------------------------------------

  const PROFILE_FIELDS = [
    ["profile-os", "os"], ["profile-shell", "shell"], ["profile-hardware", "hardware"],
    ["profile-aistack", "aiStack"], ["profile-rules", "securityRules"],
  ];

  async function loadProfile() {
    const profile = await getJson(PROFILE_KEY, null);
    if (!profile) return;
    for (const [id, key] of PROFILE_FIELDS) $(id).value = profile[key] || "";
    $("profile-architect-mode").checked = Boolean(profile.architectMode);
  }

  on("save-profile", "click", async () => {
    const values = Object.fromEntries(PROFILE_FIELDS.map(([id, key]) => [key, $(id).value.trim()]));
    const profile = TruncadorRedactor.redactDeep({
      ...values, architectMode: $("profile-architect-mode").checked, updatedAt: Date.now(),
    }).value;
    await store.set({ [PROFILE_KEY]: profile });
    setStatus($("profile-status"), t("profile.saved"));
  });
  // --- Checkpoints -------------------------------------------------------------------

  let selectedCheckpointId = null, searchQuery = "";
  const depthLabel = (d) => (d === "deep" ? "Deep" : d === "compact" ? "Compact" : "Standard");

  async function renderCheckpoints() {
    const list = $("checkpoint-list");
    list.textContent = ""; // safe clear, no innerHTML
    const all = await getJson(CHECKPOINTS_KEY, []);
    const q = searchQuery.toLowerCase();
    const filtered = q
      ? all.filter((cp) => [cp.name, cp.added, cp.changed, cp.gotchas].join("\n").toLowerCase().includes(q))
      : all;
    $("cp-count").textContent = `(${filtered.length}/${all.length}, max ${MAX_CHECKPOINTS})`;
    if (filtered.length === 0) {
      list.appendChild(el("li", "empty-note", q ? t("checkpoints.noMatch") : t("checkpoints.empty")));
      return;
    }
    for (const cp of [...filtered].sort((a, b) => b.createdAt - a.createdAt)) {
      const item = el("li", "checkpoint-item" + (cp.id === selectedCheckpointId ? " selected" : ""));
      const main = el("div", "cp-main");
      main.appendChild(el("div", "cp-title", cp.name || "(unnamed)"));
      main.appendChild(el("div", "cp-meta", `${depthLabel(cp.depth)} · ${new Date(cp.createdAt).toLocaleString()}`));
      main.addEventListener("click", () => { selectedCheckpointId = cp.id; renderCheckpoints(); });
      const del = el("button", "cp-delete", "✕");
      del.title = t("checkpoints.delete");
      del.addEventListener("click", async () => {
        const allNow = await getJson(CHECKPOINTS_KEY, []);
        await store.set({ [CHECKPOINTS_KEY]: allNow.filter((c) => c.id !== cp.id) });
        if (selectedCheckpointId === cp.id) selectedCheckpointId = null;
        renderCheckpoints();
      });
      item.append(main, el("span", `depth-badge ${cp.depth}`, depthLabel(cp.depth)), del);
      list.appendChild(item);
    }
  }

  on("cp-search", "input", (e) => { searchQuery = e.target.value.trim(); renderCheckpoints(); });

  function checkpointFromForm(name) {
    return TruncadorRedactor.redactDeep({
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name, depth: $("cp-depth").value,
      added: $("cp-added").value.trim(), changed: $("cp-changed").value.trim(),
      gotchas: $("cp-gotchas").value.trim(), createdAt: Date.now(),
    }).value;
  }

  async function persistCheckpoint(cp) {
    const all = await getJson(CHECKPOINTS_KEY, []);
    all.push(cp);
    while (all.length > MAX_CHECKPOINTS) all.shift();
    await store.set({ [CHECKPOINTS_KEY]: all });
    selectedCheckpointId = cp.id;
  }

  on("save-checkpoint", "click", async () => {
    const name = $("cp-name").value.trim();
    if (!name) { setStatus($("checkpoint-status"), t("checkpoints.needName"), true); return; }
    await persistCheckpoint(checkpointFromForm(name));
    for (const id of ["cp-name", "cp-added", "cp-changed", "cp-gotchas"]) $(id).value = "";
    setStatus($("checkpoint-status"), t("checkpoints.saved"));
    renderCheckpoints();
  });
  // --- Rolling checkpoints -------------------------------------------------------------

  async function loadSettings() {
    const s = await getJson(SETTINGS_KEY, {});
    $("rolling-turns").value = String(s.rollingTurns || 0);
  }

  on("rolling-turns", "change", async () => {
    const s = await getJson(SETTINGS_KEY, {});
    s.rollingTurns = parseInt($("rolling-turns").value, 10) || 0;
    await store.set({ [SETTINGS_KEY]: s });
  });

  on("rolling-save-now", "click", async () => {
    const cp = checkpointFromForm(`Rolling @ ${new Date().toLocaleTimeString()}`);
    const draftText = $("draft-vault").value.trim();
    if (draftText) cp.added = draftText.slice(0, 2000);
    await persistCheckpoint(cp);
    setStatus($("checkpoint-status"), t("rolling.savedNow"));
    renderCheckpoints();
  });
  // --- Prompt Draft Vault (1s debounce + revision conflict guard) --------------------------

  let draftBaseRev = 0, draftTimer = null;
  const updateDraftRevLabel = () => { $("draft-revision").textContent = `rev ${draftBaseRev}`; };

  async function loadDraft() {
    const v = await getJson(DRAFT_KEY, { text: "", revision: 0 });
    $("draft-vault").value = v.text || "";
    draftBaseRev = v.revision || 0;
    updateDraftRevLabel();
  }

  async function saveDraft() {
    const r = TruncadorRedactor.redact($("draft-vault").value);
    const stored = await getJson(DRAFT_KEY, { revision: 0 });
    if ((stored.revision || 0) !== draftBaseRev) { setStatus($("draft-status"), t("draft.conflict", { stored: stored.revision || 0 }), true); return; }
    draftBaseRev = (stored.revision || 0) + 1;
    await store.set({ [DRAFT_KEY]: { text: r.redactedText, revision: draftBaseRev, savedAt: Date.now() } });
    updateDraftRevLabel();
    setStatus($("draft-status"), t("draft.saved", { revision: draftBaseRev }));
  }

  on("draft-vault", "input", () => { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 1000); });

  on("copy-draft", "click", async () => {
    const r = TruncadorRedactor.redact($("draft-vault").value);
    const ok = await copyText(r.redactedText);
    setStatus($("draft-status"), ok ? t("draft.copied") : t("checkpoints.clipboardBlocked"), !ok);
  });
  // --- Handoff payload building -------------------------------------------------------------

  function buildGlobalSection(profile) {
    if (!profile) return "## Global Profile\n(no profile saved)";
    const lines = ["## Global Profile"];
    for (const [key, label] of [["os", "OS"], ["shell", "Shell"], ["hardware", "Hardware"], ["aiStack", "AI stack"]]) {
      if (profile[key]) lines.push(`- ${label}: ${profile[key]}`);
    }
    if (profile.securityRules) {
      lines.push("- Permanent security rules:");
      for (const rule of profile.securityRules.split("\n")) if (rule.trim()) lines.push(`  - ${rule.trim()}`);
    }
    return lines.join("\n");
  }

  function buildCapturePrompt(cp) {
    if (!cp) return "## Checkpoint\n(no checkpoint saved yet)";
    const lines = [`## Checkpoint: ${cp.name} (${depthLabel(cp.depth || "standard")})`];
    for (const [field, mark] of [["added", "+"], ["changed", "~"], ["gotchas", "!"]]) {
      if (!cp[field]) continue;
      lines.push("", `${mark} ${field[0].toUpperCase() + field.slice(1)}:`);
      for (const l of cp[field].split("\n")) if (l.trim()) lines.push(`  ${mark} ${l.trim()}`);
    }
    return lines.join("\n");
  }

  /** Build the exact payload + redaction stats for preview/copy/inject. */
  async function buildPayload() {
    const profile = await getJson(PROFILE_KEY, null);
    const checkpoints = await getJson(CHECKPOINTS_KEY, []);
    const cp = checkpoints.find((c) => c.id === selectedCheckpointId) || [...checkpoints].sort((a, b) => b.createdAt - a.createdAt)[0];
    const sections = [buildGlobalSection(profile)];
    if (profile && profile.architectMode) sections.push("## Architect Mode Rules\n- 3-Strike Escalation: after 3 failed attempts, re-read the error and root cause.\n- git diff-first: inspect uncommitted state before proposing changes.");
    sections.push(buildCapturePrompt(cp));
    const text = sections.join("\n\n");
    return TruncadorRedactor.redact(globalThis.TruncadorProtocol ? TruncadorProtocol.mergePromptCheckpoint(text, "") : text);
  }

  const handoffStatus = (ok) => setStatus($("handoff-status"), ok ? t("checkpoints.handoffCopied") : t("checkpoints.clipboardBlocked"), !ok);

  on("copy-handoff", "click", async () => { handoffStatus(await copyText((await buildPayload()).redactedText)); });
  // --- Preview Raw Payload drawer --------------------------------------------------------------

  async function openPreview() {
    const p = await buildPayload();
    $("preview-payload").textContent = p.redactedText; // textContent only, never innerHTML
    $("preview-stats").textContent = p.redactionCount > 0 ? t("preview.stats", { count: p.redactionCount, rules: p.matchedRules.join(", ") }) : t("preview.clean");
    $("preview-overlay").hidden = false;
  }

  on("preview-open", "click", openPreview);
  on("preview-close", "click", () => { $("preview-overlay").hidden = true; });
  on("preview-copy", "click", async () => { handoffStatus(await copyText($("preview-payload").textContent)); });
  on("preview-inject", "click", async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: "truncador:insert-prompt", text: $("preview-payload").textContent, wrapFence: true, send: false });
      setStatus($("handoff-status"), t("draft.copied"));
    } catch (err) {
      setStatus($("handoff-status"), t("site.denied"), true);
    }
  });
  // --- Snooze -----------------------------------------------------------------------------------

  async function snooze(mode, statusKey, vars) {
    const res = await chrome.runtime.sendMessage({ type: "truncador:snooze", mode });
    setStatus($("snooze-status"), res && res.active ? (vars ? t(statusKey, vars) : t(statusKey)) : t("snooze.cleared"));
  }

  on("snooze-15m", "click", () =>
    snooze("15m", "snooze.active", { time: new Date(Date.now() + 15 * 60 * 1000).toLocaleTimeString() }));
  on("snooze-tab", "click", () => snooze("tab", "snooze.tabActive"));
  on("snooze-off", "click", () => snooze("off", "snooze.cleared"));
  // --- Enable on Current Site (optional_host_permissions) ------------------------------------------

  on("enable-site", "click", async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = new URL(tab.url); const origin = `${url.protocol}//${url.host}/*`;
      const granted = await chrome.permissions.request({ origins: [origin] });
      setStatus($("site-status"), granted ? t("site.enabled", { origin }) : t("site.denied"), !granted);
    } catch (err) {
      setStatus($("site-status"), t("site.denied"), true);
    }
  });
  // --- Backup ----------------------------------------------------------------------------------------

  on("export-backup", "click", async () => {
    const data = await store.get(null);
    const backup = TruncadorRedactor.redactDeep({
      app: "truncador", version: "0.2.0-dev", exportedAt: new Date().toISOString(), data,
    }).value;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = el("a"); a.href = url; a.download = "truncador-backup.json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setStatus($("backup-status"), t("backup.exported"));
  });

  on("import-backup", "click", () => $("import-file").click());

  on("import-file", "change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || parsed.app !== "truncador" || !parsed.data) throw new Error("not a Truncador backup");
      const keys = [PROFILE_KEY, CHECKPOINTS_KEY, SETTINGS_KEY, DRAFT_KEY];
      const incoming = Object.fromEntries(keys.filter((k) => parsed.data[k] !== undefined).map((k) => [k, parsed.data[k]]));
      const safe = TruncadorRedactor.redactDeep(incoming).value;
      if (Array.isArray(safe[CHECKPOINTS_KEY])) safe[CHECKPOINTS_KEY] = safe[CHECKPOINTS_KEY].slice(-MAX_CHECKPOINTS);
      await store.set(safe);
      await reloadAll();
      setStatus($("backup-status"), t("backup.imported"));
    } catch (err) {
      setStatus($("backup-status"), t("backup.failed", { error: err.message }), true);
    }
  });

  on("wipe-all", "click", async () => {
    if (!window.confirm(t("backup.confirmWipe"))) return;
    await store.remove([PROFILE_KEY, CHECKPOINTS_KEY, SETTINGS_KEY, DRAFT_KEY, LAST_GRAB_KEY]);
    selectedCheckpointId = null;
    await reloadAll();
    setStatus($("backup-status"), t("backup.wiped"));
  });
  // --- Last-grab hint (Alt+Shift+C fallback) -------------------------------------------------------------

  async function showLastGrabHint() {
    const grab = await getJson(LAST_GRAB_KEY, null);
    const hint = $("last-grab-hint");
    hint.textContent = "";
    if (!grab || !grab.text) return;
    const btn = el("button", "", "Copy last grabbed checkpoint");
    btn.style.cssText = "padding:2px 8px;font-size:11px";
    btn.addEventListener("click", async () => { hint.textContent = (await copyText(grab.text)) ? "Copied." : t("checkpoints.clipboardBlocked"); });
    hint.append(document.createTextNode(`Alt+Shift+C fallback ready (${grab.text.length} chars). `), btn);
  }
  // --- Init ---------------------------------------------------------------------------------------------

  async function initI18n() {
    try { i18n = await TruncadorI18n.init(); } catch (err) { i18n = TruncadorI18n.createI18n({}, {}, "en"); }
    i18n.applyI18n(document);
    $("reply-lang").textContent = t("footer.replyIn", { lang: i18n.lang });
  }

  // Kick off all independent initializers (each handles its own errors).
  for (const fn of [initI18n, loadProfile, loadSettings, loadDraft, renderCheckpoints, showLastGrabHint]) fn();
})();