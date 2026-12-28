/**
 * Truncador — 👑 Grand Ledger (extension/grand-ledger.js)
 * v0.4.5-dev Pass 1: hierarchical checkpoint merger. Reads the same
 * `truncador.checkpoints` storage key popup-checkpoints.js owns and folds every
 * checkpoint into a two-level tree: project → pinned-first entries, plus a de-duplicated
 * roll-up of +added / ~changed / !gotchas lines per project. The merge and the plain-text
 * rendering are pure seams exported for Node tests; the UI renders with createElement /
 * textContent only — never innerHTML. Zero npm dependencies.
 */

"use strict";

(() => {
  const CHECKPOINTS_KEY = "truncador.checkpoints"; // shared with popup-checkpoints.js
  const MAX_LEDGER_PROJECTS = 24; // bound the rendered tree; overflow is reported, never dropped silently
  const CATEGORIES = ["added", "changed", "gotchas"];
  let D = null; // deps injected by popup-pro.js init: $, on, t, setStatus, copyText, getJson
  const $ = (id) => document.getElementById(id); // same helper popup.js injects as D.$

  const normProject = (c) => String((c && c.project) || "").trim() || "(no project)";

  /** Textarea string OR array → trimmed non-empty lines. Pure. */
  function asLines(v) {
    const parts = Array.isArray(v) ? v : String(v == null ? "" : v).split("\n");
    return parts.map((s) => String(s).trim()).filter(Boolean);
  }

  /**
   * Pure hierarchical merge: group by project, pin-first + newest-first inside each
   * project, de-duplicated roll-up per category. @returns {{projects: object[], total: number}}
   */
  function mergeHierarchy(checkpoints) {
    const list = Array.isArray(checkpoints) ? checkpoints.filter((c) => c && typeof c === "object") : [];
    const byProject = new Map();
    for (const c of list) {
      const p = normProject(c);
      if (!byProject.has(p)) byProject.set(p, []);
      byProject.get(p).push(c);
    }
    const projects = [...byProject.entries()].map(([project, cps]) => {
      const entries = [...cps].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
        || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
      const roll = {};
      for (const cat of CATEGORIES) {
        const seen = new Set();
        roll[cat] = [];
        for (const c of entries) {
          for (const line of asLines(c[cat])) {
            const k = line.toLowerCase();
            if (!seen.has(k)) { seen.add(k); roll[cat].push(line); }
          }
        }
      }
      return { project, count: entries.length, pinned: entries.filter((c) => c.pinned).length, latest: String(entries[0].createdAt || ""), entries, roll };
    }).sort((a, b) => a.project.localeCompare(b.project));
    return { projects: projects.slice(0, MAX_LEDGER_PROJECTS), total: list.length };
  }

  /** Plain-text ledger for clipboard handoff. Pure. */
  function renderLedgerText(tree) {
    const lines = [`👑 GRAND LEDGER — ${tree.total} checkpoint(s) / ${tree.projects.length} project(s)`];
    for (const p of tree.projects) {
      lines.push(`▸ ${p.project} (${p.count}, pinned ${p.pinned}${p.latest ? `, latest ${p.latest}` : ""})`);
      for (const cat of CATEGORIES) {
        const mark = cat === "added" ? "+" : cat === "changed" ? "~" : "!";
        for (const line of p.roll[cat]) lines.push(`  ${mark} ${line}`);
      }
      for (const c of p.entries) lines.push(`  • [${c.depth || "standard"}] ${c.name || "(untitled)"}${c.pinned ? " 📌" : ""}`);
    }
    return lines.join("\n");
  }

  /** Render the tree into #ledger-tree (createElement/textContent only). */
  function renderTree(tree) {
    const wrap = $("ledger-tree");
    if (!wrap) return;
    wrap.textContent = ""; // safe clear, no innerHTML
    for (const p of tree.projects) {
      const li = document.createElement("li");
      li.className = "checkpoint-item";
      const head = document.createElement("strong");
      head.textContent = `▸ ${p.project} (${p.count}${p.pinned ? `, 📌${p.pinned}` : ""})`;
      li.appendChild(head);
      for (const cat of CATEGORIES) {
        for (const line of p.roll[cat]) {
          const row = document.createElement("span");
          row.className = "ledger-line";
          const mark = cat === "added" ? "+" : cat === "changed" ? "~" : "!";
          row.textContent = `${mark} ${line}`;
          li.appendChild(row);
        }
      }
      wrap.appendChild(li);
    }
  }

  async function loadTree() {
    const all = await D.getJson(CHECKPOINTS_KEY, []);
    const list = Array.isArray(all) ? all : [];
    // Active-project scope: when a Checkpoints project pill is selected (not All
    // Projects), Merge All Checkpoints folds only that project. Pill labels use
    // popup-checkpoints' "(none)" bucket for blank projects, so match on that.
    const active = globalThis.TruncadorCheckpoints && globalThis.TruncadorCheckpoints.getActiveProject
      ? globalThis.TruncadorCheckpoints.getActiveProject() : null;
    if (!active) return mergeHierarchy(list);
    return mergeHierarchy(list.filter((c) => (String((c && c.project) || "").trim() || "(none)") === active));
  }

  function init(deps) {
    D = deps;
    D.on("ledger-merge", "click", async () => {
      const tree = await loadTree();
      renderTree(tree);
      D.setStatus($("ledger-status"), tree.total
        ? D.t("ledger.merged", { count: tree.total, projects: tree.projects.length })
        : D.t("ledger.empty"));
    });
    D.on("ledger-copy", "click", async () => {
      const tree = await loadTree();
      if (!tree.total) { D.setStatus($("ledger-status"), D.t("ledger.empty")); return; }
      const ok = await D.copyText(renderLedgerText(tree));
      D.setStatus($("ledger-status"), ok ? D.t("draft.copied") : D.t("site.denied"), !ok);
    });
  }

  // Test seam + popup-pro.js wiring point.
  globalThis.TruncadorGrandLedger = { CHECKPOINTS_KEY, MAX_LEDGER_PROJECTS, asLines, mergeHierarchy, renderLedgerText, init };
})();
