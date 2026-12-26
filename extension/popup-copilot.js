/**
 * Truncador — Cloud Architect Co-Pilot (popup-copilot.js) v0.2.3 Pass 4.
 * Pure helpers + self-booting UI: live model pill, Free/Paid/Local tier rules,
 * strict SVG emblem sanitizer (injected DOMParser), modular 1-task confirmation sheet.
 */

"use strict";

(() => {
  const HALTED_KEY = "truncador_halted"; const MODEL_KEY = "truncador_model";
  const TIER_KEY = "truncador_copilot_tier"; const EMBLEM_KEY = "truncador_emblems";
  const TASK_IDS = ["emblem", "summarize", "blueprint", "bughunt", "tune"];
  const TIER_RULES = {
    free: { turns: 10, strictAnon: true, tokenBudget: 6000, redactTier: "cloud" },
    paid: { turns: 25, strictAnon: true, tokenBudget: 14000, redactTier: "cloud" },
    local: { turns: null, strictAnon: false, tokenBudget: null, redactTier: "local" },
  };

  // --- Pure helpers (unit-tested in Node; no DOM/storage access) -----------------
  const tierRules = (tier) => TIER_RULES[tier] || TIER_RULES.free;
  const modelPillText = (model, halted) => (halted || !model ? "⚪ No model in use" : `🟢 ${model} live`);

  function nameHash(s) { // deterministic FNV-ish hash over code points
    let h = 7; for (const ch of String(s || "")) h = (h * 31 + ch.codePointAt(0)) >>> 0; return h;
  }
  function monogram(name) {
    const words = String(name || "").trim().split(/\s+/).filter(Boolean);
    return words.length ? words.slice(0, 2).map((w) => w[0].toUpperCase()).join("") : "TD";
  }
  const EMBLEM_COLORS = ["#7c5cff", "#2dd4bf", "#f59e0b", "#ef4444", "#38bdf8", "#a3e635"];
  function emblemSvg(name) { // deterministic local emblem — no network round-trip
    const h = nameHash(name); const [c1, c2] = [EMBLEM_COLORS[h % 6], EMBLEM_COLORS[(h >> 3) % 6]];
    const [r, cx, cy] = [8 + (h % 9), 16 + ((h >> 5) % 17), 14 + ((h >> 8) % 21)];
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48">'
      + `<rect width="48" height="48" rx="10" fill="${c2}"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="${c1}" opacity="0.9"/>`
      + `<path d="M6 40 L${12 + (h % 24)} ${28 + (h % 12)} L42 40 Z" fill="${c1}"/></svg>`;
  }

  const SVG_BLOCK = new Set(["script", "foreignobject", "use", "iframe", "embed", "object", "animate", "set", "handler"]);
  const URL_ATTRS = new Set(["href", "src", "xlink:href"]);
  function sanitizeSvg(svgText, parser) { // strict: image/svg+xml; strip <script>, on* attrs, external URLs
    if (typeof svgText !== "string" || !parser || typeof parser.parseFromString !== "function") return { ok: false, reason: "bad-input" };
    let doc = null; try { doc = parser.parseFromString(svgText, "image/svg+xml"); } catch (err) { return { ok: false, reason: "parse-error" }; }
    const root = doc && doc.documentElement;
    if (!root || String(root.tagName).toLowerCase() === "parsererror") return { ok: false, reason: "not-svg" };
    for (const node of [...doc.getElementsByTagName("*")]) {
      if (SVG_BLOCK.has(String(node.tagName).toLowerCase()) && node.parentNode) { node.parentNode.removeChild(node); continue; }
      const attrs = []; for (let i = 0; i < node.attributes.length; i += 1) attrs.push(node.attributes[i]);
      for (const a of attrs) {
        const n = String(a.name).toLowerCase(); const v = String(a.value || "");
        if (n.startsWith("on") || (URL_ATTRS.has(n) && /^\s*(https?:|data:)/i.test(v))) node.removeAttribute(a.name);
      }
    }
    return { ok: true, root };
  }

  const TASKS = {
    emblem: { title: "✨ AI Emblem", impact: "Draws a one-of-a-kind badge for your project right on this device.", scope: "Local only — nothing leaves your computer.", revert: "The old badge stays until you generate a new one.",
      questions: ["Which project name should the badge use?", "Calm colors or loud colors?"] },
    summarize: { title: "📝 AI Summarize & Annotate Slice", impact: "Turns your latest slice into a short annotated summary to paste into any AI chat.", scope: "Your text is redacted with the tier below before it is copied.", revert: "Nothing changes on disk — you decide what to paste.",
      questions: ["Which slice should be summarized?", "Keep it terse or detailed?"] },
    blueprint: { title: "🗺️ AI Refactor Blueprint", impact: "Asks the Cloud Architect for a step-by-step refactor plan for your project.", scope: "Only the redacted handoff text is copied — never your files.", revert: "Plans are suggestions; you approve every change.",
      questions: ["What should the refactor improve?", "Any file or module to protect?"] },
    bughunt: { title: "🛡️ AI Bug Hunt", impact: "Asks the Cloud Architect to review your latest notes for likely bugs and edge cases.", scope: "Only redacted notes are copied; secrets stay masked.", revert: "Findings are read-only advice — nothing is edited.",
      questions: ["Where does it hurt most?", "Any recent change that looks suspicious?"] },
    tune: { title: "⚙️ AI Tune Rig", impact: "Asks the Cloud Architect to suggest settings that fit your GPU and budget.", scope: "Hardware hints are redacted before copying.", revert: "Suggestions never auto-apply; you click Apply yourself.",
      questions: ["What GPU are you running?", "What is your token budget?"] },
  };
  const sheetPlan = (taskId) => (TASKS[taskId] ? Object.assign({ taskId }, TASKS[taskId]) : null);

  function buildPrompt(plan, project, tierName, answers) { // beginner-friendly [!AUTO_DECIDE] copy
    const rules = tierRules(tierName);
    const lines = ["[!AUTO_DECIDE] I trust your judgment — when something is unclear, decide for me and keep moving; never stall waiting for more input."];
    lines.push(`Task: ${plan.title} — ${plan.impact}`); if (project) lines.push(`Project: ${project}`);
    (answers || []).forEach((a, i) => { if (String(a).trim() !== "") lines.push(`Answer ${i + 1}: ${String(a).trim()}`); });
    lines.push(rules.strictAnon ? "Privacy: Strict Anonymize ON — secrets are masked before anything leaves this machine."
      : "Privacy: Local tier — everything stays on this device.");
    lines.push(rules.turns == null ? "Budget: local run — no cloud turn limit." : `Budget: ${rules.turns} turns, ~${rules.tokenBudget} tokens.`);
    return lines.join("\n");
  }

  // --- DOM wiring (popup context only) -------------------------------------------
  let env = null, i18n = null, tier = "free", emblems = {}, lastPill = "", sheet = null;
  const t = (key, vars) => (i18n ? i18n.t(key, vars) : key);
  const $ = (id) => document.getElementById(id);
  const setStatus = (msg, isError) => { const n = $("simple-status"); if (n) { n.textContent = msg || ""; n.classList.toggle("error", Boolean(isError)); } };

  function renderPill(model, halted) {
    const pill = $("model-pill"); if (!pill) return;
    const text = modelPillText(model, halted); if (text === lastPill) return;
    lastPill = text; pill.textContent = text;
    pill.className = `autoai-pill ${text.startsWith("🟢") ? "autoai-on" : "autoai-off"}`;
  }
  async function refreshPill() {
    const s = (await env.store.get([MODEL_KEY, HALTED_KEY])) || {}; renderPill(String(s[MODEL_KEY] || ""), Boolean(s[HALTED_KEY]));
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (err) {
      const ta = document.createElement("textarea"); ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(ta);
      ta.select(); let ok = false; try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
      ta.remove(); return ok;
    }
  }
  function redactFor(text) {
    const R = globalThis.TruncadorRedactor;
    if (!R || typeof R.redact !== "function") return text;
    return R.redact(text, { tier: tierRules(tier).redactTier }).redactedText;
  }
  const projectName = () => { const n = $("cp-project"); return n && n.value.trim() ? n.value.trim() : ""; };

  async function saveEmblem(project) {
    const svg = emblemSvg(project); const parsed = sanitizeSvg(svg, new DOMParser());
    if (!parsed.ok) return false;
    emblems[project] = svg; await env.store.set({ [EMBLEM_KEY]: emblems });
    return true;
  }
  function closeSheet() { if (sheet) { sheet.overlay.remove(); sheet = null; } }

  function openSheet(taskId) {
    const plan = sheetPlan(taskId); if (!plan || sheet) return;
    const overlay = document.createElement("div"); overlay.className = "preview-overlay";
    const drawer = document.createElement("div"); drawer.className = "preview-drawer";
    drawer.setAttribute("role", "dialog"); drawer.setAttribute("aria-modal", "true");
    const head = document.createElement("div"); head.className = "preview-head";
    const h2 = document.createElement("h2"); h2.textContent = plan.title;
    const close = Object.assign(document.createElement("button"), { className: "cp-delete", textContent: "✕" });
    close.dataset.hintKey = "hint.previewClose"; close.addEventListener("click", closeSheet);
    head.append(h2, close); drawer.appendChild(head);
    for (const line of [plan.impact, plan.scope, plan.revert]) {
      const p = Object.assign(document.createElement("p"), { className: "hint", textContent: line }); drawer.appendChild(p);
    }
    const qBox = Object.assign(document.createElement("div"), { hidden: true });
    for (const q of plan.questions) {
      const p = Object.assign(document.createElement("p"), { className: "hint", textContent: q });
      qBox.append(p, document.createElement("input"));
    }
    drawer.appendChild(qBox);
    const row = document.createElement("div"); row.className = "row";
    const run = document.createElement("button"); run.className = "primary";
    run.textContent = t("copilot.runOnce"); run.dataset.hintKey = "hint.copilotRun";
    const ask = document.createElement("button"); ask.dataset.hintKey = "hint.copilotAsk";
    row.append(run, ask); drawer.appendChild(row);
    overlay.appendChild(drawer); overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSheet(); });
    document.body.appendChild(overlay); sheet = { overlay, taskId };
    run.addEventListener("click", () => runTask(plan, [...qBox.querySelectorAll("input")].map((i) => i.value)));
    ask.textContent = t("copilot.askFirst"); ask.addEventListener("click", () => { qBox.hidden = false; });
  }

  async function runTask(plan, answers) {
    const project = projectName(); const emblemRun = plan.taskId === "emblem";
    const ok = emblemRun ? await saveEmblem(project || "Truncador") : await copyText(redactFor(buildPrompt(plan, project, tier, answers)));
    closeSheet(); setStatus(ok ? t(emblemRun ? "copilot.emblemSaved" : "copilot.copied") : t("copilot.copyFailed"), !ok);
  }

  async function boot(deps = {}) {
    env = Object.assign({ store: globalThis.chrome && globalThis.chrome.storage.local }, deps);
    try { i18n = globalThis.TruncadorI18n ? await TruncadorI18n.init(deps.i18nLoad) : null; }
    catch (err) { i18n = null; } // labels fall back to raw keys; the sheet still works
    const s = (await env.store.get([TIER_KEY, EMBLEM_KEY])) || {};
    tier = TIER_RULES[s[TIER_KEY]] ? s[TIER_KEY] : "free"; emblems = s[EMBLEM_KEY] || {};
    const sel = $("copilot-tier");
    if (sel) { sel.value = tier; sel.addEventListener("change", () => { tier = sel.value; env.store.set({ [TIER_KEY]: tier }); }); }
    for (const id of TASK_IDS) { const b = $(`task-${id}`); if (b) b.addEventListener("click", () => openSheet(id)); }
    refreshPill();
    if (env.store.onChanged) env.store.onChanged.addListener((changes, area) => {
      if (area === "local" && (changes[MODEL_KEY] || changes[HALTED_KEY])) refreshPill();
    });
  }

  const api = { HALTED_KEY, MODEL_KEY, TIER_KEY, EMBLEM_KEY, TASK_IDS, TIER_RULES, TASKS,
    tierRules, modelPillText, nameHash, monogram, emblemSvg, sanitizeSvg, sheetPlan, buildPrompt, copyText, boot };
  globalThis.TruncadorCopilot = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  // Popup context: self-boot once the DOM is parsed (script sits mid-<body>, controls above).
  if (typeof document !== "undefined" && document.getElementById && document.getElementById("copilot-tier")) boot().catch(() => {});
})();
