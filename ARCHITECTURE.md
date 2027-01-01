# Truncador — Architecture

**v0.6.2** design reference — a deterministic multi-AI agent harness & context compressor. Every component obeys two hard constraints: **≤350 LOC per file**
(`scripts/audit.mjs`) and **zero runtime npm dependencies** (Node built-ins + browser Web APIs only).
Roadmap sections are forward-looking blueprints; v0.6.0 (Passes 1–2) is fully implemented and tested in `tests/`.

## 1. The 6-role autonomous stack

Six role contracts form the operational core — a *role contract* is a directive
bundle plus a verification obligation, not a separate process. Roles compose:
one physical model can wear several hats across turns, but never within the
same turn. Minimum vs. recommended models per VRAM class live in [RECIPES.md](RECIPES.md).

| # | Role | Contract |
|---|---|---|
| 1 | **Architect** | Director / planner. Plans, decomposes, emits `[!STEP_CONFIG]` / `[!ROADMAP]`. Never edits code directly; owns the queue order. |
| 2 | **Scout** | Repo mapper & AST/log eyes. Maps project structure, test runners, and runtime before any edit; runs the read-only pre-flight probe (§2). |
| 3 | **Workhorse** | Executes one step at a time inside its hardware budget. Reports `+ Added / ~ Changed / ! Gotchas`, never free-associates. |
| 4 | **Verifier** | Diff & two-axis `Severity × Intent` security critic. Runs the step command and nothing else — no DOM, no opinions. Emits `{ code, stdout, stderr }` through an injected `exec` seam so tests stay hermetic (`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | Browser DOM scrubbing & `📸 Snap Tab` visual eyes. Asserts visual state with `[!VISUAL_ASSERT]` instead of trusting textual claims about rendered output. Pairs with the runner's pluggable reload/click "hands" for UI self-testing (§7). |
| 6 | **Sentinel** | The canonical referee — deterministic code, never a prompt. Summarizes PASS or a surgical FAIL receipt ≤180 tokens, redacted through TruncadorRedactor so secrets never leave the machine. Owns the authoritative `ISO-8601` clock, the X/X DAG barrier, quarantine debates, and 2-Turn Escalation (§7). |

Auxiliary personas layer onto the core six with the same contract style:
**Distiller** (compresses any payload to ≤180 tokens without losing
decision-relevant facts — the compressor behind Compact Send), **Saboteur**
(chaos tester: replays checkpoints in a `--network=none` sandbox to prove
graceful offline degradation), **Meta-Observer** (taps the model's `⟨think⟩`
stream; detectors FACT_PIN and THRASHING flag the Dispatcher, never mid-turn),
and **Scribe** (keeps README/ARCHITECTURE/RECIPES and locale bundles consistent
with shipped behavior; parity is audit-enforced).

## 2. The 3-step pre-flight readiness handshake (`truncador.qa.json`)

Nothing executes against an unknown rig. Before the first QA step of a session,
Truncador runs a three-step handshake:

1. **Scout auto-probe** — read-only scan of project + runtime: package manager,
   test runner, Node version, GPU/VRAM class, browser targets, and which QA
   surfaces exist (Extension / Web / Desktop / CLI). No writes, no installs.
2. **Auto-Configure `truncador.qa.json`** — probe results compile into a driver
   match: each surface gets its driver (Extension → `content.js` injection;
   Web → allowlisted-host DOM scrub; Desktop → runner-spawned harness; CLI →
   `node --test` + audit), plus per-role token budgets and sandbox flags. The
   file is the single source of truth the Sentinel gate reads on every dispatch.
3. **One-click scoped consent card** — the user sees exactly what was probed and
   what will run, with scopes listed; one click arms it. The 🛑 Kill Switch
   (`Alt+Shift+K`) is armed *before* the first step executes — halt is always
   one keystroke away.

Re-running the handshake after hardware changes is cheap and idempotent.

## 3. Dispatcher: non-preemptive ticks + weighted queue

The Dispatcher never interrupts a running step. It advances on **ticks** —
bounded scheduling opportunities between steps — and reorders the pending
queue by a 4-factor weighted score:

| Factor | Meaning | Weight direction |
|---|---|---|
| **Unblocks** | How many pending steps this one frees (dependency fan-out). | More unblocked → higher priority. |
| **Retry** | Consecutive-fail count for the same `stepId+diffSignature`. | One retry allowed; a second failure trips 2-Turn Escalation (`ESCALATION_REQUIRED`) and the step leaves the queue. |
| **HardwareFit** | Estimated tokens vs. the node's budget (RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom). | Steps that fit whole win over steps needing chunking. |
| **Aging** | Time since last dispatch. | Prevents starvation of low-score steps. |

Tick semantics: at each tick the Dispatcher (a) drains finished step results,
(b) recomputes scores, (c) admits at most one new step per node, and (d) honors
kill switches immediately — `TRUNCADOR_KILL` SIGKILLs tracked process groups
regardless of tick phase. Non-preemption is deliberate: mid-step preemption is
what produces half-applied diffs, which the Sentinel would referee anyway.

## 4. Wire protocol (`extension/protocol.js`)

- Configurable command prefix — `[!` canonical; `::` and `@trunc:` accepted.
- Canonical tags: bare switches (`[!ROADMAP]`) and colon forms (`[!CADENCE:]`).
- `[!STEP_CONFIG]` parses 3 axes (context depth, output budget, tool access)
  with **independent axis locks** — a locked axis survives every later
  handoff untouched — and closed-enum validation of values.
- Wire tags are ALWAYS English regardless of UI language; i18n only touches
  human-facing labels (`data-i18n` + locale bundles).
- Dynamic backtick fence sanitizer normalizes model output before it is stored
  or forwarded, so nested code fences can't corrupt the checkpoint schema.
- `[!THINKING: off|low|med|high|auto]` — reasoning-effort dial with closed-enum
  validation (`formatThinking` / `parseThinkingLevel`); unknown levels throw.
- Every `[!CONSTRAINTS]` payload ends with `style=extract_not_golf`: the wire
  counterpart of the audit's anti-golf rule — no line may pack 3+ top-level
  statements outside `for (` headers.

## 5. Redaction tiers (`extension/redactor.js`)

| Tier | Rules | Applied when |
|---|---|---|
| **local** (default) | API keys (`sk-`, `ghp_`, `AIza…`), `Bearer` tokens, PEM/OpenSSH/PGP blocks, `api_key=` assignments, home paths. | Every save and every export — nothing unredacted ever touches storage. |
| **cloud** | Adds PII + network identifiers: emails, `.internal` / `.local` / `.lan` / `.corp` / `home.arpa` hosts. | Anything leaving the machine (handoff copy, runner dispatch). |

The Sentinel gate reuses the same redactor on FAIL receipts (`redactString`),
with a second hard cap after redaction because `[REDACTED]` markers lengthen
text. Token estimates are deliberately cheap and consistent: `ceil(chars/4)`
in the runner, `ceil(chars/3.6)` in the chunker/popup budget path.

## 6. Local orchestration daemon (`runner/truncador-runner.mjs`)

- HTTP + SSE server bound to **127.0.0.1 only**, default port **4815**
  (`TRUNCADOR_PORT` overrides; tests use ephemeral port 0).
- Auth: HMAC-SHA256 `X-Truncador-Sig` over `${ts}.${method}.${path}.${body}`
  with `X-Truncador-Timestamp`, ≤60s replay window, `timingSafeEqual`.
- Audit: append-only `audit.jsonl`, rotates at 5 MB → `audit.1.jsonl`, last 50
  events kept in RAM for the HUD.
- Concurrency: serialized FIFO mutex around Sentinel gate runs; idempotent
  dispatch via `idempotencyKey`; 20s token-stall watchdog (AbortController);
  detached spawn + `process.kill(-pid)` process-group cleanup on
  `TRUNCADOR_KILL` / shutdown.
- **Sentinel gate pipeline** (`sentinel-gate.mjs`): Verifier runs the step →
  Sentinel emits `[PASS]` or a surgical FAIL receipt (failing lines only, ≤12
  lines, ≤180 tokens, redacted) → Architect decides `CONTINUE`,
  `RETRY_ALLOWED`, or `ESCALATION_REQUIRED`. The breaker key is
  `${stepId}|${diffSignature}`: an unchanged diff failing twice halts the run.

## 7. Sentinel: the deterministic core

The Sentinel is pure Node.js/extension code — `0` VRAM, `0` LLM tokens. Four
guarantees it owns outright:

- **Authoritative `ISO-8601` clock.** Every receipt, audit event, and
  checkpoint stamp uses the Sentinel's clock; models never self-date. Timestamp
  ordering in `audit.jsonl` is therefore trustworthy even when a model
  hallucinates one.
- **X/X DAG barrier.** Steps sit in a dependency DAG; downstream steps unlock
  only when all X of X prerequisites report. No partial unlocks, no racing
  dependents — the barrier is re-checked at every tick.
- **Two-axis quarantine debate.** When the Verifier or Meta-Observer flags a
  suspicious diff/output, Sentinel convenes a debate on two independent axes —
  **Severity** (blast radius if real) × **Malicious Intent** (adversarial
  injection vs. honest mistake) — while the suspect artifact is quarantined in
  a `--network=none --read-only --cap-drop=ALL` sandbox. Both axes must clear
  to requeue; either one hot trips 2-Turn Escalation.
- **Soft-Skip UI QA deferral.** UI steps whose harness errors are *unforeseen*
  (selector drift, unexpected modal, mid-assertion re-render) are deferred by
  the Soft-Skip Gate: marked SKIPPED — no turn burned, no escalation — and
  appended to a final `[!TEST_WALKTHROUGH]` checklist for human eyes.
  Deterministic failures (test exit codes, red console) never soft-skip.

The **hands + eyes** loop rides on these guarantees: Observer (`content.js` DOM
map + `📸 Snap Tab`) supplies the eyes; `truncador-runner` supplies pluggable
reload/click/type hands; Sentinel referees the snapshots through the gate above.

## 8. AI Override HUD (`extension/popup-override-hud.js`)

A persistent **top-docked banner — never a modal** — shown when an AI handoff
overrides saved baseline defaults (`[!STATELESS]`, `[!CONSTRAINTS]`,
`[!AUTO_DECIDE]`, `[!STEP_CONFIG]`, `[!NEXT_TURN_CONFIG]`).

- **Baseline snapshot**: captured from settings before any override applies.
- **Locked-axis protection**: axes locked in the baseline are never overwritten
  by an incoming handoff.
- **Auto-revert**: on task completion or crash-reopen, saved defaults return.
- **Orphan recovery**: state persisted under `truncador_ai_override_state` is
  reconciled at popup init, so a crashed session can't strand the HUD.

## 9. Auto-AI Orchestrator bridge & session deck (v0.2.3-dev)

The popup's 🤖 **Auto-AI Orchestrator** card (`extension/popup-bridge.js`) turns
the extension into a bounded dispatch console. Flipping the toggle ON snapshots
your latest Deep Save as `preAutoDeepSnapshot`, arms the Override HUD (§8) with
`{ autoDecide: true }`, and shows a live bridge-status pill. Flipping OFF — or
hitting **Revert & Stop Now** — calls `reconcileAutoRunCheckpoint()`
(`extension/popup-deepsave.js`), which merges the pinned pre-run goal with the
post-run verified state into a new `ds-*-merge` checkpoint; if the snapshot is
gone it rolls back cleanly instead of writing anything.

On the runner side, `runner/session-deck.mjs` owns the sessions:

- **`POST /session/launch`** spawns `opencode` with `{ cwd }` pinned (validated
  to exist and be a directory), a deterministic `sess-NNN` id + PID, detached
  process group, and a warning on shared-cwd collision.
- **`POST /session/cmd`** writes `/new`, `/compact`, `/undo`, or `/status` —
  strictly to the target session's stdin, nothing else. Unknown sessions,
  duplicate ids, and unsupported commands are rejected with a 400.
- The popup signs every call (including `GET /health`) with the same HMAC-SHA256
  scheme as §6 via `extension/runner-client.js` (Web Crypto in the browser).

The slash-command bar is bound to the active `sessionId`; bridge health is polled
every 5 s. Tests: `tests/bridge-session.test.js`.

## 10. Node cluster & role routing (v0.3.0-dev)

Live core in `runner/node-registry.mjs`: one rig becomes a fleet view without
pretending to be one big GPU.

- **Peer discovery**: `TRUNCADOR_NODES` env (JSON array or comma-separated
  URLs) merged with `~/.config/truncador/nodes.json`; `probeNode()` hits each
  peer's `GET /health` plus llama-server `/props` → status (`online`/`offline`),
  GPU model, VRAM MiB, `slotsTotal`/`slotsIdle`.
- **Endpoints**: `GET /nodes` and `POST /nodes` (register · heartbeat · remove)
  on the runner — same HMAC scheme as §6; every mutation broadcasts over SSE
  (`event: nodes`).
- **Deterministic role router** `selectNodeForRole(role)`: online nodes offering
  the role with idle slots; `roleMode: "locked"` specialists win over
  `"dynamic"` fallbacks, ties break on more `slotsIdle` then id — the same
  fleet always routes the same. `{ acquire: true }` reserves a slot
  (`max_subagents = total_slots`, single-slot llama-server aware).
- **Popup control**: `extension/popup-nodes.js` (Pro → Bridge) renders live
  health badges, 👑/🛰️ tier badges and a thermal pill, and flips a node between
  🔒 Locked and 🔄 Dynamic with one click — built strictly with
  `createElement` + `textContent`.
- **Host/Sidecar tiers & thermal failover (Pass 4)**: nodes carry
  `tier: "host"|"sidecar"` (the runner's own record is the host; explicit tier
  wins, bad tier throws) and `gpuTempC` probed from each peer's `/health`
  (local box via a cached, non-blocking nvidia-smi reader). `selectNodeForRole()`
  prefers cool nodes; if every candidate exceeds 82 °C it still returns the
  best hot node tagged `fallbackReason: "thermal_throttle"` — availability
  first, never silent starvation. Peer registration is gated by an Ed25519
  ZK handshake (`runner/zk-peer-auth.mjs`, native node:crypto):
  `POST /nodes/zk-challenge` → client signs the challenge message with its
  private key → `POST /nodes/zk-verify` checks the signature and issues a
  5-min token; nonces are single-use (replay guard), challenges expire after 60 s.

### Saboteur sandbox & Observer probe

- **`runner/sandbox-runner.mjs`**: bounded test batches run in a throwaway
  rootless Podman container (Docker fallback) — read-only repo mount, tmpfs
  scratch, `--network=none --memory=512m --cpus=1`, ≤30s wall cap. No runtime
  present → `sandbox_unavailable`; there is never an unsandboxed host fallback.
- **`runner/observer-probe.mjs`**: a screenshot (≤4 MB) becomes a ≤180-token
  `{pass, summary, issues[]}` verdict, routed to whichever node advertises the
  `observer` role via `selectNodeForRole()`.
- **Tooling**: `scripts/doctor.mjs` prints a ✅/⚠️/❌ stack checklist (runner, llama-server
  slot headroom, GPU, sandbox readiness) in ~1.5s; `scripts/bump-version.mjs` moves all five
  versioned files in lockstep and the audit re-checks that lockstep on every run.

## 11. Hardware scaling (v0.3.0) — mismatched multi-GPU rigs

Design goal: heterogeneous GPUs (RTX 4070 Ti + RTX 3060 + GTX 1080 on riser lanes) join one Squad **without** pretending to be one big GPU.

- **Port/role pinning via `CUDA_VISIBLE_DEVICES`**: each role is pinned to a
  physical device index; the Workhorse never migrates mid-step.
- **<10 KB JSON diffs** are the only inter-node payload. No tensor splitting
  over PCIe — zero pipeline parallelism across riser lanes, because a 4,096-token
  checkpoint diff is cheaper to send than a KV-cache shard.
- Budgets stay per-role: each node keeps its own `[!CONSTRAINTS]` token ceiling
  and chunker behavior; the Dispatcher's HardwareFit factor routes steps to
  nodes that fit them whole.

## 12. Private mesh & trusted-friends pooling (v0.4.0 blueprint)

- **Trusted-friends-only pooling**: GPUs join the mesh only via explicit Ed25519
  pairing over a private Tailscale/WireGuard tailnet — no public federation
  directory, no relay, no internet-exposed nodes. Friends get stateless inference
  roles (`verifier`, `distiller`, `scribe`); code-execution workhorses stay local.
- **Hierarchical Squads (blueprint)**: one Architect per Squad, replicated
  Workhorse/Distiller roles, shared Sentinel; promotion/rebalancing as peers join or leave.
- **Conditional `[!RACE: n=2]` (blueprint)**: ambiguous steps go to two nodes;
  the Sentinel referees and only the winning diff enters the queue.
- **`DRAINING_NODE` ⏳ Finish & Leave (blueprint)**: a departing node completes
  its in-flight step while the Dispatcher re-scores around it.

## 13. Shadow Architect (v0.4.0–v0.5.0) — crash failover

A standby node can take over an Architect session without losing context: a
signed `#shadow=` invite token (no token, no shadow); a 30s heartbeat lease
(re-sign or state is reclaimed); incremental encrypted delta sync (<10 KB JSON
diffs only, end-to-end — the shadow never sees raw secrets); **STANDBY_ARMED**
auto-resume when the primary goes quiet past its lease; and
**PRIMARY_ONLINE_RECLAIM** priority handback when the original Architect returns
(the shadow drains like any `DRAINING_NODE`).

## 14. Signaling & receipts (v0.5.0)

- **$0 signaling**: P2P first, private Tailscale fallback — coordination never leaves your tailnet and never requires paid infrastructure.
- **2-of-2 ZK receipts**: sender and receiver both produce verifiable receipts for every dispatched step; a Squad proves a step ran without trusting any single node's word.

## 15. Security, moderation & the unified PWA (`/deck` + `/arena`)

One PWA, two surfaces: **/deck** (Fleet Command Deck — operate your Squads; since v0.6.2 fully i18n in 10 languages via `runner/deck/i18n.js` + locale bundles served at `/deck/locales/<lang>.json`, plus a 🔔 Notification Bay)
and **/arena** (per-role leaderboards and match view).

### Room Policy Manifest

Every room declares its rules up front: `minContextTokens` (joiners below the
bar are auto-downgraded to spectator), `localOnly` (no cloud-tier egress from
that room), and `auto-downgrade` behavior when a node's budget drops mid-session.

### Moderation ladder

- **Rookie Probation**: new members run in a read-only/limited-dispatch period.
- **Freeze Dispatch**: an admin can freeze a room's queue instantly (incident
  response without kicking anyone).
- **Spectator** mode, **Manual Kick**, and threshold-based **Auto-Kick** (e.g.,
  repeated THRASHING flags from the Meta-Observer).
- **Ed25519 + fingerprint bans**: keyed to device fingerprints, not just accounts —
  a new account on the same hardware doesn't launder the ban.

### Opt-in INPUT_LEASE remote control

A room host can grant temporary control of an input surface:

- **PID focus lock** — the lease is bound to a process ID; focus loss ends it.
- **Ghost cursor** — remote input renders as a distinct cursor, never impersonating
  the local user.
- **HUMAN_PRIORITY_PAUSE** — any local keystroke/movement instantly pauses the
  remote lease; batched `[!REQUEST_ACCESS]` prompts + a **Grants Manager** with
  7-day TTLs mean no permanent remote access, ever.

### /arena leaderboards

Per-role leaderboards (Architect / Scout / Workhorse / Verifier / Observer) with
**Apex badge caps at 250 / 500 / 2,500** wins per role, plus an **MVP & Clutch Save
ticker**. Sentinels are excluded from MVP scoring by design: the referee doesn't compete.

## 16. v0.4.5 → v0.6.0 core — director, ledger, leases, cockpit, quorum, cartridges, contrastive memory

All modules below are implemented and tested (`tests/v045-*`, `tests/v050-*`):

- **Voice Co-Director** (`extension/voice-director.js`) — parses `[!SAY:]` /
  `[!ASK_VOICE:]` from AI replies; redacts every utterance before speaking; the
  runner exposes signed `/audio/speak` + `/voice/note` seams.
- **Grand Ledger** (`extension/grand-ledger.js`) — merges shared checkpoints into
  a project → pinned-first tree with de-duplicated per-project roll-ups.
- **Antibody Store** (`extension/antibody-store.js`) — Sentinel failure signatures
  survive restarts; ≥2 fails suggests a heal, ≥4 quarantines the step.
- **Bandit Router** (`extension/bandit-router.js`) — UCB1 model selection over a
  bounded telemetry log.
- **Lease Manager** (`runner/lease-manager.mjs`) — file-scoped multiplayer leases;
  conflicts answer `409 LEASE_CONFLICT`; default TTL 15m.
- **Time-Lapse Ledger** (`extension/timelapse-ledger.js`) — bounded visual replay
  of Sentinel PASS verdicts.
- **v0.5.0 adds**: persistent TOFU pins (`tofu-pins.mjs` → `known-peers.json`,
  0600, CLI-only `--unpin`), Discord auto-ducking (`audio-bridge.mjs`), the
  loopback-gated Web Cockpit PWA (`/deck`), Quorum Gate, Adaptive Shift Mode
  (`shift-scheduler.mjs`), signed Skill Cartridges (`cartridge-loader.mjs` +
  `fence.js`), and `npm run setup`.
- **v0.6.0 adds** (`tests/v060-*`, all green): Monotonic Capability Envelopes;
  fence-free `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault; Smart-Quote &
  Completeness output guards; `[!API_LOCK]` contract guard; unbounded Architect
  archive (`architect-memory.mjs`) with contrastive top-2 `{antiPattern, fixPattern}`
  potential distillation and Ed25519-signed cartridge export
  (`POST /architect/cartridge/export`); crash-resume step journal (`step-journal.mjs`);
  multi-tab cloud slot routing + DOM rollover (`tab-orchestrator.js`,
  `v060-routes.mjs`, `v060-pass2-routes.mjs`); Selector Doctor; `/arena` benchmarker;
  `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`.

## 17. File map (v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director, grand-ledger, antibody-store, bandit-router, timelapse-ledger, popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg, bracket-slice.svg (README banner)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs + sandbox-runner.mjs + breakit-planner.mjs + api-index.mjs + lease-manager.mjs + deck-routes.mjs + deck/i18n.js (cockpit PWA module) + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs + cartridge-loader.mjs + v050-routes.mjs + architect-memory.mjs + step-journal.mjs + v060-routes.mjs + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs, bump-version.mjs, build-chromium/firefox.mjs · tests/ 31 test files (node --test tests/)
README.md             user guide + cheat-sheet · ARCHITECTURE.md this file · RECIPES.md hands-on rig recipes
```
