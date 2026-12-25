/**
 * Truncador — project profiles + annotated slice groups (popup-project-profiles.js)
 * Pass 3 UI: centered Project Profile Card (📄 Description / 📝 Notes drawers, ★ Master Save),
 * Normal/Comprehensive badges, note drawers + hover previews + ✏️ editor, All|Comprehensive|Noted filter strip.
 * Profiles persist under truncador_project_profiles; pure helpers exported for Node tests; DOM via createElement only.
 */
"use strict";

(() => {
  const PROFILES_KEY = "truncador_project_profiles"; const EMBLEM_KEY = "truncador_emblems"; // ✨ emblems are written by popup-copilot
  const SLICE_FILTERS = ["all", "comprehensive", "noted"];
  let D = null; // deps from popup-checkpoints init: $, el, t, setStatus, getJson, store, SETTINGS_KEY
  let H = null; // hooks from popup-checkpoints: onSliceFilterChange
  let sliceFilter = "all";
  let cardProject; // project the profile card shows (undefined = not built yet)
  const openNotes = new Set();
  const $ = (id) => document.getElementById(id);

  // --- Pure helpers (unit-tested in Node; no DOM/storage access) -----------------
  const profileId = (name) => String(name || "").trim();
  const sliceKind = (cp) => (cp && cp.depth === "deep" ? "comprehensive" : "normal");
  function filterSlices(list, mode) {
    const all = list || []; if (mode === "comprehensive") return all.filter((cp) => sliceKind(cp) === "comprehensive");
    if (mode === "noted") return all.filter((cp) => String((cp && cp.note) || "").trim() !== "");
    return [...all];
  }
  function mergeNote(cur, inc) { // 🤖 auto never overwrites ✍️ user
    const c = cur || {}, i = inc || {};
    if (i.noteAuthor === "auto" && c.noteAuthor === "user") return { note: c.note || "", noteAuthor: "user" };
    const note = String(i.note || "").trim();
    return note ? { note, noteAuthor: i.noteAuthor || "user" } : { note: "", noteAuthor: null };
  }
  function autoSliceNote(cp) { // one-line 🤖 summary for slices saved without a user note
    const c = cp || {};
    const detail = [c.added, c.changed, c.gotchas].map((s) => String(s || "").replace(/\s+/g, " ").trim()).find(Boolean) || "";
    const head = String(c.name || "(unnamed)").slice(0, 60); return detail ? `${head} — ${detail.slice(0, 120)}` : head;
  }
  function withAutoNote(cp) { // attach auto note only when no user note exists yet
    if (String((cp && cp.note) || "").trim() !== "") return cp;
    return Object.assign({}, cp, { note: autoSliceNote(cp), noteAuthor: "auto" });
  }
  function parseCheckpointNote(text) { // extract note="..." from a [!CHECKPOINT: ...] line
    const m = String(text || "").match(/\[!CHECKPOINT[^\]]*note\s*=\s*"([^"]*)"/i); return m ? m[1].trim() : "";
  }
  function projectNoteBlock(notes, settings) { // [!PROJECT_NOTE:] only with opt-in toggle (default off)
    const body = String(notes || "").replace(/\s+/g, " ").trim();
    if (body === "" || !(settings && settings.allowAiProjectNotes)) return ""; return `[!PROJECT_NOTE: "${body.slice(0, 500)}"]`;
  }
  function upsertProfile(map, name, patch) { // immutable upsert into the storage map
    const id = profileId(name); const next = Object.assign({}, map);
    if (id === "") return next;
    next[id] = Object.assign({ projectId: id, name: id, description: "", notes: "" }, next[id], patch, { updatedAt: Date.now() });
    return next;
  }
  function redactNote(text) { // sanitize via TruncadorRedactor (no-op when headless)
    const r = globalThis.TruncadorRedactor; if (!r || typeof r.redactString !== "function") return String(text || "");
    return r.redactString(String(text || ""));
  }
  function buildMasterSlice(cp, profile, settings) { // comprehensive depth + ★ master tag + opt-in note
    const block = projectNoteBlock(profile && profile.notes, settings); const base = String((cp && cp.added) || "").trim();
    return Object.assign({}, cp, { depth: "deep", master: true, added: block ? `${base}\n${block}`.trim() : base });
  }

  // --- Profile persistence (truncador_project_profiles) ---------------------------
  async function getProfiles() { return (await D.getJson(PROFILES_KEY, {})) || {}; }
  async function getProfile(name) { return (await getProfiles())[profileId(name)] || null; }
  async function saveProfile(name, patch) {
    const map = upsertProfile(await getProfiles(), name, patch);
    await D.store.set({ [PROFILES_KEY]: map }); return map[profileId(name)] || null;
  }

  // --- Project Profile Card (centered header + collapsible drawers) ---------------
  function buildDrawer(labelKey, hintKey, placeholderKey, field, project, profile) {
    const wrap = D.el("div", "pd-drawer");
    const btn = D.el("button", "pd-toggle", D.t(labelKey));
    btn.setAttribute("aria-expanded", "false"); btn.dataset.hintKey = hintKey;
    const body = D.el("div", "pd-body"); body.hidden = true; // collapsed by default
    btn.addEventListener("click", () => { body.hidden = !body.hidden; btn.setAttribute("aria-expanded", String(!body.hidden)); });
    const ta = D.el("textarea"); ta.rows = 2;
    ta.placeholder = D.t(placeholderKey); ta.value = (profile && profile[field]) || "";
    const save = D.el("button", "pd-save", D.t("profiles.save"));
    save.addEventListener("click", async () => {
      await saveProfile(project, { [field]: redactNote(ta.value) }); D.setStatus($("checkpoint-status"), D.t("profiles.saved"));
    });
    body.append(ta, save); wrap.append(btn, body);
    return wrap;
  }
  function buildAiNotesRow(wrap) { // opt-in toggle, off by default; persisted in settings
    const row = D.el("label", "checkbox-row pd-ai"); const cb = document.createElement("input");
    cb.type = "checkbox"; cb.dataset.hintKey = "hint.profileAiNotes";
    D.getJson(D.SETTINGS_KEY, {}).then((s) => { cb.checked = Boolean(s.allowAiProjectNotes); });
    cb.addEventListener("change", async () => {
      const s = await D.getJson(D.SETTINGS_KEY, {});
      s.allowAiProjectNotes = cb.checked; await D.store.set({ [D.SETTINGS_KEY]: s });
    });
    row.append(cb, D.el("span", null, D.t("profiles.aiNotes"))); wrap.querySelector(".pd-body").appendChild(row);
  }
  function emblemTile(key, ems) { // 48×48 tile: sanitized stored SVG via importNode; monogram fallback
    const C = globalThis.TruncadorCopilot || {}; const tile = D.el("div", "profile-emblem");
    const svg = String(((ems || {})[key]) || ""); let drawn = false;
    if (svg && typeof C.sanitizeSvg === "function" && typeof DOMParser !== "undefined") {
      const parsed = C.sanitizeSvg(svg, new DOMParser());
      if (parsed.ok) { tile.appendChild(document.importNode(parsed.root, true)); drawn = true; }
    }
    if (!drawn) tile.appendChild(D.el("span", "profile-monogram", typeof C.monogram === "function" ? C.monogram(key) : "TD"));
    return tile;
  }
  async function renderProfileCard(project) {
    const card = $("trunc-profile-card"); if (!card) return;
    const key = profileId(project); if (cardProject === key) return; // keep in-progress drawer edits across re-renders
    cardProject = key; card.textContent = "";
    const [profilesMap, ems] = await Promise.all([getProfiles(), D.getJson(EMBLEM_KEY, {})]);
    const profile = profilesMap[key] || null;
    const head = D.el("div", "profile-head");
    head.appendChild(emblemTile(key, ems));
    head.appendChild(D.el("span", "profile-name", key || D.t("profiles.none")));
    const spark = D.el("button", "emblem-spark", "✨"); spark.dataset.hintKey = "hint.aiEmblem";
    spark.addEventListener("click", () => { const b = $("task-emblem"); if (b) b.click(); }); // delegate to the copilot ✨ flow
    const master = D.el("button", "master-save", D.t("profiles.masterSave"));
    master.dataset.hintKey = "hint.masterSave"; master.addEventListener("click", onMasterSave);
    head.append(spark, master); card.appendChild(head);
    card.appendChild(buildDrawer("profiles.description", "hint.profileDescription",
      "profiles.descPlaceholder", "description", key, profile));
    const notesWrap = buildDrawer("profiles.notes", "hint.profileNotes", "profiles.notesPlaceholder", "notes", key, profile);
    buildAiNotesRow(notesWrap); card.appendChild(notesWrap);
  }
  /** ★ Master Save: persist profile metadata AND one Comprehensive slice in a click. */
  async function onMasterSave() {
    const name = ($("cp-name") || { value: "" }).value.trim();
    if (name === "") { D.setStatus($("checkpoint-status"), D.t("checkpoints.needName"), true); return; }
    const project = cardProject || ($("cp-project") ? $("cp-project").value.trim() : "") || D.t("profiles.none");
    const tas = [...$("trunc-profile-card").querySelectorAll("textarea")]; const notes = tas[1] ? tas[1].value : "";
    const settings = await D.getJson(D.SETTINGS_KEY, {});
    await saveProfile(project, { description: redactNote(tas[0] ? tas[0].value : ""), notes: redactNote(notes) });
    const cp = globalThis.TruncadorCheckpoints.fromForm(name); // redacted form snapshot
    await globalThis.TruncadorCheckpoints.persist(buildMasterSlice(cp, { notes }, settings));
    const DS = globalThis.TruncadorDeepSave;
    if (DS) DS.saveDeepSave({ goal: name, doneCriteria: [cp.gotchas], nextAction: cp.added }, D).catch(() => {});
    for (const id of ["cp-name", "cp-project", "cp-added", "cp-changed", "cp-gotchas", "cp-note"]) { const n = $(id); if (n) n.value = ""; }
    D.setStatus($("checkpoint-status"), D.t("profiles.masterSaved")); globalThis.TruncadorCheckpoints.render();
  }

  // --- One-time DOM insertion: cp-note input, filter strip, profile card -----------
  function ensureChrome() {
    const list = $("checkpoint-list"); if (!list || $("trunc-profile-card")) return;
    const section = list.closest("section") || document.body; const saveRow = $("save-checkpoint").closest(".row");
    const label = D.el("label", "visually-hidden", D.t("slices.sliceNoteLabel")); label.htmlFor = "cp-note";
    const note = D.el("input"); note.type = "text";
    note.id = "cp-note"; note.placeholder = D.t("slices.notePlaceholder");
    note.dataset.hintKey = "hint.sliceNoteInput"; saveRow.before(label, note);
    const filters = D.el("div", "slice-filters"); filters.id = "slice-filters";
    list.before(filters); const card = D.el("div", "profile-card");
    card.id = "trunc-profile-card"; (section.querySelector(".cp-toolbar") || list).before(card);
  }
  function renderFilters() {
    const wrap = $("slice-filters"); if (!wrap) return;
    wrap.textContent = "";
    for (const mode of SLICE_FILTERS) {
      const key = mode === "all" ? "slices.filterAll" : mode === "comprehensive" ? "slices.filterComprehensive" : "slices.filterNoted";
      const pill = D.el("button", "project-pill slice-filter" + (sliceFilter === mode ? " active" : ""), D.t(key));
      pill.dataset.hintKey = "hint.sliceFilter";
      pill.addEventListener("click", () => { sliceFilter = mode; if (H && H.onSliceFilterChange) H.onSliceFilterChange(); });
      wrap.appendChild(pill);
    }
  }

  // --- Slice groups: badges + note drawer + hover preview + inline editor ----------
  const authorPrefix = (cp) => (cp.noteAuthor === "auto" ? "🤖 " : cp.noteAuthor === "user" ? "✍️ " : "");
  function buildNoteDrawer(cp) { // indented sub-drawer toggled by 📝 Note ▾
    const box = D.el("div", "note-drawer");
    box.appendChild(D.el("span", "note-text", `${authorPrefix(cp)}${cp.note || D.t("slices.noteEmpty")}`)); return box;
  }
  function buildNoteEditor(cp, ctx) { // ✏️ inline editor appended inside the slice group
    const box = D.el("div", "note-editor");
    const ta = D.el("textarea");
    ta.rows = 2; ta.value = cp.note || "";
    ta.placeholder = D.t("slices.notePlaceholder");
    const save = D.el("button", null, D.t("slices.noteSave")); const cancel = D.el("button", null, D.t("slices.noteCancel"));
    save.addEventListener("click", () => ctx.onSaveNote(cp.id, ta.value)); cancel.addEventListener("click", () => box.remove());
    const row = D.el("div", "row"); row.append(save, cancel);
    box.append(ta, row); return box;
  }
  function hidePreview() { // remove any hover preview cards across the list
    const list = $("checkpoint-list"); if (list) for (const node of [...list.querySelectorAll(".note-preview")]) node.remove();
  }
  function showPreview(item, cp) { // hover 📝 shows the note in a floating hint card
    const note = String((cp && cp.note) || "").trim();
    hidePreview(); if (note !== "") item.appendChild(D.el("div", "note-preview", `${authorPrefix(cp)}${note}`));
  }
  function renderSlice(cp, ctx) {
    const item = D.el("li", "slice-group" + (ctx.selected ? " selected" : ""));
    const head = D.el("div", "sg-head"); const main = D.el("div", "sg-main");
    const project = String(cp.project || "").trim();
    main.appendChild(D.el("div", "cp-title", cp.name || "(unnamed)"));
    main.appendChild(D.el("div", "cp-meta", `${new Date(cp.createdAt).toLocaleString()}${project ? ` · ${project}` : ""}`));
    main.addEventListener("click", ctx.onSelect); head.appendChild(main);
    const kind = sliceKind(cp);
    head.appendChild(D.el("span", `badge ${kind}`, D.t(kind === "comprehensive" ? "slices.badgeComprehensive" : "slices.badgeNormal")));
    if (cp.master) head.appendChild(D.el("span", "badge master", D.t("slices.masterTag")));
    const noteBtn = D.el("button", "sg-note-toggle", D.t("slices.noteToggle"));
    noteBtn.dataset.hintKey = "hint.noteToggle"; noteBtn.addEventListener("mouseenter", () => showPreview(item, cp));
    noteBtn.addEventListener("mouseleave", hidePreview); const editBtn = D.el("button", "sg-note-edit", D.t("slices.noteEdit"));
    editBtn.dataset.hintKey = "hint.noteEdit"; head.append(noteBtn, editBtn);
    const pin = D.el("button", "cp-pin" + (cp.pinned ? " pinned" : ""), cp.pinned ? "📌" : "📍");
    pin.title = D.t("checkpoints.pin"); pin.dataset.hintKey = "hint.cpPin";
    pin.addEventListener("click", ctx.onPin);
    const del = D.el("button", "cp-delete", "✕"); del.title = D.t("checkpoints.delete");
    del.dataset.hintKey = "hint.cpDelete"; del.addEventListener("click", ctx.onDelete);
    head.append(pin, del); const drawer = buildNoteDrawer(cp);
    drawer.hidden = !openNotes.has(cp.id);
    noteBtn.addEventListener("click", () => {
      if (openNotes.has(cp.id)) openNotes.delete(cp.id); else openNotes.add(cp.id);
      drawer.hidden = !drawer.hidden;
    });
    editBtn.addEventListener("click", () => {
      const old = item.querySelector(".note-editor"); if (old) { old.remove(); } else { item.appendChild(buildNoteEditor(cp, ctx)); }
    });
    item.append(head, drawer); return item;
  }

  // --- Init / exports ---------------------------------------------------------------
  function init(deps, hooks) {
    D = deps; H = hooks || {};
    const cs = globalThis.chrome && globalThis.chrome.storage; // re-render the card when ✨ saves a new emblem
    if (cs && cs.onChanged) cs.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[EMBLEM_KEY] && cardProject !== undefined) { const k = cardProject; cardProject = undefined; renderProfileCard(k); }
    });
  }
  globalThis.TruncadorProfiles = {
    PROFILES_KEY, SLICE_FILTERS, init,
    profileId, sliceKind, filterSlices, mergeNote, autoSliceNote, withAutoNote, // pure test seams
    parseCheckpointNote, projectNoteBlock, upsertProfile, redactNote, buildMasterSlice,
    getProfiles, getProfile, saveProfile, ensureChrome, renderProfileCard, renderFilters, renderSlice,
    getSliceFilter: () => sliceFilter,
    resetUi() { openNotes.clear(); sliceFilter = "all"; cardProject = undefined; },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.TruncadorProfiles;
})();
