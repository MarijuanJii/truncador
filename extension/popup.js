/**
 * Truncador — popup logic (popup.js). Zero dependencies; DOM updates use only
 * createElement/textContent, never innerHTML on untrusted strings. Data persists in
 * chrome.storage.local, secret-redacted before saving/exporting; wire tags stay English.
 */

"use strict";

(() => {
  const PROFILE_KEY = "truncador.profile";
  const CHECKPOINTS_KEY = "truncador.checkpoints";
  const SETTINGS_KEY = "truncador.settings";
  const DRAFT_KEY = "truncador.draftVault";
  const LAST_GRAB_KEY = "truncador:lastGrab";
  const HALTED_KEY = "truncador_halted";
  const MAX_CHECKPOINTS = (globalThis.TruncadorCheckpoints || {}).MAX_CHECKPOINTS || 500;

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
  const renderCheckpoints = () => { if (globalThis.TruncadorCheckpoints) TruncadorCheckpoints.render(); };
  const reloadAll = async () => { await Promise.all([loadProfile(), loadSettings(), loadDraft()]); renderCheckpoints(); };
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
  // List rendering, Deep Save, Compact Send, pills, sort and 📸 Snap Tab live in
  // popup-checkpoints.js; only the payload-side helper stays here.

  const depthLabel = (d) => (d === "deep" ? "Deep" : d === "compact" ? "Compact" : "Standard");

  // --- Chunked send + emergency kill switch ----------------------------------------------

  let chunkSignal = null;

  /** Resolve the active hardware token budget from settings.directives.hardware. */
  function hwBudget(hw) {
    if (!hw || !hw.preset || hw.preset === "off") return null;
    if (hw.preset === "custom") return Number.isFinite(hw.customTokens) && hw.customTokens > 0 ? { maxTokens: hw.customTokens } : null;
    const table = (globalThis.TruncadorPopupPro && TruncadorPopupPro.HW_PRESETS) || {};
    return table[hw.preset] || null;
  }

  /** Split + auto-sequence an over-budget payload into the active tab. True when chunked. */
  async function sendChunked(text) {
    const s = await getJson(SETTINGS_KEY, {});
    const budget = hwBudget((s.directives || {}).hardware);
    if (!budget || !globalThis.TruncadorChunker || TruncadorChunker.fitsBudget(text, budget.maxTokens)) return false;
    chunkSignal = TruncadorChunker.createCancelSignal();
    const { chunks } = TruncadorChunker.split(text, budget.maxTokens, "auto");
    const res = await TruncadorChunker.runAutoSequence(chunks, async (chunk) => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.sendMessage(tab.id, { type: "truncador:insert-prompt", text: chunk.text, wrapFence: false, send: false });
    }, { signal: chunkSignal });
    setStatus($("handoff-status"), res.cancelled ? t("kill.aborted") : t("checkpoints.chunked", { count: chunks.length }));
    return true;
  }

  /** Reflect truncador_halted in the HALTED badge + #kill-btn label. */
  function applyHaltedUI(halted) {
    document.body.classList.toggle("halted", halted);
    const badge = $("halted-badge"); if (badge) badge.hidden = !halted;
    const btn = $("kill-btn"); const key = halted ? "kill.resume" : "kill.compact"; if (btn) { btn.textContent = t(key); btn.dataset.i18n = key; }
  }

  /** Sync #kill-btn label + #halted-badge from stored truncador_halted on popup load. */
  const syncHaltedUI = async () => applyHaltedUI(Boolean(await getJson(HALTED_KEY, false)));

  async function haltTruncador() {
    if (chunkSignal) chunkSignal.cancel(); // abort any in-flight chunk queue
    try { await chrome.runtime.sendMessage({ type: "truncador:halt" }); } catch (err) {} // broadcast HALTED to tabs
    await store.set({ [HALTED_KEY]: true }); applyHaltedUI(true);
    setStatus($("handoff-status"), t("kill.halted"));
  }

  async function resumeTruncador() {
    try { await chrome.runtime.sendMessage({ type: "truncador:resume" }); } catch (err) {} // worker clears halted state
    await store.remove(HALTED_KEY); applyHaltedUI(false);
    setStatus($("handoff-status"), t("kill.resumed"));
  }

  // #kill-btn and Alt+Shift+K both toggle Halt <-> Resume off the stored truncador_halted flag.
  const killTruncador = async () => ((await getJson(HALTED_KEY, false)) ? resumeTruncador() : haltTruncador());
  on("kill-btn", "click", killTruncador);
  document.addEventListener("keydown", (e) => { if (e.altKey && e.shiftKey && e.code === "KeyK") killTruncador(); });
  // --- Rolling checkpoints -------------------------------------------------------------

  async function loadSettings() {
    const s = await getJson(SETTINGS_KEY, {});
    $("rolling-turns").value = String(s.rollingTurns || 0);
    $("stateless").checked = Boolean((s.directives || {}).stateless);
  }

  on("stateless", "change", async () => {
    const s = await getJson(SETTINGS_KEY, {});
    const d = s.directives || {};
    d.stateless = $("stateless").checked;
    s.directives = d;
    await store.set({ [SETTINGS_KEY]: s });
    if (globalThis.TruncadorOverrideHud) globalThis.TruncadorOverrideHud.onSettingsSaved(s);
  });

  on("rolling-turns", "change", async () => {
    const s = await getJson(SETTINGS_KEY, {});
    s.rollingTurns = parseInt($("rolling-turns").value, 10) || 0;
    await store.set({ [SETTINGS_KEY]: s });
    if (globalThis.TruncadorOverrideHud) globalThis.TruncadorOverrideHud.onSettingsSaved(s);
  });

  on("rolling-save-now", "click", async () => {
    const cp = TruncadorCheckpoints.fromForm(`Rolling @ ${new Date().toLocaleTimeString()}`);
    const draftText = $("draft-vault").value.trim();
    if (draftText) cp.added = draftText.slice(0, 2000);
    await TruncadorCheckpoints.persist(cp);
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
  // v0.6.1: Clear Draft wipes the textarea AND the saved draft so autosave can't resurrect it.
  on("clear-draft", "click", async () => {
    clearTimeout(draftTimer); $("draft-vault").value = "";
    draftBaseRev = 0; updateDraftRevLabel();
    await store.remove(DRAFT_KEY); setStatus($("draft-status"), t("draft.cleared"));
  });
  // --- Handoff payload building -------------------------------------------------------------

  function buildGlobalSection(profile) {
    if (!profile) return "## Global Profile\n" + t("ledger.noProfile");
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
    if (!cp) return "## Checkpoint\n" + t("ledger.noCheckpoints");
    const lines = [`## Checkpoint: ${cp.name} (${depthLabel(cp.depth || "standard")})`];
    for (const [field, mark] of [["added", "+"], ["changed", "~"], ["gotchas", "!"]]) {
      if (!cp[field]) continue;
      lines.push("", `${mark} ${field[0].toUpperCase() + field.slice(1)}:`);
      for (const l of cp[field].split("\n")) if (l.trim()) lines.push(`  ${mark} ${l.trim()}`);
    }
    return lines.join("\n");
  }

  /** Directive lines from saved settings: STATELESS / STEP_CONFIG / CRITIQUE / ROADMAP / CADENCE / CONSTRAINTS / AUTO_DECIDE. */
  function buildDirectiveSection(settings) {
    const P = globalThis.TruncadorProtocol;
    if (!P) return "";
    const d = (settings && settings.directives) || {};
    const lines = [];
    if (d.stateless) lines.push(P.formatStateless(d.statelessNote || ""));
    const v = P.validateStepAxes(d.stepConfig);
    if (v.valid && Object.keys(v.axes).length) lines.push(P.formatStepConfig(v.axes));
    if (d.critique) { try { lines.push(P.formatCritique(d.critique)); } catch (err) {} }
    if (d.roadmap) lines.push(P.tagFor("ROADMAP"));
    const cad = d.cadence; if (cad && cad.enabled && cad.card) lines.push(P.formatCadence(cad.card));
    const hw = hwBudget(d.hardware);
    if (hw) lines.push(P.formatConstraints({ maxTokens: hw.maxTokens, maxFileLoc: 350, gamedev: Boolean(hw.gamedev) }));
    if (d.autoDecide) lines.push(P.formatAutoDecide()); if (d.microPass) lines.push(P.formatMicroPassPlan(d.microPass)); // v0.7.1: refactor macro auto-attach [!MICRO_PASS] plan
    if (d.breakit) lines.push(P.formatBreakit(d.breakit)); // v0.7.2 🧨 BREAKIT macro auto-attach [!BREAKIT]
    return lines.join("\n\n");
  }

  /** Build the exact payload + redaction stats for preview/copy/inject. */
  async function buildPayload() {
    const profile = await getJson(PROFILE_KEY, null);
    const settings = await getJson(SETTINGS_KEY, {});
    const d = (settings && settings.directives) || {};
    const cp = globalThis.TruncadorCheckpoints ? await TruncadorCheckpoints.getSelected() : null;
    const sections = [buildGlobalSection(profile)];
    if (profile && profile.architectMode) sections.push("## Architect Mode Rules\n- 3-Strike Escalation: after 3 failed attempts, re-read the error and root cause.\n- git diff-first: inspect uncommitted state before proposing changes.");
    const draft = $("draft-vault").value.trim();
    if (draft) sections.push(`## Prompt Draft\n${draft}`);
    const directives = buildDirectiveSection(settings);
    if (directives) sections.push(directives);
    if (!d.stateless) sections.push(buildCapturePrompt(cp)); // [!STATELESS] suppresses prior checkpoint history
    const text = sections.join("\n\n");
    return TruncadorRedactor.redact(globalThis.TruncadorProtocol ? TruncadorProtocol.mergePromptCheckpoint(text, "") : text);
  }

  const handoffStatus = (ok) => setStatus($("handoff-status"), ok ? t("checkpoints.handoffCopied") : t("checkpoints.clipboardBlocked"), !ok);

  on("copy-handoff", "click", async () => {
    const p = await buildPayload();
    if (await sendChunked(p.redactedText)) return; // over hardware budget → auto-sequenced chunk sends
    handoffStatus(await copyText(p.redactedText));
  });
  // --- Backup ----------------------------------------------------------------------------------------

  on("export-backup", "click", async () => {
    const data = await store.get(null);
    const backup = TruncadorRedactor.redactDeep({
      app: "truncador", version: "0.7.2", exportedAt: new Date().toISOString(), data,
    }).value;
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(el("a"), { href: url, download: "truncador-backup.json" });
    document.body.appendChild(a); a.click();
    a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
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
    if (globalThis.TruncadorCheckpoints) TruncadorCheckpoints.reset();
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
    btn.dataset.hintKey = "hint.copyLastGrab";
    btn.addEventListener("click", async () => { hint.textContent = (await copyText(grab.text)) ? "Copied." : t("checkpoints.clipboardBlocked"); });
    hint.append(document.createTextNode(`Alt+Shift+C fallback ready (${grab.text.length} chars). `), btn);
  }
  // --- Init ---------------------------------------------------------------------------------------------

  async function initI18n() {
    try { i18n = await TruncadorI18n.init(); } catch (err) { i18n = TruncadorI18n.createI18n({}, {}, "en"); }
    i18n.applyI18n(document);
    $("reply-lang").textContent = t("footer.replyIn", { lang: i18n.lang });
  }

  // Hand UI-extension hooks to popup-pro.js (Simple/Pro modes, drawer, presets).
  if (globalThis.TruncadorPopupPro) {
    globalThis.TruncadorPopupPro.init({
      $, on, el, t, setStatus, copyText, getJson, store, buildPayload, handoffStatus, SETTINGS_KEY,
    });
  }

  // AI Override HUD: recover orphaned overrides on crash-reopen; keep baseline fresh.
  if (globalThis.TruncadorOverrideHud) {
    globalThis.TruncadorOverrideHud.init({ store, t, settingsKey: SETTINGS_KEY, sendKill: haltTruncador })
      .catch(() => {}); // HUD must never block popup boot
  }

  // Kick off independent initializers; checkpoints render only after i18n resolves.
  for (const fn of [loadProfile, loadSettings, loadDraft, showLastGrabHint]) fn();
  initI18n().then(() => {
    renderCheckpoints();
    syncHaltedUI();
    if (globalThis.TruncadorHints) globalThis.TruncadorHints.init({ store, t }).catch(() => {});
  });
})();