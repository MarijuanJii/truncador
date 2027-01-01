# Changelog

All notable releases of Truncador, from the first public tag (v0.2.3) through
the current release (v0.7.2). Version numbers move in lockstep across every
versioned file (`npm run bump -- <semver>`), and `node scripts/audit.mjs`
re-checks the lockstep on every release.

## v0.7.2 — BREAKIT sandboxed adversarial audit (current)

- **`[!BREAKIT: mode=sandboxed]` wire directive** — canonical colon tag in
  `protocol.js` (`formatBreakit` / `parseBreakit`). The 🧨 *BREAKIT Sandbox
  Audit* pipeline macro auto-attaches it with Adversarial/Exhaustive axes.
- **Sandboxed attack planner** — `runner/breakit-planner.mjs`: `detectStack()`
  maps marker files to engine ids, `buildAttackPlan()` emits stack-aware
  surfaces (realm separation, secret scan, sandbox config, network probe,
  input fuzz) with explicit skip reasons, and `runBreakit()` probes only
  inside a `--network=none` Podman/Docker container (`SANDBOX_MODES =
  ["sandboxed"]`, fail-closed on any other mode), falling back to a host
  static scan. Zero live network calls, fake keys only, no workspace writes;
  findings lock into `tests/breakit.test.*`.
- **`POST /deck/breakit/plan`** — HMAC-signed deck route returning the plan
  plus supported modes; audited via `audit.append`.
- **Game/modding ecosystem detection** — `gamedev-gate.mjs` now recognises
  Roblox, s&box, Minecraft, Project Zomboid, RimWorld, Factorio, Terraria,
  WoW AddOns and Garry's Mod (root + nested marker scan), plus a
  `checkRealmSeparation()` gate flagging server-API use in client containers
  (`StarterPlayerScripts` etc.) and `sv_`/`cl_` prefix mismatches.
- **`[!API_REF]` signature indexer** — `runner/api-index.mjs` extracts class /
  function / event signatures from local `.d.ts`, `.lua`/`.luau` and `.cs`
  stubs into a ≤400-token block; exposed as `POST /project/api-index`
  (read-only, no network).

## v0.7.1 — Human-audit micro-pass slicer

- **`[!MICRO_PASS]` wire directive** — canonical colon tag in `protocol.js`
  (`formatMicroPass` / `parseMicroPass`, bare or `max_lines=`/`max_files=`
  params). The Safe Modular Refactor pipeline macro auto-attaches
  `[!MICRO_PASS: max_lines=400, max_files=4]` and its handoff plan slices
  multi-file work into numbered Pass 1/N micro-steps of ≤3 deliverables each.
- **Diff-budget sentinel** — `checkDiffBudget()` in `runner/sentinel-gate.mjs`
  compares a critique against `TRUNCADOR_MAX_DIFF_LINES` (default 400; `0`
  disables) and `TRUNCADOR_MAX_DIFF_FILES` (default 5). Over-budget diffs draw
  a structured `DIFF_BUDGET_EXCEEDED` warning with exact added/deleted counts,
  file count, recommended pass count, and a `[!MICRO_PASS]` split plan; it is
  emitted by `/deck/diff/critique` alongside the critique.
- **Human-Audit Intent Summary** — every critiqued file gets one plain-English
  line (net direction + what to check), derived from diff metadata only.

## v0.7.0 — Meta-Harness repositioning & security hardening

- Honest **Meta-Harness & Context Compressor** positioning: Truncador sits on
  top of whatever AI harness you drive (OpenCode, Claude Code, Pi, Ollama &
  llama.cpp) and adds role-based local & LAN node routing.
- **Operator-Locked Model Policy** — `~/.config/truncador/model-policy.json`
  (mode 0600): pin or exclude models per role with `strictPin` fail-closed;
  AI sessions get `403 POLICY_LOCKED`, only human-signed POSTs mutate the
  policy, and every change alerts the Notification Bay. Node routing filters
  every probe against the policy, so a locked fleet never serves a banned model.
- **Invisible Unicode & BiDi stripper** — zero-width, bidi-override (`U+202A–
  U+202E`, `U+2066–U+2069`) and tag characters are stripped before any text
  reaches an AI: at ingestion and at every checkpoint boundary. Audit gate 14
  fails the build if any literal invisible character lands in the repo.
- **Execution-trace FAIL receipts** — Sentinel failures carry the exit code
  and a redacted `file:line` trace with anti/fix patterns, recalled against
  learned potential patterns (`recallTrace`).
- **Skeptic diff critic** — `/deck/diff/critique` strips builder excuses from
  raw diffs and returns a deterministic verdict (`REAL_DIFF`,
  `REAL_DIFF_WITH_EXCUSES`, `NO_CHANGES`).
- **Session turn cap** — `TRUNCADOR_SESSION_MAX_TURNS` (default 40) ends
  runaway AI sessions deterministically; `list()` reports live turn counts.
- **Universal VRAM presets** — brand-free tiers (6GB–8GB / 12GB / 16GB–24GB+)
  replace per-brand presets; legacy stored keys resolve seamlessly. `tune.mjs`
  maps VRAM to universal tiers and auto-sizes the KV cache for your RAM
  (`--cache-type-k q8_0` below 48 GiB).
- **Pipeline macros** — one-click *Safe Modular Refactor*, *Bug Hunt +
  Regression Test* and *Game-Dev 60-FPS Check* step configs in Pro → Presets.
- **Clear-Antibody route** — HMAC-gated `POST /deck/antibody/clear` plus a
  popup button to wipe learned immune memory.
- Docs showcase in 10 languages, dual Chrome Web Store + Firefox Add-ons
  badges, and this changelog extracted from the README history section.

## v0.6.x — Cockpit, memory & hardening

- **v0.6.3** — one-click Start/Stop runner via a native messaging host;
  `/deck` StreamSync lounge (flush flex-column stage, clamped iframe);
  topology node pill wrapping and lounge collapse fixes.
- **v0.6.2** *(positioning at the time: "Agent Harness")* — `/deck` cockpit
  i18n in 10 languages, 🔔 Notification Bay, Bridge & Runner header pills,
  private-only mesh hardening (Instant Kill-Switch, Tailscale-only access,
  trusted-friends pooling).
- **v0.6.1** — hardware-aware `max_parallel` cap, `subagent_checklist`
  RETRY_REQUIRED rule, top-level Deck tab, Prompt Draft Vault Clear Draft
  button, 401-key locale lockstep.
- **v0.6.0** — Monotonic Capability Envelopes, fence-free `[!STAGE_HANDOFF]` +
  Raw Handoff Vault, output guards + `[!API_LOCK]`, unbounded Architect
  archive with contrastive top-2 distillation & signed cartridge export,
  crash-resume journal, multi-tab cloud routing, Selector Doctor, `/arena`
  benchmarker, `/project/scan` + `/doctor/repair`, `invite --stream`.

## v0.5.0 — Web Cockpit & quorum QA

- Web Cockpit PWA (`/deck`), persistent TOFU pins, Discord auto-ducking.
- 2-of-2 Quorum Gate, Graduated Cloud Rescue (Local → Cloud → Human),
  Adaptive Shift Mode (`[!SHIFT_ROLE]`), signed Skill Cartridges,
  `npm run setup`.

## v0.4.x — Tuner, invites & game dev

- **v0.4.5** — Voice Co-Director (`[!SAY]` / `[!ASK_VOICE]`), 👑 Grand Ledger
  checkpoint merger, Self-Healing Antibody immune memory, UCB1 bandit
  routing, `[!LEASE]` teammate leases and the Sentinel PASS timelapse ledger.
- **v0.4.0** — Hardware tuner (`tune.mjs`), ZK invite tokens (`invite.mjs`),
  zero-git project bootstrapper, Game Dev preset + lint gate, and Pass 2C
  hardening: hash-chained audit log, TOFU pinning, probe caps, CSP gates.

## v0.3.x — Multi-node cluster

- **v0.3.1** — popup attribution footer, Alt+Shift+K halt/resume fallback,
  fixed ▶ Start Runner clipboard command.
- **v0.3.0** — Multi-node cluster registry with 🔒 Locked / 🔄 Dynamic role
  routing; rootless `--network=none` Saboteur sandbox; Observer visual probe;
  `doctor.mjs` + `bump-version.mjs`.

## v0.2.3 — First public release

- Away Mode: cwd-locked stdin adapters, Auto-KV Reset, Diff-Hash Loop
  Breaker, Atomic WIP Commits, Pause & Shelve → Resume, VRAM Yield, approvals.
