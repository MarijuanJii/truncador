/**
 * Truncador — popup logic (popup.js)
 *
 * Zero dependencies. All DOM updates use createElement/textContent —
 * never innerHTML on untrusted strings. Everything persists in
 * chrome.storage.local and is secret-redacted before saving or export.
 */

"use strict";

(() => {
  const PROFILE_KEY = "truncador.profile";
  const CHECKPOINTS_KEY = "truncador.checkpoints";
  const LAST_GRAB_KEY = "truncador:lastGrab";
  const MAX_CHECKPOINTS = 500;
  const BACKUP_VERSION = 1;

  const $ = (id) => document.getElementById(id);

  // --- Tiny helpers -----------------------------------------------------------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function setStatus(node, message, isError) {
    node.textContent = message || "";
    node.classList.toggle("error", Boolean(isError));
    if (message) {
      clearTimeout(node._timer);
      node._timer = setTimeout(() => {
        node.textContent = "";
      }, 4000);
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      // Fallback for restricted contexts.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      ta.remove();
      return ok;
    }
  }

  // --- Storage ------------------------------------------------------------------

  async function getProfile() {
    const data = await chrome.storage.local.get(PROFILE_KEY);
    return data[PROFILE_KEY] || null;
  }

  async function getCheckpoints() {
    const data = await chrome.storage.local.get(CHECKPOINTS_KEY);
    return Array.isArray(data[CHECKPOINTS_KEY]) ? data[CHECKPOINTS_KEY] : [];
  }

  // --- Tabs ---------------------------------------------------------------------

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((b) => {
        b.classList.toggle("active", b === btn);
        b.setAttribute("aria-selected", b === btn ? "true" : "false");
      });
      document.querySelectorAll(".panel").forEach((p) => {
        p.classList.toggle("active", p.id === `tab-${btn.dataset.tab}`);
      });
    });
  });

  // --- Profile ------------------------------------------------------------------

  const PROFILE_FIELDS = [
    ["profile-os", "os"],
    ["profile-shell", "shell"],
    ["profile-hardware", "hardware"],
    ["profile-aistack", "aiStack"],
    ["profile-rules", "securityRules"],
  ];

  async function loadProfile() {
    const profile = await getProfile();
    if (!profile) return;
    for (const [id, key] of PROFILE_FIELDS) {
      $(id).value = profile[key] || "";
    }
    $("profile-architect-mode").checked = Boolean(profile.architectMode);
  }

  $("save-profile").addEventListener("click", async () => {
    const profile = {
      os: $("profile-os").value.trim(),
      shell: $("profile-shell").value.trim(),
      hardware: $("profile-hardware").value.trim(),
      aiStack: $("profile-aistack").value.trim(),
      securityRules: $("profile-rules").value.trim(),
      architectMode: $("profile-architect-mode").checked,
      updatedAt: Date.now(),
    };
    // Redact secrets before saving.
    const safe = TruncadorRedactor.redactDeep(profile);
    await chrome.storage.local.set({ [PROFILE_KEY]: safe });
    setStatus($("profile-status"), "Profile saved (secrets redacted).");
  });

  // --- Checkpoints ---------------------------------------------------------------

  let selectedCheckpointId = null;
  let searchQuery = "";

  function depthLabel(depth) {
    return depth === "deep" ? "Deep" : depth === "compact" ? "Compact" : "Standard";
  }

  function formatDate(ts) {
    try {
      return new Date(ts).toLocaleString();
    } catch (err) {
      return "";
    }
  }

  function renderCheckpoints() {
    const list = $("checkpoint-list");
    list.textContent = ""; // safe clear, no innerHTML

    getCheckpoints().then((all) => {
      const q = searchQuery.toLowerCase();
      const filtered = q
        ? all.filter((cp) =>
            [cp.name, cp.added, cp.changed, cp.gotchas]
              .join("\n")
              .toLowerCase()
              .includes(q),
          )
        : all;

      $("cp-count").textContent = `(${filtered.length}/${all.length}, max ${MAX_CHECKPOINTS})`;

      if (filtered.length === 0) {
        list.appendChild(el("li", "empty-note", q ? "No checkpoints match the filter." : "No checkpoints yet — save your first one above."));
        return;
      }

      // Newest first.
      const sorted = [...filtered].sort((a, b) => b.createdAt - a.createdAt);
      for (const cp of sorted) {
        const item = el("li", "checkpoint-item" + (cp.id === selectedCheckpointId ? " selected" : ""));

        const main = el("div", "cp-main");
        main.appendChild(el("div", "cp-title", cp.name || "(unnamed)"));
        main.appendChild(
          el("div", "cp-meta", `${depthLabel(cp.depth)} · ${formatDate(cp.createdAt)}`),
        );
        main.addEventListener("click", () => {
          selectedCheckpointId = cp.id;
          renderCheckpoints();
        });

        const badge = el("span", `depth-badge ${cp.depth}`, depthLabel(cp.depth));
        const del = el("button", "cp-delete", "✕");
        del.title = "Delete checkpoint";
        del.addEventListener("click", async () => {
          const all = await getCheckpoints();
          await chrome.storage.local.set({
            [CHECKPOINTS_KEY]: all.filter((c) => c.id !== cp.id),
          });
          if (selectedCheckpointId === cp.id) selectedCheckpointId = null;
          renderCheckpoints();
        });

        item.appendChild(main);
        item.appendChild(badge);
        item.appendChild(del);
        list.appendChild(item);
      }
    });
  }

  $("cp-search").addEventListener("input", (e) => {
    searchQuery = e.target.value.trim();
    renderCheckpoints();
  });

  $("save-checkpoint").addEventListener("click", async () => {
    const name = $("cp-name").value.trim();
    if (!name) {
      setStatus($("checkpoint-status"), "Give the checkpoint a name first.", true);
      return;
    }

    // Redact free-text fields before saving.
    const cp = TruncadorRedactor.redactDeep({
      id: `cp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      depth: $("cp-depth").value,
      added: $("cp-added").value.trim(),
      changed: $("cp-changed").value.trim(),
      gotchas: $("cp-gotchas").value.trim(),
      createdAt: Date.now(),
    });

    const all = await getCheckpoints();
    all.push(cp);
    // Enforce the 500-checkpoint cap, dropping the oldest.
    while (all.length > MAX_CHECKPOINTS) all.shift();

    await chrome.storage.local.set({ [CHECKPOINTS_KEY]: all });
    selectedCheckpointId = cp.id;

    $("cp-name").value = "";
    $("cp-added").value = "";
    $("cp-changed").value = "";
    $("cp-gotchas").value = "";
    setStatus($("checkpoint-status"), "Checkpoint saved (secrets redacted).");
    renderCheckpoints();
  });

  // --- Handoff generation ---------------------------------------------------------

  const ARCHITECT_RULES = [
    "3-Strike Escalation: after 3 failed attempts at the same fix, STOP patching. Re-read the exact error and the surrounding code, identify the root cause, and only then try again.",
    "git diff-first: before proposing or applying any change, run `git diff` to inspect the current uncommitted state. Never assume file contents from memory.",
  ];

  function buildGlobalSection(profile) {
    const lines = ["## Global Profile"];
    if (!profile) {
      lines.push("(no profile saved — fill in the Profile tab)");
      return lines.join("\n");
    }
    if (profile.os) lines.push(`- OS: ${profile.os}`);
    if (profile.shell) lines.push(`- Shell: ${profile.shell}`);
    if (profile.hardware) lines.push(`- Hardware: ${profile.hardware}`);
    if (profile.aiStack) lines.push(`- AI stack: ${profile.aiStack}`);
    if (profile.securityRules) {
      lines.push("- Permanent security rules:");
      for (const rule of profile.securityRules.split("\n")) {
        const trimmed = rule.trim();
        if (trimmed) lines.push(`  - ${trimmed}`);
      }
    }
    return lines.join("\n");
  }

  function buildArchitectSection(profile) {
    if (!profile || !profile.architectMode) return null;
    const lines = ["## Architect Mode Rules"];
    for (const rule of ARCHITECT_RULES) lines.push(`- ${rule}`);
    return lines.join("\n");
  }

  function buildCapturePrompt(cp) {
    if (!cp) return null;
    const depth = cp.depth || "standard";
    const lines = [`## Checkpoint: ${cp.name} (${depthLabel(depth)})`];

    // Diff-only delta — always included.
    if (cp.added) {
      lines.push("", "+ Added:");
      for (const l of cp.added.split("\n")) if (l.trim()) lines.push(`  + ${l.trim()}`);
    }
    if (cp.changed) {
      lines.push("", "~ Changed:");
      for (const l of cp.changed.split("\n")) if (l.trim()) lines.push(`  ~ ${l.trim()}`);
    }
    if (cp.gotchas) {
      lines.push("", "! Gotchas:");
      for (const l of cp.gotchas.split("\n")) if (l.trim()) lines.push(`  ! ${l.trim()}`);
    }

    // Deep checkpoints add the full context gap checklist.
    if (depth === "deep") {
      lines.push(
        "",
        "Context Gap Checklist (answer before continuing):",
        "  [ ] Which files are currently open/dirty? (`git status`)",
        "  [ ] What was the last command run and its result?",
        "  [ ] Are there uncommitted changes that matter? (`git diff`)",
        "  [ ] What tests exist for the touched code, and do they pass?",
        "  [ ] Any environment/tooling assumptions (versions, paths, services)?",
        "  [ ] What is the immediate next step from this checkpoint?",
      );
    }

    // Compact checkpoints get a one-line reminder instead of the checklist.
    if (depth === "compact") {
      lines.push("", "(Compact depth — run `git diff` and re-read failing output before acting.)");
    }

    return lines.join("\n");
  }

  async function buildFullHandoff() {
    const profile = await getProfile();
    const checkpoints = await getCheckpoints();
    let cp = checkpoints.find((c) => c.id === selectedCheckpointId);
    if (!cp) {
      // Fall back to the newest checkpoint.
      cp = [...checkpoints].sort((a, b) => b.createdAt - a.createdAt)[0];
    }

    const sections = [buildGlobalSection(profile)];
    const architect = buildArchitectSection(profile);
    if (architect) sections.push(architect);
    const capture = buildCapturePrompt(cp);
    if (capture) sections.push(capture);
    else sections.push("## Checkpoint\n(no checkpoint saved yet — add one above)");

    // Final safety pass: redact anything that slipped through.
    return TruncadorRedactor.redact(sections.join("\n\n"));
  }

  $("copy-handoff").addEventListener("click", async () => {
    const text = await buildFullHandoff();
    const ok = await copyText(text);
    setStatus(
      $("handoff-status"),
      ok ? "Full handoff copied to clipboard." : "Clipboard blocked — grant clipboard permission.",
      !ok,
    );
  });

  // --- Backup ---------------------------------------------------------------------

  $("export-backup").addEventListener("click", async () => {
    const data = await chrome.storage.local.get(null);
    const backup = TruncadorRedactor.redactDeep({
      app: "truncador",
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      data,
    });
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = el("a");
    a.href = url;
    a.download = "truncador-backup.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setStatus($("backup-status"), "Backup exported (secrets redacted).");
  });

  $("import-backup").addEventListener("click", () => $("import-file").click());

  $("import-file").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ""; // allow re-importing the same file
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || parsed.app !== "truncador" || !parsed.data || typeof parsed.data !== "object") {
        throw new Error("not a Truncador backup file");
      }

      // Merge only known Truncador keys, redacting on the way in.
      const incoming = {};
      for (const key of [PROFILE_KEY, CHECKPOINTS_KEY]) {
        if (parsed.data[key] !== undefined) incoming[key] = parsed.data[key];
      }
      const safe = TruncadorRedactor.redactDeep(incoming);

      // Enforce the checkpoint cap on import.
      if (Array.isArray(safe[CHECKPOINTS_KEY])) {
        safe[CHECKPOINTS_KEY] = safe[CHECKPOINTS_KEY].slice(-MAX_CHECKPOINTS);
      }

      await chrome.storage.local.set(safe);
      await loadProfile();
      renderCheckpoints();
      setStatus($("backup-status"), "Backup imported.");
    } catch (err) {
      setStatus($("backup-status"), `Import failed: ${err.message}`, true);
    }
  });

  $("wipe-all").addEventListener("click", async () => {
    if (!window.confirm("Delete ALL Truncador local data (profile + checkpoints)?")) return;
    await chrome.storage.local.remove([PROFILE_KEY, CHECKPOINTS_KEY, LAST_GRAB_KEY]);
    selectedCheckpointId = null;
    await loadProfile();
    renderCheckpoints();
    setStatus($("backup-status"), "All local data wiped.");
  });

  // --- Last-grab hint (from Alt+Shift+C fallback) ----------------------------------

  async function showLastGrabHint() {
    const data = await chrome.storage.local.get(LAST_GRAB_KEY);
    const grab = data[LAST_GRAB_KEY];
    const hint = $("last-grab-hint");
    hint.textContent = "";
    if (!grab || !grab.text) return;

    const link = el("button", "", "Copy last grabbed code block");
    link.style.padding = "2px 8px";
    link.style.fontSize = "11px";
    link.addEventListener("click", async () => {
      const ok = await copyText(grab.text);
      hint.textContent = ok ? "Copied." : "Clipboard blocked.";
    });
    hint.appendChild(document.createTextNode(`Alt+Shift+C fallback ready (${grab.text.length} chars). `));
    hint.appendChild(link);
  }

  // --- Init -------------------------------------------------------------------------

  loadProfile();
  renderCheckpoints();
  showLastGrabHint();
})();
