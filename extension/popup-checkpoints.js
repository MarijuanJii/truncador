/**
 * Truncador — checkpoint surface + bridge/lab panels (popup-checkpoints.js)
 *
 * Zero-dependency popup module (browser global + Node export). Owns the
 * Checkpoints drawer panel: quick capture, project-grouped pills with a sort
 * toggle (Newest / Project A-Z / Pinned), 📸 Snap Tab, Deep Save vs Compact
 * Send (≤180 tokens), and the saved-checkpoint list — plus the Bridge and Lab
 * panels moved out of popup-pro.js. DOM via createElement/textContent only;
 * all persisted/copied data goes through TruncadorRedactor first. */

"use strict";

(() => {
  const CHECKPOINTS_KEY = "truncador.checkpoints";
  const MAX_CHECKPOINTS = 500;
  const COMPACT_MAX_TOKENS = 180;
  const CHARS_PER_TOKEN = 3.6; // same cheap estimate as chunker.js
  const SORT_MODES = ["newest", "project", "pinned"];

  let D = null; // deps injected by popup.js: $, on, el, t, setStatus, copyText, getJson, store, SETTINGS_KEY
  const P = () => globalThis.TruncadorProtocol;
  const PF = () => globalThis.TruncadorProfiles; // Pass 3: profiles + annotated slice UI
  const $ = (id) => document.getElementById(id);

  const saveSettings = async (patch) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    Object.assign(s, patch);
    await D.store.set({ [D.SETTINGS_KEY]: s });
    return s;
  };

  const patchDirectives = async (fn) => {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const d = s.directives || {};
    fn(d);
    await saveSettings({ directives: d });
  };

  // --- Pure helpers (unit-tested in Node; no DOM/redactor access) ----------------

  /** ≤180-token compact send representation of a checkpoint. */
  function compactSendText(cp) {
    const c = cp || {};
    const parts = [`[!CHECKPOINT] ${c.name || "(unnamed)"}`];
    for (const [field, mark] of [["added", "+"], ["changed", "~"], ["gotchas", "!"]]) {
      const v = String(c[field] || "").replace(/\s+/g, " ").trim();
      if (v) parts.push(`${mark} ${v}`);
    }
    let text = parts.join("\n");
    const maxChars = Math.floor(COMPACT_MAX_TOKENS * CHARS_PER_TOKEN) - 1;
    if (text.length > maxChars) text = `${text.slice(0, maxChars)}…`;
    return text;
  }

  /** Group checkpoints by project label ("(none)" when unset). */
  function groupProjects(list) {
    const groups = new Map();
    for (const cp of list || []) {
      const key = String((cp && cp.project) || "").trim() || "(none)";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(cp);
    }
    return groups;
  }

  /** Sort: newest | project (A-Z then newest) | pinned (first, then newest). */
  function sortCheckpoints(list, mode) {
    const byNewest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
    const out = [...(list || [])];
    if (mode === "project") {
      out.sort((a, b) => String(a.project || "\uffff").localeCompare(String(b.project || "\uffff")) || byNewest(a, b));
    } else if (mode === "pinned") {
      out.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || byNewest(a, b));
    } else {
      out.sort(byNewest);
    }
    return out;
  }

  /** Mask secret-looking query params before a URL is stored or shown. */
  function sanitizeUrl(raw) {
    try {
      const u = new URL(String(raw || ""));
      for (const key of [...u.searchParams.keys()]) {
        if (/token|key|secret|auth|sig|code|session|cred|password/i.test(key)) u.searchParams.set(key, "[REDACTED]");
      }
      return u.toString();
    } catch (err) {
      return "";
    }
  }

  // --- Checkpoint list state + rendering -------------------------------------------

  let selectedCheckpointId = null, searchQuery = "", activeProject = null, sortMode = "newest";

  function renderPills(all) {
    const wrap = $("cp-pills");
    if (!wrap) return;
    wrap.textContent = ""; // safe clear, no innerHTML
    const groups = [...groupProjects(all).entries()].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [project, items] of groups) {
      const pill = D.el("button", "project-pill" + (activeProject === project ? " active" : ""), `${project} (${items.length})`);
      pill.dataset.hintKey = "hint.projectPill";
      pill.addEventListener("click", () => { activeProject = activeProject === project ? null : project; render(); });
      wrap.appendChild(pill);
    }
  }

  async function render() {
    const list = $("checkpoint-list");
    if (!list) return;
    list.textContent = "";
    const all = await D.getJson(CHECKPOINTS_KEY, []);
    const q = searchQuery.toLowerCase();
    let filtered = all.filter((cp) => !q || [cp.name, cp.project, cp.added, cp.changed, cp.gotchas].join("\n").toLowerCase().includes(q));
    if (activeProject) {
      filtered = filtered.filter((cp) => (String(cp.project || "").trim() || "(none)") === activeProject);
    }
    PF().renderProfileCard(activeProject);
    PF().renderFilters();
    filtered = PF().filterSlices(filtered, PF().getSliceFilter()); // All | Comprehensive | 📝 Noted
    $("cp-count").textContent = `(${filtered.length}/${all.length}, max ${MAX_CHECKPOINTS})`;
    renderPills(all);
    if (filtered.length === 0) {
      list.appendChild(D.el("li", "empty-note", q || activeProject ? D.t("checkpoints.noMatch") : D.t("checkpoints.empty")));
      return;
    }
    for (const cp of sortCheckpoints(filtered, sortMode)) {
      const ctx = {
        selected: cp.id === selectedCheckpointId,
        onSelect: () => { selectedCheckpointId = cp.id; render(); },
        onPin: async () => {
          const now = await D.getJson(CHECKPOINTS_KEY, []);
          const target = now.find((c) => c.id === cp.id);
          if (target) { target.pinned = !target.pinned; await D.store.set({ [CHECKPOINTS_KEY]: now }); }
          render();
        },
        onDelete: async () => {
          const now = await D.getJson(CHECKPOINTS_KEY, []);
          await D.store.set({ [CHECKPOINTS_KEY]: now.filter((c) => c.id !== cp.id) });
          if (selectedCheckpointId === cp.id) selectedCheckpointId = null;
          render();
        },
        onSaveNote: saveNote,
      };
      list.appendChild(PF().renderSlice(cp, ctx));
    }
  }

  /** ✍️ Save a user note on one slice: redact first, never clobbered by 🤖 auto notes. */
  async function saveNote(id, text) {
    const all = await D.getJson(CHECKPOINTS_KEY, []); const target = all.find((c) => c.id === id);
    if (!target) return;
    const safe = TruncadorRedactor.redactString(String(text || "").trim());
    Object.assign(target, PF().mergeNote(target, { note: safe, noteAuthor: safe ? "user" : null }));
    await D.store.set({ [CHECKPOINTS_KEY]: all });
    render();
  }

  function checkpointFromForm(name) {
    const typed = $("cp-note") ? $("cp-note").value.trim() : "";
    const note = TruncadorRedactor.redactString(typed || PF().parseCheckpointNote(`${name}\n${$("cp-added").value}`));
    return TruncadorRedactor.redactDeep({
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name, depth: $("cp-depth").value, project: $("cp-project").value.trim(),
      added: $("cp-added").value.trim(), changed: $("cp-changed").value.trim(),
      gotchas: $("cp-gotchas").value.trim(), pinned: false, createdAt: Date.now(), note, noteAuthor: note ? "user" : null,
    }).value;
  }

  async function persist(cp) {
    const all = await D.getJson(CHECKPOINTS_KEY, []);
    all.push(PF().withAutoNote(cp)); // 🤖 one-line summary unless the user wrote a note
    while (all.length > MAX_CHECKPOINTS) all.shift();
    await D.store.set({ [CHECKPOINTS_KEY]: all });
    selectedCheckpointId = cp.id;
  }

  function wireList() {
    D.on("cp-search", "input", (e) => { searchQuery = e.target.value.trim(); render(); });
    D.on("cp-sort", "change", () => { sortMode = SORT_MODES.includes($("cp-sort").value) ? $("cp-sort").value : "newest"; render(); });
    D.on("save-checkpoint", "click", async () => { // Deep Save: full redacted local snapshot
      const name = $("cp-name").value.trim();
      if (!name) { D.setStatus($("checkpoint-status"), D.t("checkpoints.needName"), true); return; }
      const cp = checkpointFromForm(name);
      await persist(cp);
      if (globalThis.TruncadorDeepSave) { // structured Deep Save schema (≤1,200 tokens, redacted)
        globalThis.TruncadorDeepSave.saveDeepSave({ goal: name, doneCriteria: [cp.gotchas], nextAction: cp.added }, D).catch(() => {});
      }
      for (const id of ["cp-name", "cp-project", "cp-added", "cp-changed", "cp-gotchas", "cp-note"]) $(id).value = "";
      D.setStatus($("checkpoint-status"), D.t("checkpoints.saved"));
      render();
    });
    D.on("cp-compact-send", "click", async () => { // Compact Send: ≤180-token redacted copy
      const text = TruncadorRedactor.redactString(compactSendText({
        name: $("cp-name").value.trim(), depth: $("cp-depth").value,
        added: $("cp-added").value.trim(), changed: $("cp-changed").value.trim(), gotchas: $("cp-gotchas").value.trim(),
      }));
      const ok = await D.copyText(text);
      D.setStatus($("checkpoint-status"), ok
        ? D.t("checkpoints.compactSent", { tokens: Math.ceil(text.length / CHARS_PER_TOKEN) })
        : D.t("checkpoints.clipboardBlocked"), !ok);
    });
  }

  // --- 📸 Snap Tab (background extracts via activeTab + scripting) -------------------

  function wireSnapTab() {
    D.on("snap-tab", "click", async () => {
      try {
        const res = await chrome.runtime.sendMessage({ type: "truncador:snap-tab" });
        if (!res || !res.ok) throw new Error((res && res.error) || "snap-failed");
        const snap = TruncadorRedactor.redactDeep({
          title: String(res.title || "").slice(0, 200), url: sanitizeUrl(res.url),
          selection: String(res.selection || "").slice(0, 2000),
        }).value;
        const block = `Page: ${snap.title}\nURL: ${snap.url}` + (snap.selection ? `\nSelection:\n${snap.selection}` : "");
        const added = $("cp-added");
        added.value = added.value.trim() ? `${added.value.trim()}\n\n${block}` : block;
        D.setStatus($("qc-status"), D.t("snap.done", { title: snap.title.slice(0, 40) }));
      } catch (err) {
        D.setStatus($("qc-status"), D.t("snap.failed"), true);
      }
    });
  }

  // --- Quick-capture panel (moved from popup-pro.js) ----------------------------------

  const activateDrawerTab = (name) => {
    const api = globalThis.TruncadorPopupPro;
    if (api && typeof api._activateDrawerTab === "function") api._activateDrawerTab(name);
  };

  function wireQuickCapture() {
    D.on("qc-depth", "change", () => {
      $("cp-depth").value = $("qc-depth").value;
      saveSettings({ simpleDepth: $("qc-depth").value });
    });
    D.on("qc-capture-scratch", "click", () => {
      const scratch = $("simple-scratch").value.trim();
      if (scratch) $("cp-added").value = scratch.slice(0, 2000);
      activateDrawerTab("checkpoints");
      $("cp-name").focus();
      D.setStatus($("qc-status"), D.t("qcp.captured"));
    });
  }

  // --- Bridge panel: inject options, snooze, site enable (moved from popup-pro.js) ----

  async function snooze(mode, statusKey, vars) {
    const res = await chrome.runtime.sendMessage({ type: "truncador:snooze", mode });
    D.setStatus($("snooze-status"), res && res.active ? (vars ? D.t(statusKey, vars) : D.t(statusKey)) : D.t("snooze.cleared"));
  }

  function wireBridge() {
    const saveInject = () => saveSettings({ inject: { wrapFence: $("bridge-wrapfence").checked, sendNow: $("bridge-sendnow").checked } });
    D.on("bridge-target", "change", () => { $("simple-target").value = $("bridge-target").value; saveSettings({ targetAi: $("bridge-target").value }); });
    D.on("bridge-wrapfence", "change", saveInject);
    D.on("bridge-sendnow", "change", saveInject);
    D.on("snooze-15m", "click", () => snooze("15m", "snooze.active", { time: new Date(Date.now() + 15 * 60 * 1000).toLocaleTimeString() }));
    D.on("snooze-tab", "click", () => snooze("tab", "snooze.tabActive"));
    D.on("snooze-off", "click", () => snooze("off", "snooze.cleared"));
    D.on("enable-site", "click", async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        const url = new URL(tab.url); const origin = `${url.protocol}//${url.host}/*`;
        const granted = await chrome.permissions.request({ origins: [origin] });
        D.setStatus($("site-status"), granted ? D.t("site.enabled", { origin }) : D.t("site.denied"), !granted);
      } catch (err) {
        D.setStatus($("site-status"), D.t("site.denied"), true);
      }
    });
  }

  async function loadBridge() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    if (s.targetAi) $("bridge-target").value = s.targetAi;
    const inject = s.inject || {};
    $("bridge-wrapfence").checked = inject.wrapFence !== false;
    $("bridge-sendnow").checked = Boolean(inject.sendNow);
  }

  // --- Lab panel: [!CADENCE:] Working Style Card (moved from popup-pro.js) --------------

  function updateCadenceCount() {
    $("cadence-count").textContent = `${P().countTokens($("cadence-card").value)} / ${P().CADENCE_MAX_TOKENS}`;
  }

  function wireLab() {
    D.on("cadence-card", "input", updateCadenceCount);
    D.on("cadence-save", "click", async () => {
      const card = P().clampCadence($("cadence-card").value);
      await patchDirectives((d) => { d.cadence = { enabled: $("cadence-enable").checked, card }; });
      $("cadence-card").value = card;
      updateCadenceCount();
      D.setStatus($("cadence-status"), D.t("lab.cadenceSaved", { tokens: P().countTokens(card) }));
    });
  }

  async function loadLab() {
    const s = await D.getJson(D.SETTINGS_KEY, {});
    const cad = (s.directives || {}).cadence || {};
    $("cadence-enable").checked = Boolean(cad.enabled);
    $("cadence-card").value = cad.card || "";
    updateCadenceCount();
  }

  // --- Init --------------------------------------------------------------------------------

  globalThis.TruncadorCheckpoints = {
    MAX_CHECKPOINTS, COMPACT_MAX_TOKENS, SORT_MODES,
    compactSendText, groupProjects, sortCheckpoints, sanitizeUrl, // pure test seams
    render,
    /** Selected checkpoint, falling back to the newest one (popup.js payload). */
    getSelected: async () => {
      const all = await D.getJson(CHECKPOINTS_KEY, []);
      return all.find((c) => c.id === selectedCheckpointId) || sortCheckpoints(all, "newest")[0] || null;
    },
    reset() {
      selectedCheckpointId = null; activeProject = null;
      searchQuery = "";
      PF().resetUi();
      const s = $("cp-search"); if (s) s.value = "";
    },
    fromForm: checkpointFromForm,
    persist,
    init(deps) {
      D = deps;
      PF().init(D, { onSliceFilterChange: render });
      PF().ensureChrome(); // insert cp-note input + filter strip + profile card once
      wireList(); wireSnapTab();
      wireQuickCapture(); wireBridge();
      wireLab();
      loadBridge(); loadLab();
    },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.TruncadorCheckpoints;
})();
