<p align="center">
  <img src="extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — Bounded, Redacted, Multi-Node AI Orchestration

**v0.2.2-dev** — local-first context compression, secret redaction, and QA
gating for long AI coding sessions. Zero runtime npm dependencies: Node
built-ins in the runner, browser Web APIs in the extension, nothing else.

Truncador survives the death of context windows. It compresses rolling project
state into redacted checkpoints, produces one-click handoffs between a **Cloud
Architect** (the AI planning your work) and a **Local Workhorse** (the model
executing it), and gates every QA step through a local Sentinel referee before
any failure receipt is allowed to burn another turn.

Everything stays in `chrome.storage.local` and on `127.0.0.1`. No servers, no
telemetry, no dependencies — not even at build time.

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

## v0.2.2-dev cheat-sheet

### Wire directives (always English, any UI language)

| Directive | Purpose |
|---|---|
| `[!STEP_CONFIG]` | 3-axis step config: context depth, output budget, tool access — with independent axis locks and closed-enum validation. |
| `[!CRITIQUE: stance=...]` | Co-Design Critic: Supportive Hardening / Balanced Critic / Devil's Advocate attached to every handoff. |
| `[!ROADMAP]` | Roadmap Architect prompt — asks the AI to extend, not just fix. |
| `[!CADENCE:]` | Working Style Card (≤90 tokens): pacing, turn length, check-in rhythm. |
| `[!STATELESS]` | Forces a from-scratch re-read; no reliance on remembered file contents. |
| `[!CONSTRAINTS]` | Hard bounds: token budget, hardware ceiling, forbidden actions. |
| `[!AUTO_DECIDE]` | Delegates the split decision to the AI (with `⚡ Pick Recommended` chip). |
| `[!CHECKPOINT]` | Marks a resumable state boundary in the stream. |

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
| Custom… | 256+ (step 256) | Any rig; feeds the chunker directly. |

### Session tools

- **📸 Snap Tab** — captures the active tab into a checkpoint draft in one step.
- **Project Pills** — per-project checkpoint scoping with sort (Newest /
  Project A-Z / Pinned); up to 500 checkpoints, all redacted.
- **🛑 Kill Switch** (`Alt+Shift+K`) — halts auto-chunk delivery and flips the
  runner's `TRUNCADOR_KILL` (SIGKILL to every tracked process group).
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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Scaling vision (v0.2.3-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode: cwd-locked stdin adapters, Auto-KV Reset,
  Diff-Hash Loop Breaker, Atomic WIP Commits, ⏸ Pause & Shelve → ▶ Resume,
  VRAM Yield + Anti-Cheat Safe-Mode, msmtp/webhook approvals.
- **v0.3.0** — Mismatched multi-GPU rigs: port/role pinning via
  `CUDA_VISIBLE_DEVICES`, <10 KB JSON diffs, zero PCIe tensor splitting.
- **v0.4.0** — Squads: hierarchical 4–6 node federation, role
  promotion/rebalancing, conditional `[!RACE: n=2]`, `DRAINING_NODE` ⏸
  Finish & Leave with live countdown ETA.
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
