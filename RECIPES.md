# Truncador — Recipes

Hands-on setups from a solo desk to a friend-group compute squad — live pieces
marked as such, roadmap tails pointing at [ARCHITECTURE.md](ARCHITECTURE.md).

---

## Hardware → model pairings (copy-paste)

Three proven VRAM classes mapped to stack roles; every server binds `127.0.0.1`.

| VRAM | Rig | Stack role(s) | Model | Budget |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` or `Qwen3-4B` (Q4) | ≤1,800 tok preset |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; rec `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096 tok preset |
| 24 GB | 2× RTX 3060 | Local Architect + parallel Workhorses | `Qwen4-35B-A3B` `UD-Q4_K_XL` split across both cards; Workhorses `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |

```sh
# --- 8 GB Turing GTX 1080 → Verifier / Scout ----------------------------
llama-server -m Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf \
  -c 2048 --host 127.0.0.1 --port 4811   # gate caps prompts at 1,800 tok

# --- 12 GB RTX 4070 Ti / 3060 → Workhorse --------------------------------
llama-server -m Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf \
  -c 4096 --host 127.0.0.1 --port 4812
# Rec upgrade: Qwen4-35B-A3B UD-Q4_K_XL (~21 GB MoE, 3B active) — offload experts to RAM.

# --- 24 GB 2× RTX 3060 → Local Architect + parallel Workhorses ----------
# Mode A — Local Architect: Qwen4-35B-A3B UD-Q4_K_XL layer-split across cards
llama-server -m Qwen4-35B-A3B-UD-Q4_K_XL.gguf \
  --tensor-split 1,1 -c 8192 --host 127.0.0.1 --port 4820
# Mode B — parallel Workhorses: one Qwen2.5-Coder-14B per card (~9 GB each),
# serving split queues or conditional [!RACE: n=2] dispatch:
CUDA_VISIBLE_DEVICES=0 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4821
CUDA_VISIBLE_DEVICES=1 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4822
```

### Host / Sidecar tiers & thermal failover (v0.3.0 Pass 4)

Three scaling tiers, one fleet view — 👑 **Host** is the machine running the
runner (127.0.0.1:4815); 🛰️ **Sidecars** are peer boxes on your LAN/Tailscale
mesh that register over an Ed25519 ZK handshake (native node:crypto;
`POST /nodes/zk-challenge` → sign → `POST /nodes/zk-verify` → 5-min token).

| Tier | Rig | What runs there |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB desktop | Runner daemon + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | GTX 1080 8GB LAN/Tailscale box | `TRUNCADOR_NODES` peer; Verifier / Scout roles |
| 🛰️ Fleet | 2+ sidecars | `selectNodeForRole()` fans out; single-slot boxes stay sequential |

- **Thermal watchdog**: any node reporting `gpuTempC` above 82 °C is routed
  around automatically (`fallbackReason: "thermal_throttle"`); doctor/popup flag hot nodes ⚠️.

### v0.5.0 → v0.6.0 — one command to a ready stack

`npm run setup` runs tuner + doctor in one shot (GPU tier, llama-server plan,
`/deck` URL); `http://127.0.0.1:4815/deck` opens the Web Cockpit — SSE
Sentinel/Antibody feed, lease board, Time-Lapse scrubber, Topology/Briefing.

- **Adaptive Shift Mode** (`[!SHIFT_ROLE]`) hot-swaps Workhorse ↔ Architect
  under VRAM pressure — 0600 session ledgers, 2,400-token cap, circuit breaker.
- **Quorum & Graduated Cloud Rescue**: destructive steps need a 2-of-2 quorum;
  failures escalate Local → Cloud (redacted) → Human, never a silent retry.
- **v0.6.0**: crash-resume step journal, `/arena` benchmarker, contrastive
  Top-2 lesson distillation + signed cartridge export (`POST /architect/cartridge/export`).

---

## Recipe 1 — Solo: RTX 4070 Ti 12GB + Frontier Cloud Architect

**Live today.** The reference setup: a local Workhorse on an
RTX 4070 Ti, a frontier cloud model as Architect, Truncador gluing them.

### Hardware & roles

| Role | Model | Where | Budget |
|---|---|---|---|
| Architect | Frontier cloud (planning) | Cloud | n/a — plans only |
| Workhorse | Local 12GB model | RTX 4070 Ti | 4,096 tokens preset |

### Exact test & build workflow

```sh
# 1. Clone and verify the repo is green before touching anything
cd truncador
node --test tests/          # full suite: redactor, protocol, chunker, i18n, runner, nodes, sandbox…
node scripts/audit.mjs      # LOC ceiling, no dynamic HTML sinks, locale parity, icon wiring

# 2. Build both browser targets
node scripts/build-chromium.mjs   # → dist-chromium/ + dist-releases/truncador-*.zip + SHA256SUMS.txt
node scripts/build-firefox.mjs    # → dist-firefox/ + .zip/.xpi

# 3. Start the local daemon (keep TRUNCADOR_SECRET on this machine only)
node runner/truncador-runner.mjs
# → listening on http://127.0.0.1:4815, prints TRUNCADOR_SECRET=...

# 4. Load unpacked
#    Brave/Chrome: brave://extensions → Developer mode → Load unpacked → dist-chromium/
#    Firefox:      about:debugging#/runtime/this-firefox → Load Temporary Add-on → dist-firefox/manifest.json
```

### Session loop

1. Open the popup (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** →
   `RTX 4070 Ti — 4,096 tokens`. This writes `[!CONSTRAINTS]` and arms the
   chunker budget.
2. Paste the cloud Architect's plan into the Workhorse tab; over 4,096 tokens,
   **Chunk & Send** splits it into `[CHUNK i/N]` (🛑 / `Alt+Shift+K` cancels).
3. Every QA step goes through the Sentinel gate on the runner: PASS is silent,
   FAIL yields a ≤180-token redacted receipt. Two consecutive failures on the
   same `stepId+diffSignature` → `ESCALATION_REQUIRED` (the 3-Strike rule).
4. Before closing: **Deep Save** (≤1,200 tok) or **Compact Send** (≤180 tok);
   next day `[!STATELESS]` makes the model re-read instead of trusting memory.
5. If an AI handoff overrides your saved defaults, the top-docked **AI Override
   HUD** appears; locked axes are protected and everything auto-reverts.

---

## Recipe 2 — Mismatched multi-GPU rig (mining-riser friendly)

**Live core + blueprint tail.** The node registry, 🔒 Locked / 🔄 Dynamic role
routing and the `--network=none` Saboteur sandbox are live (ARCHITECTURE.md §10);
port/role pinning via `CUDA_VISIBLE_DEVICES` (§11) is the remaining blueprint.

**Rig:** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (x4 riser) + GTX 1080 8GB
(x1 riser) — Truncador treats three VRAM classes as *three nodes*, not one GPU.

### Live node cluster

Peers come from `TRUNCADOR_NODES` (JSON array or comma-separated URLs) or
`~/.config/truncador/nodes.json`, are probed over the wire (`GET /health` +
llama-server `/props`), and are served by the runner on `GET /nodes`:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` then routes deterministically: online nodes offering the
role with idle slots, locked specialists before dynamic fallbacks, ties broken
on more idle slots then id. Flip any node between 🔒 Locked and 🔄 Dynamic in
the popup's **Node Cluster** panel (Pro → Bridge), register/remove peers via
HMAC-signed `POST /nodes`, and sanity-check the stack with `node scripts/doctor.mjs`.

### Role pinning via `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Rules that make mismatched hardware work:

- **No tensor splitting over PCIe.** The only inter-node payload is <10 KB JSON
  diffs; a riser lane's latency never touches model weights.
- **Budgets stay per-role.** The Turing node keeps the 1,800-token preset and
  chunks aggressively; the Dispatcher's HardwareFit factor simply routes big
  steps to the 4070 Ti.
- **Verifier on the weakest card is fine** — QA steps are command runs, not
  generation. Keep the Saboteur (`--network=none` chaos replays) on the 1080:
  it only needs to prove offline degradation, nothing more.
- **No pipeline parallelism.** A 4,096-token checkpoint diff costs kilobytes;
  a KV-cache shard across x1 lanes costs milliseconds per token, forever.

---

## Recipe 3 — Overnight Away Mode & Saboteur → Audit → Modularize

**Live (v0.2.3+).** You leave; the Squad keeps working inside bounds and phones
you only when it needs a decision.

### Away Mode mechanics

- **cwd-locked stdin adapters**: every spawned session is pinned to its working
  directory (`POST /session/launch`) and fed via stdin slash commands — no step
  wanders into another project's tree.
- **Auto-KV Reset**: when a node's context crosses its budget, it hard-resets
  from the last Deep Save instead of degrading silently.
- **Diff-Hash Loop Breaker**: hashes each proposed diff; a hash repeat within a
  step is an automatic fail (this is the `diffSignature` half of the live
  2-Turn Escalation breaker — Away Mode just makes it unattended).
- **Atomic WIP Commits**: every accepted step lands as its own commit, so a
  crash overnight costs at most one step.
- **⏸ Pause & Shelve → ▶ Resume**: shelve the whole queue to disk; resume from
  the last checkpoint in the morning.
- **VRAM Yield + Anti-Cheat Safe-Mode**: before yielding VRAM the node
  checkpoints and verifies its own state hash; `yieldOnApps` (game launchers,
  render jobs) auto-suspends synthetic input + capture — anti-cheat sees an
  idle browser.

### Approval flow while you're away

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Nothing executes until approved; the queue freezes (Freeze Dispatch) rather than guessing.

### The Saboteur → Audit → Modularize loop

1. **Saboteur** replays last night's checkpoints in a `--network=none` sandbox
   and records every crash, hang, and silent degradation.
2. **Audit**: triage the receipts — each one is already ≤180 tokens and
   redacted, so the audit is a reading exercise, not an archaeology dig.
3. **Modularize**: any module that failed twice under sabotage gets split
   until each piece fits the ≤350 LOC ceiling *and* survives a clean replay.

### Disposable sandboxes for hostile experiments

- **Saboteur replays** run in a `--network=none` container *and* a disposable
  `git worktree` (`git worktree add --detach /tmp/sab-replay HEAD`): the replay
  gets its own checkout, and `git worktree remove --force` destroys it — a
  sabotaged tree never touches your working copy.
- **`[!LANG_ADVISOR]` PoC benchmarks**: language/library decisions are settled
  by throwaway proofs-of-concept in an isolated `/tmp/truncador-poc-*` directory;
  only the numbers return to the queue, and the repo is never written to.

---

## Recipe 4 — Friend-group compute squad & spot-rental pooling

**Live invite flow + v0.6.0 gates.** Four friends, four rigs
(plus occasionally rented spot GPUs), one Squad with fair accounting.

### Live today: mint an invite, friend joins in one command

```sh
# Host: mints a base64url token (host URL, node id, ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Squad formation

- Hierarchical 4–6 node Squad (ARCHITECTURE.md §12): one Architect (whoever has
  the frontier subscription), Workhorse/Distiller replicated across rigs, one
  shared Sentinel. Role promotion when a node fails: a clean-Distiller gets
  promoted to Workhorse for the session.
- Signaling is $0: P2P first, Tailscale fallback, Worker last resort.

### Spot-rental GPU pooling — making borrowed hardware safe

Rented spot GPUs are untrusted by default. Two mechanisms contain them:

- **Blind Receipt**: the renter node executes a step and returns only a
  redacted receipt (≤180 tokens, cloud-tier) plus a diff hash — redaction strips
  keys, PII, and network identifiers before anything crosses the wire.
- **`idleShutdownMinutes`**: every pooled node auto-releases after N minutes of
  queue silence, so a forgotten spot instance bills for minutes, not nights.
  The release is a `DRAINING_NODE` ⏳ Finish & Leave: in-flight step completes,
  countdown ETA publishes, queue re-scores around it.

### Shadow Architect crash failover (v0.5.0)

Mid-session, the Architect's machine dies. The standby takes over with zero re-typing (ARCHITECTURE.md §13):

1. Standby holds a signed `#shadow=` invite, syncing <10 KB encrypted JSON
   deltas on a 30s heartbeat lease.
2. Primary goes quiet past its lease → standby promotes itself
   (**STANDBY_ARMED** auto-resume) from the last synced checkpoint.
3. When the primary returns, **PRIMARY_ONLINE_RECLAIM** hands control back with
   priority; the ex-primary drains like any leaving node.
4. Since v0.5.0 both sides produce **2-of-2 ZK receipts** per dispatched step —
   the Squad proves what ran, and on which hardware, without trusting any member's word.

### Hot-Swap Cluster Playbook (v0.4.0 Pass 2C)

Swap a peer rig mid-session — hardware failure, spot reclaim, upgrade — without
losing role coverage:

1. **Drain the leaver.** HMAC-signed `POST /nodes` with
   `{"action":"remove","id":"rig-3060"}` (signing helper: `scripts/invite.mjs`).
   `selectNodeForRole()` re-scores at once — dynamic fallbacks cover the role;
   in-flight steps finish or reroute.
2. **Stand up the replacement.** Start its runner, then join with a minted
   invite: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815`
   (zk handshake → register). SSE `event: nodes` confirms on every observer.
3. **Identity swap = TOFU rejection.** Reusing a known id with a different
   Ed25519 key fails `POST /nodes` → `400 … Ed25519 key mismatch (TOFU pin)`.
   Verify the new fingerprint out-of-band, then `unpin(id)` via the registry API
   or restart the runner for fresh pins — no HTTP unpin route exists by design.
4. **Verify & prove.** `node scripts/doctor.mjs` + signed `GET /nodes?probe=0`
   (roles/slots, no re-probe); `npm run audit:logs` verifies the chained trail of
   every register/remove/reject — record the head mac off-box (SECURITY.md).

---

## Recipe 5 — AI Game Dev + Local Audio/SFX Worker & Co-op `$5` Server

**Live tooling (v0.4.0) + blueprint v0.3.0.** Ship a small co-op game with
the Squad: code stays modular, every asset passes a deterministic gate, and the
only rented hardware is a $5/mo VPS hosting authoritative matches.

### Live today: tune, bootstrap, and the Game Dev lint gate

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

The 🎮 **Game Dev** popup preset (Pro → Hardware Auto-Configure) injects the same
rules into `[!CONSTRAINTS]`: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Modular entity scripts (≤350 LOC each)

Game logic lives one file per entity/system — `player.gd`, `enemy_spawner.gd`,
`net_sync.gd` — each under the repo-wide 350 LOC ceiling, so the Cartographer
never flags a monolith. Godot `.gd` files are scanned like everything else.

### Observer frame QA + Saboteur fuzzing

- **Observer** (`[!VISUAL_ASSERT]`): after each accepted step it grabs frames
  and asserts invariants — player on ground, no clipping, HUD drawn. A failed
  assertion is a ≤180-token redacted receipt, same as any other QA step.
- **Saboteur** replays input/physics chaos in a `--network=none` sandbox: key
  spam during load, 10× dt spikes, packet-loss injection into the netcode sim.
  Offline degradation must be *proven*, not assumed (Recipe 3's loop).

### Audio/Asset Worker + deterministic Sentinel gate

A dedicated Audio/Asset Worker node renders SFX and bakes assets; the Sentinel
gate rejects non-deterministic output before it enters the repo. Checks are
pure math — no model calls, byte-stable inputs:

- RMS within −24…−6 dBFS per clip class (SFX hotter than ambience).
- LUFS-I within ±1 LU of the genre target; true-peak ≤ −1 dBTP.
- Duration inside spec ±5%; `.wav`/`.ogg` container + codec verified.

A re-render that shifts RMS by 0.1 dB fails the gate — meaning the *generator*
is non-deterministic. Fix the seed, not the asset.

### Co-op server: $5/mo VPS or ephemeral per match

The only rented piece is a lightweight **deterministic** authoritative server
(tick-locked, seed-verified state) on a $5/mo droplet-class VPS. Friends join
over Tailscale or a direct port; the server never holds secrets — Blind Receipt
semantics apply to every pooled node. For match-based play, spawn it
ephemerally and tear it down when the last player leaves: bills per hour.
