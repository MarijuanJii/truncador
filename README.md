<p align="center">
  <img src="extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

> 🌐 **English** · [简体中文](docs/README.zh-CN.md) · [繁體中文](docs/README.zh-TW.md) · [Español](docs/README.es.md) · [Русский](docs/README.ru.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Deutsch](docs/README.de.md) · [Français](docs/README.fr.md) · [Português (Brasil)](docs/README.pt-BR.md)

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.2-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.2-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

# Truncador — Meta-Harness & Context Compressor (for OpenCode, Claude Code, Pi, Ollama & llama.cpp)

**v0.7.2** — an honest **meta-harness & context compressor**: Truncador sits on top of
whatever AI harness you already drive and adds **role-based local & LAN node routing**,
deterministic Sentinel QA gating, operator-locked model policy, and redacted checkpoints
that outlive any context window. `/deck` Web Cockpit PWA fully i18n in 10 languages with
Notification Bay and Bridge/Runner pills. Zero runtime npm dependencies.

Truncador survives the death of context windows. It compresses rolling project
state into redacted checkpoints, produces one-click handoffs between a **Cloud
Architect** (the AI planning your work) and a **Local Workhorse** (the model
executing it), and gates every QA step through a local Sentinel referee before any failure receipt is allowed to burn another turn.

Everything stays in `chrome.storage.local` and on `127.0.0.1`. No servers, no telemetry, no dependencies — not even at build time. Available on the **Chrome Web Store** and **Firefox Add-ons**, or load the repo build unpacked (see *Verify & load* below).

## 60-Second Quickstart

1. **Install** — grab v0.7.2 from the Chrome Web Store or Firefox Add-ons badges above,
   or `node scripts/build-chromium.mjs` and load `dist-chromium/` unpacked.
2. **Start the daemon** — `node runner/truncador-runner.mjs` binds `127.0.0.1:4815`
   and prints your `TRUNCADOR_SECRET` (keep it local).
3. **Hand off work** — open the popup, pick your VRAM tier (or run `npm run tune` for an
   exact command), press ▶ Start Runner, and Compact Send your first checkpoint. Any
   harness reading stdin or the clipboard gets redacted, budgeted context from turn one.

## Why Truncador (Meta-Harness) vs. Standard Harnesses

| | Standard harness alone | Truncador on top |
|---|---|---|
| Context-window death | Session restarts; state lost | ≤180/≤1,200-token redacted checkpoints + crash-resume journal outlive any window |
| Secrets in prompts | Whatever the harness redacts | Two-tier local redactor gates everything before it leaves the machine |
| QA honesty | The model grades its own homework | Deterministic Sentinel: exit codes, skeptic diff critique, FAIL receipts with execution traces |
| Hardware fit | One model size fits all | Role-based routing across local + LAN nodes by VRAM tier — locked or dynamic |
| Prompt injection | Untrusted text runs wild | Fence neutralization + invisible-Unicode/BiDi stripper before AI ingestion |
| Model drift | Providers swap models silently | Operator-locked pin/exclude policy; AI-driven mutation gets `403 POLICY_LOCKED` |

## What's new in v0.7.2

- 🧨 **BREAKIT sandboxed adversarial audit** — `[!BREAKIT: mode=sandboxed]` + the 🧨 *BREAKIT Sandbox Audit* macro plan a stack-aware attack surface (realm separation, secret scan, sandbox config, network probe, input fuzz) and run probes only inside `--network=none` Podman/Docker sandboxes (`SANDBOX_MODES = ["sandboxed"]`, fail-closed), falling back to a host static scan; zero workspace writes, findings locked into `tests/breakit.test.*`.
- 🎮 **Ecosystem detection + `[!API_REF]` indexer** — Godot 4 / Unity / Unreal / Bevy / Three.js / Roblox / s&box / Minecraft / Project Zomboid / RimWorld / Factorio / Terraria / WoW / Garry's Mod auto-detection with a realm-separation gate (`sv_`/`cl_`, ServerScriptService vs StarterPlayerScripts); `POST /project/api-index` extracts local `.d.ts` / `.lua` / `.cs` signatures into a ≤400-token `[!API_REF]` block.

## What shipped in v0.7.0–v0.7.1

- 🔒 **Operator-Locked Model Policy** — `~/.config/truncador/model-policy.json` (0600):
  pin or exclude models per role with `strictPin` fail-closed; AI sessions get `403
  POLICY_LOCKED`, only human-signed POSTs mutate, every change alerts the Notification Bay.
- 🕵️ **Invisible Unicode & BiDi Stripper** — zero-width, bidi-override and tag characters
  are stripped before any text reaches an AI (prompt-injection hardening at ingestion and
  at every checkpoint boundary).
- 🧾 **Execution-Trace Receipts + Skeptic Diff Critic** — Sentinel FAIL receipts carry the exit code and a redacted `file:line` trace; `/deck/diff/critique` strips builder excuses, verdicts the raw diff, adds per-file intent lines, and draws a `DIFF_BUDGET_EXCEEDED` warning (`TRUNCADOR_MAX_DIFF_LINES`, default 400) with a `[!MICRO_PASS]` split plan.
- ⏱️ **Session Turn Cap** — `TRUNCADOR_SESSION_MAX_TURNS` (default 40) ends runaway
  sessions deterministically instead of burning tokens forever.
- 🎛️ **Universal VRAM Presets + Pipeline Macros** — brand-free tiers (6–8GB / 12GB /
  16–24GB+) with RAM-aware KV-cache sizing, plus one-click *Safe Modular Refactor*,
  *Bug Hunt + Regression Test*, *Game-Dev 60-FPS Check* and 🧨 *BREAKIT Sandbox Audit* macros in Pro → Presets. v0.7.1 added the `[!MICRO_PASS]` human-audit slicer (Pass 1/N steps, `DIFF_BUDGET_EXCEEDED` sentinel).

Built on the v0.6.x core (`/deck` i18n, Notification Bay, contrastive memory, crash-resume
journal, multi-tab cloud routing): full history in [CHANGELOG.md](CHANGELOG.md).

## Why Most AI Tools Fail on 8GB–16GB Consumer GPUs

You do not need a cloud bill or a 24GB card to run a serious AI workflow. This
rig is a **desktop PC — AMD Ryzen 7 5800X3D + a 12GB GPU — with a spare
GTX 1080 8GB sidecar on the LAN/Tailscale mesh** plus a **free cloud Architect
tier**: strict anonymization keeps secrets home, redacted checkpoints keep
context windows alive, and the local Sentinel keeps small models honest. The
12GB card runs the Workhorse, the 1080 takes Verifier duty; nothing else leaves your network. Truncador's presets are brand-free VRAM tiers (6–8GB / 12GB / 16–24GB+), so any card from a GTX 1060 to an RTX 4090 finds its budget.

## The 6-Role Autonomous Stack

Six role contracts form the operational core — a *role contract* is a directive bundle plus a verification obligation, not a separate process. One physical model can wear several hats across turns; the Sentinel never wears one (it is code, not a prompt). Model pairings per VRAM class: [RECIPES.md](RECIPES.md).

| # | Role | Job | Minimum rig | Recommended |
|---|---|---|---|---|
| 1 | **Architect** | Director / Planner — decomposes work, owns queue order | Local `12GB` `Qwen4-35B-A3B` + SearXNG or free cloud chat | Cloud frontier `Gemini 2.5 Pro` / `Claude` / `GPT-5`, or `70B–235B+` open-weight |
| 2 | **Scout** | Repo mapper & AST/log eyes — maps terrain before anyone edits | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` or `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Code executor — one step at a time inside its budget | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Diff & two-axis `Severity × Intent` security critic | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, or 2-of-2 quorum |
| 5 | **Observer** | Browser DOM scrubbing & `📸 Snap Tab` visual eyes | `0` VRAM — `content.js` heuristic meter | `content.js` + local `1.5B–3B` classifier / `Qwen-VL` |
| 6 | **Sentinel** | Deterministic gate & authoritative `ISO-8601` clock | `0` VRAM, `0` LLM tokens — pure Node.js/extension code | Same — determinism is the feature |

Every session opens with the **3-step pre-flight readiness handshake**: Scout
project/runtime auto-probe → auto-configured `truncador.qa.json` driver match
(Extension / Web / Desktop / CLI) → one-click scoped consent card with the
🛑 Kill Switch (`Alt+Shift+K`) armed. Full spec: [ARCHITECTURE.md](ARCHITECTURE.md) §2.

### 6-Role Interaction Map

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>plan</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>code eyes</i>"]
  S -->|"repo/AST map"| W["<b>Workhorse</b><br/><i>executes</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>two-axis QA</i>"]
  V -->|"verdict"| G["<b>Sentinel</b><br/><i>deterministic gate · X/X barrier</i>"]
  G -->|"PASS / FAIL receipt ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM map + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>reload / click / type drivers</i>"] -->|"DOM state"| O
  W -.->|"UI steps"| H
  H -.->|"Soft-Skip Gate → [!TEST_WALKTHROUGH]"| G
```

### Hands + Eyes: automatic UI self-testing

The **Observer** is the eyes (`content.js` DOM map + `📸 Snap Tab` visual
capture — zero VRAM at minimum); **truncador-runner** is the hands (pluggable
reload/click/type drivers). Together they let Architect and Workhorse verify UI
builds with no human in the loop:

1. **Self-test loop** — Workhorse patches a panel; Observer scrubs the DOM
   before/after while the runner reloads, clicks through the flow, and captures
   console errors. Sentinel diffs the two DOM maps + snapshots; both axes clean
   → PASS, queue advances automatically.
2. **Soft-Skip Gate** — a refactor pops an unexpected modal that blocks the
   harness selector: an *unforeseen* UI harness error, not a product failure.
   The step is marked SKIPPED (no turn burned, no escalation) and appended to a
   final `[!TEST_WALKTHROUGH]` checklist for human eyes at walkthrough time.

## The four core actions (Simple mode)

Simple mode is one screen: **Target AI**, **Checkpoint Depth**, **Project
Scratchpad**, and the handoff buttons. The four workflows that matter live
one tab away in Pro mode but are always one click from Simple:

| Action | Where it lives | What it does |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Picks a VRAM-tier budget (6–8GB = 2,048 tok / 12GB = 4,096 / 16–24GB+ = 8,192 / 🎮 Game Dev = 4,096 / Custom), writes `[!CONSTRAINTS]`, and arms the chunker budget. `[!AUTO_DECIDE]` lets the AI choose the split instead. |
| **Compact Send** | Pro → Checkpoints | Copies a ≤180-token redacted checkpoint — the surgical handoff when the window is nearly full. |
| **Deep Save** | Pro → Checkpoints | Full structured Deep Save schema (≤1,200 tokens, redacted): dirty files, last command, uncommitted diff, test status, next step. |
| **Chunk & Send** | Pro → Bridge / chunker | Splits over-budget payloads into labeled `[CHUNK i/N]` pieces — `manual` (step through) or `auto` (sequenced sends with delay + kill-switch cancel hook). |

## Cheat-sheet

### Wire directives (always English, any UI language)

| Directive | Purpose |
|---|---|
| `[!STEP_CONFIG]` | 3-axis step config: context depth, output budget, tool access — with independent axis locks and closed-enum validation. |
| `[!CRITIQUE: stance=...]` | Co-Design Critic: Supportive Hardening / Balanced Critic / Devil's Advocate attached to every handoff. |
| `[!ROADMAP]` | Roadmap Architect prompt — asks the AI to extend, not just fix. |
| `[!CADENCE:]` | Working Style Card (≤90 tokens): pacing, turn length, check-in rhythm. |
| `[!STATELESS]` | Forces a from-scratch re-read; no reliance on remembered file contents. |
| `[!CONSTRAINTS]` | Hard bounds: token budget, hardware ceiling, forbidden actions — plus `style=extract_not_golf` on every handoff (clean vertical code; no golfed one-liners). |
| `[!AUTO_DECIDE]` | Delegates the split decision to the AI (with `⚡ Pick Recommended` chip). |
| `[!THINKING]` | Reasoning-effort dial: `off / low / med / high / auto`. Closed enum — unknown levels are rejected, never guessed. |
| `[!MICRO_PASS]` | Human-audit budget: `[!MICRO_PASS: max_lines=400, max_files=4]` slices multi-file work into numbered Pass 1/N micro-steps (≤3 deliverables each) so every diff stays small enough to audit by hand. |
| `[!CHECKPOINT]` | Marks a resumable state boundary in the stream. |
| `[!SAY:]` | Voice Co-Director: speaks the enclosed text aloud via local TTS — redacted before it reaches any speaker. |
| `[!ASK_VOICE:]` | Asks a question and listens for one spoken answer via local STT (one-shot). |
| `[!LEASE: files="src/*"]` | Multiplayer file-ownership lease — two teammates can never edit the same scope at once (`409 LEASE_CONFLICT`). |

Command prefix is configurable: `[!` canonical, `::` and `@trunc:` accepted.

### Tiered redaction (`redactor.js`)

- **local** tier (default): OpenAI/GitHub/Google keys, `Bearer` tokens, PEM
  blocks, `api_key=` assignments, home paths — masked before save or export.
- **cloud** tier: adds PII and network identifiers (emails, `.internal` /
  `.lan` / `.corp` hosts) for anything that leaves the machine.

### Hardware presets (universal VRAM tiers)

| Preset | Budget | Use case |
|---|---|---|
| 6GB–8GB VRAM | 2,048 tokens | Older/smaller cards; forces aggressive compaction. |
| 12GB VRAM | 4,096 tokens | Local workhorse + frontier cloud architect. |
| 16GB–24GB+ VRAM | 8,192 tokens | Roomy rigs; deep handoffs without chunking. |
| 🎮 Game Dev | 4,096 tokens | Godot/Unity/Bevy — injects `gamedev=strict` GC + modularity rules into `[!CONSTRAINTS]`. |
| Custom… | 256+ (step 256) | Any rig; feeds the chunker directly. |

Legacy stored keys (`rtx4070ti`, `pascal6gb`) resolve seamlessly to their new tiers.
Pipeline macros in Pro → Presets apply full step configs in one click: *Safe Modular
Refactor* (Architect / Standard / Deep) · *Bug Hunt + Regression Test* (Devil's
Advocate / Adversarial / Exhaustive) · *Game-Dev 60-FPS Check* (Reviewer / Pragmatic_Ship / Standard).

### Session tools

- **📸 Snap Tab** — captures the active tab into a checkpoint draft in one step.
- **Project Pills** — per-project checkpoint scoping with sort (Newest /
  Project A-Z / Pinned); up to 500 checkpoints, all redacted.
- **🛑 Kill Switch** (`Alt+Shift+K`) — halts auto-chunk delivery and flips the
  runner's `TRUNCADOR_KILL` (SIGKILL to every tracked process group).
- **🤖 Auto-AI Orchestrator** — popup bridge toggle that snapshots your latest
  Deep Save, launches a cwd-pinned session on the runner, drives it with slash
  commands (`/new`, `/compact`, `/undo`, `/status`), and reconciles pre/post state.
- **Top Docked AI Override HUD** — persistent banner (never a modal) when an AI
  handoff overrides saved baselines; snapshots, protects locked axes, auto-reverts.

### Local orchestration daemon

`runner/truncador-runner.mjs` binds **127.0.0.1 only** (port 4815):

- HMAC-SHA256 `X-Truncador-Sig` over `${ts}.${method}.${path}.${body}` with a
  ≤60s replay window and `timingSafeEqual` comparison.
- Append-only `audit.jsonl` (rotates at 5 MB; last 50 events in RAM).
- Serialized FIFO mutex, idempotent dispatch via `idempotencyKey`, 20s
  token-stall watchdog, process-group cleanup on kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`): Verifier → Sentinel → Architect per
  QA step. Failures produce a surgical FAIL receipt ≤180 tokens with exit code +
  redacted `file:line` execution trace, redacted through TruncadorRedactor. The same
  `stepId+diffSignature` failing twice consecutively trips **2-Turn Escalation**: the run halts with
  `ESCALATION_REQUIRED` instead of burning a third turn.
- **Session turn cap** — every AI session dies at `TRUNCADOR_SESSION_MAX_TURNS`
  (default 40) turns; `list()` reports live turn counts.

### Private-only security model

- **Instant Kill-Switch** — the runner is a foreground process: `Ctrl+C` closes
  `127.0.0.1:4815`, drops every remote and peer connection, zero background daemons.
- **Private-Only Access** — `/deck` binds loopback and is strictly local. Phone or
  friend access only via a private tailnet: `TRUNCADOR_HOST=$(tailscale ip -4) npm start`
  → `http://<tailscale-ip>:4815/deck`. Never `0.0.0.0`; no public directory, no relay.
- **Trusted-Friends-Only Pooling** — pool GPUs only with trusted peers over a private
  Tailscale/WireGuard tailnet; friends get stateless inference roles (`verifier`,
  `distiller`, `scribe` — zero disk/shell access), code-execution workhorses stay private.
- **Full defense map** — the 12-layer defense-in-depth security matrix lives in
  [SECURITY.md](SECURITY.md).

### Node cluster — role-based local & LAN routing (v0.3.0)

`runner/node-registry.mjs` turns one rig into a fleet view: peers come from
`TRUNCADOR_NODES` (JSON array or comma-separated URLs) or
`~/.config/truncador/nodes.json`, and every node is probed over the wire
(`GET /health` + llama-server `/props` → GPU model, VRAM MiB, idle/total slots).

- **`GET /nodes` / `POST /nodes`** (register · heartbeat · remove) on the
  runner, HMAC-signed like every other endpoint; changes broadcast over SSE
  (`event: nodes`).
- **🔒 Locked vs 🔄 Dynamic role routing**: `selectNodeForRole()` is
  deterministic — locked specialists win over dynamic fallbacks, ties break on
  more idle slots then id. One click in the popup's **Node Cluster** panel
  (`extension/popup-nodes.js`, Pro → Bridge) flips a node between the two modes.
- **Operator model policy** — `selectNodeForRole()` also filters every probe
  against `~/.config/truncador/model-policy.json` (pin/exclude per role,
  `strictPin` fail-closed), so a locked fleet never routes to a banned model.
- **Saboteur sandbox** (`runner/sandbox-runner.mjs`): bounded test batches run
  in a throwaway rootless Podman container (Docker fallback) — read-only repo
  mount, tmpfs scratch, `--network=none --memory=512m --cpus=1`, ≤30s cap. No
  runtime → `sandbox_unavailable`; never an unsandboxed host fallback.
- **Observer visual probe** (`runner/observer-probe.mjs`): a screenshot
  (≤4 MB) becomes a ≤180-token `{pass, summary, issues[]}` verdict routed to
  whichever node advertises the `observer` role.
- **`node scripts/doctor.mjs`** — one-click ✅/⚠️/❌ stack check (runner,
  llama-server slot headroom, GPU, sandbox readiness, provider timeouts) in
  ~1.5s; **`npm run bump -- <semver>`** moves all versioned files in
  lockstep and the audit re-checks the same lockstep every release.

### Decentralized Indie Studio Fleet

No central server, no account, no cloud broker — a studio is just friends' machines joined by invite tokens to one host's registry (ZK handshake · HMAC `POST /nodes` · SSE events · Ed25519 TOFU-pinned · tamper-evident chain). Hot-swap playbook (swap a friend's box in/out mid-session without losing role coverage): [RECIPES.md](RECIPES.md) § Hot-Swap Cluster.

### Hardening & Tamper Evidence (v0.4.0 Pass 2C)

- **HMAC hash-chained audit log** (`runner/audit-chain.mjs`) — every
  `audit.jsonl` line carries `{ chain: { prev, mac } }`; editing, deleting,
  duplicating or reordering any line breaks the chain and `npm run audit:logs`
  reports the first broken file + line. Keyed by a dedicated stable 0600 key
  (not the runner secret); tail truncation is detectable against an
  externally recorded head mac. Full semantics + limitations: [SECURITY.md](SECURITY.md).
- **Node registry hardening** — peer probe bodies stream through a hard 256 KB
  cap (`readCappedJson`); ANSI escape payloads in peer-supplied id/url/label/gpu
  are stripped before normalization; Ed25519 **TOFU key pinning** rejects a
  re-registration that swaps a pinned node's public key (`400` on `POST /nodes`).
- **Manifest CSP + audit gates 9–10** — extension pages get a `'self'`-default
  CSP (no `unsafe-inline`/`unsafe-eval`, loopback `connect-src`), and required
  host permissions must be exact sites; wildcards only under
  `optional_host_permissions`. Both enforced by `npm run audit` every release.
- **Adversarial fuzz suite** (`tests/fuzz-hardening.test.js`) — 500 deterministic
  iterations: prototype-pollution payloads, chain-tamper ops (byte flip / delete /
  duplicate / reorder), probe overflow, ANSI injection, TOFU key-swap sequences.

### Game Dev & Community Compute Pooling (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — reads `nvidia-smi`, maps VRAM to a
  universal tier (6–8GB / 12GB / 16–24GB+ / CPU-only), auto-sizes the KV cache for
  your RAM (`--cache-type-k q8_0` below 48 GiB), prints the exact `llama-server`
  command for your card, and with `--bench` measures real decode tok/s against a
  running server. Single-slot friendly: it plans for `total_slots = 1`.
- **`node scripts/invite.mjs`** (`npm run invite`) — mints a base64url invite
  token (host URL, node id, fresh ZK keypair, runner secret, expiry). The
  friend runs the printed one-liner; joining does zk-challenge → sign →
  verify → `POST /nodes` register. Expired or tampered tokens parse to null.
- **`POST /project/init`** (`runner/project-init.mjs`) — bootstraps a
  zero-git project dir: engine auto-detect (godot/unity/unreal/bevy/web),
  engine-appropriate `.gitignore`, GDD template, and a `truncador-ai` branch
  when git is present. Never overwrites existing files.
- **Game Dev lint gate** (`runner/gamedev-gate.mjs`, also `POST /gamedev/check`)
  — static checks: modularity (>350 LOC scripts), orphan `.meta` files,
  unresolved `res://` refs, and hot-loop GC churn (`new`/`GetComponent`/
  `GameObject.Find`/`load(`/`Instantiate` inside `_process`, `Update(`,
  `tick()`…). Same rules the 🎮 preset injects into `[!CONSTRAINTS]`.

## Speed vs. Rigor — pick your dial

| Dial | Rigorous (default) | Fast prototyping |
|---|---|---|
| File ceiling | ≤350 LOC per file, enforced by `scripts/audit.mjs` | Relax the ceiling locally for a spike; re-audit before merge |
| QA path | Sentinel gate on every step: slower, but receipts stay clean and escalation is automatic | `[!THINKING: off]` + manual `node --test tests/` once at the end |
| Handoffs | Compact Send ≤180 tok, Deep Save schema, redaction both tiers | Raw payload preview, paste and go |

The rule of thumb: **rigor pays for itself the moment a session spans two context windows.**

## Verify & load (copy-paste)

```sh
# Tests + audit + both builds (from repo root)
node --test tests/
node scripts/audit.mjs
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# Local orchestration daemon (prints TRUNCADOR_SECRET — keep it local)
node runner/truncador-runner.mjs  # listens on http://127.0.0.1:4815

# Hardware tuner + friend invite minting
npm run tune                      # universal VRAM tier + RAM-aware llama-server command (--bench to measure)
npm run invite                    # prints a join one-liner for a friend's machine
npm run setup                     # installs the native-messaging host for 1-click Start/Stop (add --autostart or npm run install-service; --check --json = tuner+doctor diagnostics)

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Release history

Full version history (v0.2.3 → v0.7.2): [CHANGELOG.md](CHANGELOG.md). Current release
**v0.7.2** — BREAKIT sandboxed adversarial audit (`[!BREAKIT: mode=sandboxed]`, 🧨 macro),
game/modding ecosystem detection with realm-separation gate, and the local `[!API_REF]`
signature indexer — on top of the v0.7.1 micro-pass slicer, operator-locked model policy,
invisible-Unicode/BiDi stripper, FAIL receipts + skeptic diff critic, and VRAM presets.

Full design: [ARCHITECTURE.md](ARCHITECTURE.md) · Hands-on setups: [RECIPES.md](RECIPES.md)

## Constraints (non-negotiable)

- Every file ≤350 LOC — enforced by `node scripts/audit.mjs`, including these
  docs. Clean vertical formatting; no golfed one-liners.
- Zero dynamic HTML sinks (`innerHTML` / `outerHTML` / `insertAdjacentHTML` /
  `eval` / `new Function`) anywhere in JS sources. DOM is built with
  `createElement` + `textContent`.
- Zero runtime npm dependencies, extension and runner alike.