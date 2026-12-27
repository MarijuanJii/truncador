<p align="center">
  <img src="extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

> 🌐 **English** · [简体中文](docs/README.zh-CN.md) · [繁體中文](docs/README.zh-TW.md) · [Español](docs/README.es.md) · [Русский](docs/README.ru.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md) · [Deutsch](docs/README.de.md) · [Français](docs/README.fr.md) · [Português (Brasil)](docs/README.pt-BR.md)

# Truncador — Autonomous AI Workflow Orchestrator & Context Compressor

**v0.4.5** — local-first context compression, secret redaction, and QA gating for
long AI coding sessions — now with a Cross-Reality Voice Co-Director (`[!SAY]` /
`[!ASK_VOICE]`), the 👑 Grand Ledger checkpoint merger, self-healing Antibody
immune memory, UCB1 bandit model routing, multiplayer file leases (`[!LEASE]`),
and a visual Time-Lapse ledger. Zero runtime npm dependencies: Node built-ins in
the runner, browser Web APIs in the extension, nothing else.

Truncador survives the death of context windows. It compresses rolling project
state into redacted checkpoints, produces one-click handoffs between a **Cloud
Architect** (the AI planning your work) and a **Local Workhorse** (the model
executing it), and gates every QA step through a local Sentinel referee before
any failure receipt is allowed to burn another turn.

Everything stays in `chrome.storage.local` and on `127.0.0.1`. No servers, no
telemetry, no dependencies — not even at build time. Available on the **Chrome
Web Store**, or load the repo build unpacked (see *Verify & load* below).

## What's new in v0.4.5

- 🎙️ **Cross-Reality Voice Co-Director** — `[!SAY:]` / `[!ASK_VOICE:]` directives
  parsed from AI replies, redacted first, then spoken via the browser Web Speech
  APIs; the runner exposes signed `/audio/speak` + `/voice/note` seams.
- 👑 **Grand Ledger** — hierarchical checkpoint merger: folds every checkpoint
  into a project → pinned-first tree with de-duplicated roll-ups per project.
- 🧬 **Self-Healing Antibody immune memory** — Sentinel failure signatures survive
  restarts: ≥2 fails suggests a heal, ≥4 quarantines the step before it burns tokens.
- 🎰 **UCB1 bandit router** — self-calibrating model routing over a bounded 500-entry telemetry log.
- 🤝 **File-ownership leases** (`[!LEASE]`) — scoped teammate leases with a 15m
  TTL; a conflicting edit gets `409 LEASE_CONFLICT` instead of a clobbered file.
- ⏱️ **Time-Lapse ledger** — a bounded 200-frame visual replay of Sentinel PASS
  verdicts, so you can watch the queue heal itself.

## Why Most AI Tools Fail on 8GB–16GB Consumer GPUs

You do not need a cloud bill or a 24GB card to run a serious AI workflow. This
rig is a **desktop PC — AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB — with a spare
GTX 1080 8GB sidecar on the LAN/Tailscale mesh** plus a **free cloud Architect
tier** — and Truncador is what makes that mix work: strict anonymization keeps
secrets home, redacted checkpoints keep context windows alive, and the local
Sentinel referee keeps small models honest. The 4070 Ti runs the Workhorse, the
1080 sidecar takes Verifier duty; everything else never leaves your network.

## The 6-Role Autonomous Stack

Six role contracts form the operational core — a *role contract* is a directive
bundle plus a verification obligation, not a separate process. One physical
model can wear several hats across turns; the Sentinel never wears one (it is
code, not a prompt). Model pairings per VRAM class: [RECIPES.md](RECIPES.md).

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

```yaml
  Architect ──[!STEP_CONFIG]──▶ Scout ──repo/AST map──▶ Workhorse ──diff──▶ Verifier
   (plan)                    (code eyes)               (executes)         (two-axis QA)
     ▲                                                                             │
     │           PASS / FAIL receipt ≤180 tok · ISO-8601 stamped                  │ verdict
     └────────────────────────────── Sentinel ◀───────────────────────────────────┘
                                   deterministic gate · X/X DAG barrier
                                        ▲                ▲
                     Observer (eyes)    │                │    hands
        content.js DOM map + 📸 Snap Tab│                │  truncador-runner: pluggable
                                        │                │  reload / click / type drivers
                                        └──── UI steps from Workhorse ────────────┘
             Soft-Skip Gate: unforeseen UI harness errors → [!TEST_WALKTHROUGH]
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
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Picks a GPU budget (RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom), writes `[!CONSTRAINTS]`, and arms the chunker budget. `[!AUTO_DECIDE]` lets the AI choose the split instead. |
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

### Hardware presets

| Preset | Budget | Use case |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Local 12GB workhorse + frontier cloud architect. |
| Pascal 6GB | 1,800 tokens | Older GPU; forces aggressive compaction. |
| 🎮 Game Dev | 4,096 tokens | Godot/Unity/Bevy — injects `gamedev=strict` GC + modularity rules into `[!CONSTRAINTS]`. |
| Custom… | 256+ (step 256) | Any rig; feeds the chunker directly. |

### Session tools

- **📸 Snap Tab** — captures the active tab into a checkpoint draft in one step.
- **Project Pills** — per-project checkpoint scoping with sort (Newest /
  Project A-Z / Pinned); up to 500 checkpoints, all redacted.
- **🛑 Kill Switch** (`Alt+Shift+K`) — halts auto-chunk delivery and flips the
  runner's `TRUNCADOR_KILL` (SIGKILL to every tracked process group).
- **🤖 Auto-AI Orchestrator** — popup bridge toggle that snapshots your latest
  Deep Save, launches a cwd-pinned session on the runner, drives it with slash
  commands (`/new`, `/compact`, `/undo`, `/status`), and reconciles pre/post
  state when you stop or hit **Revert & Stop Now**.
- **Top Docked AI Override HUD** — persistent banner (never a modal) when an
  AI handoff overrides saved baseline defaults. Snapshots your baseline,
  protects locked axes from being overwritten, auto-reverts on completion or
  crash-reopen, and recovers orphaned override state on next launch.

### Local orchestration daemon

`runner/truncador-runner.mjs` binds **127.0.0.1 only** (port 4815):

- HMAC-SHA256 `X-Truncador-Sig` over `${ts}.${method}.${path}.${body}` with a
  ≤60s replay window and `timingSafeEqual` comparison.
- Append-only `audit.jsonl` (rotates at 5 MB; last 50 events in RAM).
- Serialized FIFO mutex, idempotent dispatch via `idempotencyKey`, 20s
  token-stall watchdog, process-group cleanup on kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`): Verifier → Sentinel → Architect per
  QA step. Failures produce a surgical FAIL receipt ≤180 tokens, redacted
  through TruncadorRedactor. The same `stepId+diffSignature` failing twice
  consecutively trips **2-Turn Escalation**: the run halts with
  `ESCALATION_REQUIRED` instead of burning a third turn.

### Node cluster (v0.3.0-dev)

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
- **Saboteur sandbox** (`runner/sandbox-runner.mjs`): bounded test batches run
  in a throwaway rootless Podman container (Docker fallback) — read-only repo
  mount, tmpfs scratch, `--network=none --memory=512m --cpus=1`, ≤30s cap. No
  runtime → `sandbox_unavailable`; never an unsandboxed host fallback.
- **Observer visual probe** (`runner/observer-probe.mjs`): a screenshot
  (≤4 MB) becomes a ≤180-token `{pass, summary, issues[]}` verdict routed to
  whichever node advertises the `observer` role.
- **`node scripts/doctor.mjs`** — one-click ✅/⚠️/❌ stack check (runner,
  llama-server slot headroom, GPU, sandbox readiness, provider timeouts) in
  ~1.5s; **`npm run bump -- <semver>`** moves all five versioned files in
  lockstep and the audit re-checks the same lockstep every release.

### Decentralized Indie Studio Fleet

No central server, no account, no cloud broker — a studio is just friends'
machines joined by invite tokens to one host's registry:

```
   you (host rig)                        peer rigs (invite-joined)
  ┌────────────────────┐  ZK handshake  ┌──────────────────────────┐
  │ Architect + Sentinel│◀─────────────▶│ Workhorse (12GB local LLM)│
  │ /nodes registry     │  HMAC-signed   │ Verifier · Observer      │
  │ hash-chained audit  │  POST /nodes   │ Scout (spare GPU box)    │
  └────────────────────┘  + SSE events  └──────────────────────────┘
        every request signed · every node Ed25519 TOFU-pinned ·
        every audit line chained — history is tamper-evident, not trusted
```

Hot-swap playbook (swap a friend's box in/out mid-session without losing role
coverage): [RECIPES.md](RECIPES.md) § Hot-Swap Cluster.

### Hardening & Tamper Evidence (v0.4.0 Pass 2C)

- **HMAC hash-chained audit log** (`runner/audit-chain.mjs`) — every
  `audit.jsonl` line carries `{ chain: { prev, mac } }`; editing, deleting,
  duplicating or reordering any line breaks the chain and `npm run audit:logs`
  reports the first broken file + line. Keyed by a dedicated stable 0600 key
  (not the per-boot runner secret); tail truncation is detectable against an
  externally recorded head mac. Full semantics + limitations: [SECURITY.md](SECURITY.md).
- **Node registry hardening** — peer probe bodies stream through a hard 256 KB
  cap (`readCappedJson`); ANSI escape payloads in peer-supplied id/url/label/gpu
  are stripped before normalization; Ed25519 **TOFU key pinning** rejects a
  re-registration that swaps a pinned node's public key (`400` on `POST /nodes`).
- **Manifest CSP + audit gates 9–10** — extension pages get a `'self'`-default
  CSP (no `unsafe-inline`/`unsafe-eval`, loopback `connect-src`), and required
  host permissions must be exact sites; wildcards only under
  `optional_host_permissions`. Both enforced by `npm run audit` every release.
- **Adversarial fuzz suite** (`tests/fuzz-hardening.test.js`) — 500
  deterministic iterations: prototype-pollution event payloads, chain-tamper ops
  (byte flip / line delete / duplicate / reorder / garbage insert), probe-body
  overflow, ANSI injection and TOFU key-swap sequences.

### Game Dev & Community Compute Pooling (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — reads `nvidia-smi`, maps VRAM
  to a tier (scout / workhorse / architect), prints the exact
  `llama-server` command for your card, and with `--bench` measures real
  decode tok/s against a running server. Single-slot friendly: it plans for
  `total_slots = 1`.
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

The rule of thumb: **rigor pays for itself the moment a session spans two
context windows.** Under that bar, ship fast; over it, let the Sentinel gate
and checkpoint discipline do the remembering.

## Verify & load (copy-paste)

```sh
# Tests + audit + both builds (from repo root)
node --test tests/
node scripts/audit.mjs
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# Local orchestration daemon (prints TRUNCADOR_SECRET — keep it local)
node runner/truncador-runner.mjs  # listens on http://127.0.0.1:4815

# v0.4.0: hardware tuner + friend invite minting
npm run tune                      # tier recommendation + llama-server command (--bench to measure)
npm run invite                    # prints a join one-liner for a friend's machine

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Scaling vision (v0.3.0-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode: cwd-locked stdin adapters, Auto-KV Reset,
  Diff-Hash Loop Breaker, Atomic WIP Commits, ⏸ Pause & Shelve → ▶ Resume,
  VRAM Yield + Anti-Cheat Safe-Mode, msmtp/webhook approvals.
- **v0.3.0-dev** — Multi-node cluster registry with 🔒 Locked /
  🔄 Dynamic role routing and the popup Node Cluster panel; rootless
  `--network=none` Saboteur sandbox; Observer visual probe; `doctor.mjs` +
  `bump-version.mjs`.
- **v0.3.1** — Popup attribution footer (author + open-source links),
  Alt+Shift+K halt/resume toggle fallback in the content script and popup,
  and a fixed ▶ Start Runner clipboard command.
- **v0.4.0** — Hardware tuner (`tune.mjs`), friend-compute
  invite tokens with ZK join handshake (`invite.mjs`), zero-git project
  bootstrapper (`POST /project/init`), Game Dev preset + Scene/Meta/GC lint
  gate (`gamedev-gate.mjs`), and Pass 2C hardening: hash-chained audit log,
  TOFU node pinning, probe caps, manifest CSP gates.
- **v0.4.5** *(current)* — Cross-Reality Voice Co-Director (`[!SAY]` /
  `[!ASK_VOICE]` directives with the local `audio-bridge.mjs` TTS/STT seam),
  👑 Grand Ledger hierarchical checkpoint merger (`grand-ledger.js`), and
  Self-Healing Antibody immune memory (sentinel failure signatures recorded
  in `antibody-store.mjs`). Pass 2 adds UCB1 bandit model routing over a
  bounded 500-entry telemetry log (`bandit-router.mjs`), scoped teammate
  directory leases with 15m TTL and `409 LEASE_CONFLICT` (`lease-manager.mjs`),
  and the bounded 200-frame Sentinel PASS timelapse ledger (`timelapse-ledger.mjs`).
  Next: squads — hierarchical
  4–6 node federation, role promotion/rebalancing, conditional `[!RACE: n=2]`,
  `DRAINING_NODE` ⏸ Finish & Leave with live countdown ETA.
- **v0.5.0** — Shadow Architect failover (signed `#shadow=` invites, 30s
  heartbeat leases, encrypted delta sync, STANDBY_ARMED auto-resume), $0 P2P
  signaling, and 2-of-2 ZK receipts. Unified PWA `/deck` + `/arena` with room
  policies, moderation, and per-role leaderboards.

Full design: [ARCHITECTURE.md](ARCHITECTURE.md) · Hands-on setups:
[RECIPES.md](RECIPES.md)

## Constraints (non-negotiable)

- Every file ≤350 LOC — enforced by `node scripts/audit.mjs`, including these
  docs. Clean vertical formatting; no golfed one-liners.
- Zero dynamic HTML sinks (`innerHTML` / `outerHTML` / `insertAdjacentHTML` /
  `eval` / `new Function`) anywhere in JS sources. DOM is built with
  `createElement` + `textContent`.
- Zero runtime npm dependencies, extension and runner alike.
