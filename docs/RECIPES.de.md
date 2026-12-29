> 🌐 [English](../RECIPES.md) · [README](README.de.md)

# Truncador — Rezepte

Praxisnahe Setups vom Solo-Schreibtisch bis zum Compute-Squad der Freundesrunde — live-Teile als solche markiert, Roadmap-Schwänze zeigen auf [ARCHITECTURE.md](ARCHITECTURE.de.md).

---

## Hardware → Modell-Pairings (Copy-Paste)

Drei bewährte VRAM-Klassen, gemappt auf Stack-Rollen. Jeder Server bindet `127.0.0.1`; das Sentinel-Gate deckelt Prompts auf das Preset-Budget jeder Rolle.

| VRAM | Rig | Stack-Rolle(n) | Modell | Budget |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` oder `Qwen3-4B` (Q4) | ≤1,800-Tok-Preset |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; empf. `Qwen4-35B-A3B` `UD-Q4_K_XL` | ≤4,096-Tok-Preset |
| 24 GB | 2× RTX 3060 | Lokaler Architect + parallele Workhorses | `Qwen4-35B-A3B` `UD-Q4_K_XL` über beide Karten verteilt; Workhorses `Qwen2.5-Coder-14B` ×2 | 8,192 ctx / ≤4,096 tok |

```sh
# --- 8 GB Turing GTX 1080 → Verifier / Scout ----------------------------
llama-server -m Qwen2.5-Coder-3B-Instruct-Q4_K_M.gguf \
  -c 2048 --host 127.0.0.1 --port 4811   # gate caps prompts at 1,800 tok

# --- 12 GB RTX 4070 Ti / 3060 → Workhorse --------------------------------
llama-server -m Qwen2.5-Coder-14B-Instruct-Q4_K_M.gguf \
  -c 4096 --host 127.0.0.1 --port 4812
# Rec upgrade: Qwen4-35B-A3B UD-Q4_K_XL (~21 GB) — MoE with 3B active params,
# so offload experts to RAM (--n-cpu-moe) and decode stays fast on 12 GB.

# --- 24 GB 2× RTX 3060 → Local Architect + parallel Workhorses ----------
# Mode A — Local Architect: Qwen4-35B-A3B UD-Q4_K_XL layer-split across cards
llama-server -m Qwen4-35B-A3B-UD-Q4_K_XL.gguf \
  --tensor-split 1,1 -c 8192 --host 127.0.0.1 --port 4820
# Mode B — parallel Workhorses: one Qwen2.5-Coder-14B per card (~9 GB each),
# serving split queues or conditional [!RACE: n=2] dispatch:
CUDA_VISIBLE_DEVICES=0 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4821
CUDA_VISIBLE_DEVICES=1 llama-server -m Qwen2.5-Coder-14B-Q4_K_M.gguf -c 4096 --port 4822
```

### Host-/Sidecar-Tiers & Thermal-Failover (v0.3.0 Pass 4)

Drei Skalierungs-Tiers, eine Flottenansicht — 👑 **Host** ist die Maschine, auf der der Runner läuft (127.0.0.1:4815); 🛰️ **Sidecars** sind Peer-Boxen in deinem LAN/Tailscale-Mesh, die sich per Ed25519-ZK-Handshake registrieren (natives node:crypto; `POST /nodes/zk-challenge` → sign → `POST /nodes/zk-verify` → 5-Minuten-Token).

| Tier | Rig | Was dort läuft |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB Desktop | Runner-Daemon + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | GTX 1080 8GB LAN/Tailscale-Box | `TRUNCADOR_NODES`-Peer; Verifier-/Scout-Rollen |
| 🛰️ Fleet | 2+ Sidecars | `selectNodeForRole()` fächert aus; Single-Slot-Boxen bleiben sequenziell |

- **Thermal-Watchdog**: Jeder Knoten, der `gpuTempC` über 82 °C meldet, wird automatisch umgeroutet (`fallbackReason: "thermal_throttle"`); doctor/popup markieren heiße Knoten mit ⚠️.

---

### v0.5.0 → v0.6.0 — ein Befehl zum fertigen Stack

`npm run setup` führt Hardware-Tuner und Stack-Check in einem Rutsch aus (GPU-Tier, llama-server-Plan, `/deck`-URL); öffne dann `http://127.0.0.1:4815/deck` für das Web-Cockpit — Live-SSE-Streams von Sentinel/Antibody, Lease-Board, ziehbare Time-Lapse-Leiste, Topology-/Briefing-Ansichten.

- **Adaptiver Shift-Modus** (`[!SHIFT_ROLE]`) hot-swap Workhorse ↔ Architect unter VRAM-Druck — Session-Ledger 0600, 2,400-Token-Limit, Breaker.
- **Quorum & progressives Cloud-Rescue**: destruktive Schritte brauchen ein 2-of-2-Quorum; Fehlschläge eskalieren lokal → Cloud (redigiert) → Mensch, ohne stille Retries.
- **v0.6.0**: Crash-Resume-Schritt-Journal, `/arena`-Benchmarker, kontrastive Top-2-Lessons-Destillation + signierter Cartridge-Export (`POST /architect/cartridge/export`).

---

## Rezept 1 — Solo: RTX 4070 Ti 12GB + Frontier-Cloud-Architect

**Heute live.** Das Referenz-Setup: ein lokaler Workhorse auf einer RTX 4070 Ti, ein Frontier-Cloud-Modell als Architect, Truncador klebt sie zusammen.

### Hardware & Rollen

| Rolle | Modell | Wo | Budget |
|---|---|---|---|
| Architect | Frontier-Cloud (Planung) | Cloud | n/a — plant nur |
| Workhorse | Lokales 12GB-Modell | RTX 4070 Ti | 4,096-Token-Preset |

### Exakter Test- & Build-Workflow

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

### Session-Loop

1. Popup öffnen (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`. Das schreibt `[!CONSTRAINTS]` und scharfstellt das Chunker-Budget.
2. Den Plan des Cloud-Architects in den Workhorse-Tab einfügen. Falls er über 4,096 Tokens hinausgeht, teilt **Chunk & Send** ihn in `[CHUNK i/N]` (Auto-Modus mit 1,5s Delay; 🛑 oder `Alt+Shift+K` bricht mid-stream ab).
3. Jeder QA-Schritt läuft durch das Sentinel-Gate auf dem Runner: PASS ist still, FAIL ergibt einen redigierten Beleg ≤180 Tokens. Zwei aufeinanderfolgende Fehlschläge am selben `stepId+diffSignature` → `ESCALATION_REQUIRED` (die 3-Strike-Regel).
4. Vor dem Schließen der Session: **Deep Save** (strukturiertes Schema ≤1,200 Tokens) oder **Compact Send** (≤180 Tokens). Am nächsten Tag den Handoff in einen frischen Kontext einfügen — `[!STATELESS]` lässt das Modell neu lesen, statt dem Gedächtnis zu vertrauen.
5. Überschreibt ein AI-Handoff deine gespeicherten Defaults, erscheint das top-docked **AI Override HUD**; gesperrte Achsen sind geschützt und alles revertiert automatisch.

---

## Rezept 2 — Mismatched Multi-GPU-Rig (mining-riser-freundlich)

**Live-Kern + Blueprint-Schwanz.** Die Node-Registry, das 🔒 Locked / 🔄 Dynamic Rollen-Routing und die `--network=none` Saboteur-Sandbox sind live (ARCHITECTURE.md §10); Port-/Rollen-Pinning via `CUDA_VISIBLE_DEVICES` (§11) ist der verbleibende Blueprint — die Föderations-Kleber ist noch nicht ausgeliefert.

**Rig:** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (x4-Riser) + GTX 1080 8GB (x1-Riser). Drei verschiedene VRAM-Klassen, drei PCIe-Lane-Breiten — der Punkt ist: Truncador behandelt sie als *drei Knoten*, nicht als eine GPU.

### Live Node-Cluster

Peers kommen aus `TRUNCADOR_NODES` (JSON-Array oder kommagetrennte URLs) oder `~/.config/truncador/nodes.json`, werden über die Wire geprobt (`GET /health` + llama-server `/props`) und vom Runner auf `GET /nodes` ausgeliefert:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` routet dann deterministisch: online Knoten, die die Rolle mit idle Slots anbieten, locked Spezialisten vor dynamic Fallbacks, Gleichstand geht auf mehr Idle-Slots, dann id. Klappen jeden Knoten im **Node Cluster**-Panel des Popups (Pro → Bridge) zwischen 🔒 Locked und 🔄 Dynamic um, registriere/entferne Peers via HMAC-signiertem `POST /nodes` und prüfe den Stack mit `node scripts/doctor.mjs`.

### Rollen-Pinning via `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Regeln, die mismatched Hardware funktionsfähig machen:

- **Kein Tensor-Splitting über PCIe.** Der einzige Inter-Knoten-Payload ist <10 KB JSON-Diffs (Checkpoints, Belege, Schritt-Ergebnisse). Die Latenz einer Riser-Lane berührt nie Modellgewichte.
- **Budgets bleiben pro Rolle.** Der Turing-Knoten behält das 1,800-Token-Preset und chunked aggressiv; der HardwareFit-Faktor des Dispatchers routet große Schritte einfach zur 4070 Ti.
- **Verifier auf der schwächsten Karte ist okay** — QA-Schritte sind Kommando-Ausführungen, keine Generierung. Lass den Saboteur (`--network=none` Chaos-Replays) auf der 1080: Er muss nur Offline-Degradation beweisen, nichts weiter.
- **Keine Pipeline-Parallelität.** Ein 4,096-Token-Checkpoint-Diff kostet Kilobytes; ein KV-Cache-Shard über x1-Lanes kostet für immer Millisekunden pro Token.

---

## Rezept 3 — Overnight Away Mode & Saboteur → Audit → Modularize

**Live (v0.2.3+).** Du gehst weg; der Squad arbeitet innerhalb der Grenzen weiter und meldet sich nur, wenn er eine Entscheidung braucht.

### Away-Mode-Mechanik

- **cwd-gesperrte stdin-Adapter**: Jede gespawnnte Session ist an ihr Arbeitsverzeichnis gepinnt (`POST /session/launch`) und wird per stdin-Slash-Kommandos gefüttert — kein Schritt kann in den Baum eines anderen Projekts wandern.
- **Auto-KV-Reset**: Wenn der Kontext eines Knotens sein Budget überschreitet, hard-resetet er vom letzten Deep Save, statt still zu degradieren.
- **Diff-Hash-Loop-Breaker**: hashet jeden vorgeschlagenen Diff; ein Hash-Doppel im selben Schritt ist ein automatischer Fail (das ist die `diffSignature`-Hälfte des live 2-Turn-Escalation-Breakers — Away Mode macht ihn nur unbeaufsichtigt).
- **Atomic WIP Commits**: Jeder akzeptierte Schritt landet als eigener Commit, ein Crash über Nacht kostet also höchstens einen Schritt.
- **⏸ Pause & Shelve → ▶ Resume**: Die ganze Queue auf die Platte shelve; morgens vom letzten Checkpoint aus resumen.
- **VRAM-Yield + Anti-Cheat-Safe-Mode**: Vor dem VRAM-Yield checkpointet der Knoten und verifiziert seinen eigenen State-Hash; `yieldOnApps` (Game-Launcher, Render-Jobs) pausiert synthetischen Input + Capture automatisch — der Anti-Cheat sieht einen idle Browser.

### Approval-Flow, während du weg bist

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Nichts wird ausgeführt, bis es genehmigt ist; die Queue friert ein (Freeze Dispatch), statt zu raten.

### Der Saboteur → Audit → Modularize Loop

1. **Saboteur** spielt die Checkpoints von letzter Nacht in einer `--network=none`-Sandbox ab und protokolliert jeden Crash, Hang und jede stille Degradation.
2. **Audit**: Die Belege triagieren — jeder ist bereits ≤180 Tokens und redigiert, also ist das Audit eine Leseübung, kein Archäologie-Grabungsstück.
3. **Modularize**: Jedes Modul, das unter Sabotage zweimal fehlschlug, wird gesplittet, bis jedes Teil das ≤350-LOC-Ceiling *und* ein sabotage-Replay sauber übersteht. Kleine Dateien sind die Reparatur; das Ceiling erzwingt sie.

### Wegwerf-Sandboxes für feindliche Experimente

- **Saboteur-Replays** laufen in einem `--network=none`-Container *und* einem Wegwerf-`git worktree` (`git worktree add --detach /tmp/sab-replay HEAD`): Das Replay bekommt seinen eigenen Checkout, und `git worktree remove --force` zerstört ihn — ein sabotierter Baum berührt deine Working Copy nie.
- **`[!LANG_ADVISOR]` PoC-Benchmarks**: Sprach-/Bibliotheksentscheidungen werden durch Wegwerf-Proofs-of-Concept in einem isolierten `/tmp/truncador-poc-*`-Verzeichnis entschieden; nur die Zahlen kehren in die Queue zurück, und in das Repo wird nie geschrieben.

---

## Rezept 4 — Compute-Squad der Freundesrunde & Spot-Rental-Pooling

**Live Invite-Flow + v0.6.0-Gates.** Vier Freunde, vier Rigs (plus gelegentlich gemietete Spot-GPUs), ein Squad mit fairer Abrechnung.

### Heute live: Ein Invite prägen, Freund kommt mit einem Befehl bei

```sh
# Host: erzeugt ein base64url-Token (Host-URL, Node-ID, frisches ZK-Key pair, Runner-Secret,
# Ablaufdatum) + druckt die exakte Join-Zeile; --stream=<room> hängt Live-Schritt-Kommentare an.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Squad-Formation

- Hierarchischer 4–6-Knoten-Squad (ARCHITECTURE.md §12): ein Architect (wer auch immer das Frontier-Abo hat), Workhorse/Distiller über die Rigs repliziert, ein geteilter Sentinel. Rollen-Promotion, wenn ein Knoten ausfällt: Ein sauberer Distiller wird für die Session zum Workhorse promoted.
- Signaling ist $0: P2P zuerst, Tailscale-Fallback, Worker letzte Instanz.

### Spot-Rental-GPU-Pooling — geliehenes Hardware sicher machen

Gemietete Spot-GPUs sind per Default nicht vertrauenswürdig. Zwei Mechanismen containen sie:

- **Blind Receipt**: Der Mieter-Knoten führt einen Schritt aus und gibt nur einen redigierten Beleg zurück (≤180 Tokens, Cloud-Tier) plus einen Diff-Hash — Redaction schneidet Keys, PII und Netzwerk-Identifikatoren ab, bevor etwas die Wire überquert.
- **`idleShutdownMinutes`**: Jeder gepoolte Knoten gibt nach N Minuten Queue-Stille automatisch frei, damit eine vergessene Spot-Instanz Minuten und nicht Nächte abrechnet. Die Freigabe ist ein `DRAINING_NODE` ⏳ Finish & Leave: In-Flight-Schritt wird fertig, Countdown-ETA publiziert, Queue bewertet drumherum neu.

### Shadow-Architect-Crash-Failover (v0.5.0)

Mid-Session stirbt die Maschine des Architect. Der Standby übernimmt ohne erneutes Tippen (ARCHITECTURE.md §13):

1. Der Standby hält einen signierten `#shadow=`-Invite und synct <10 KB verschlüsselte JSON-Deltas auf einem 30s-Heartbeat-Lease.
2. Der Primär wird über sein Lease hinaus still → der Standby befördert sich selbst (**STANDBY_ARMED** auto-resume) vom letzten gesyncten Checkpoint.
3. Kehrt der Primär zurück, gibt **PRIMARY_ONLINE_RECLAIM** die Kontrolle mit Priorität zurück; der Ex-Primär drainet wie jeder gehende Knoten.
4. Ab v0.5.0 erzeugen beide Seiten **2-of-2-ZK-Belege** pro dispatched Schritt, sodass der Squad beweisen kann, was lief — und auf welcher Hardware — ohne dem Wort eines einzelnen Mitglieds zu vertrauen.

### Hot-Swap-Cluster-Playbook (v0.4.0 Pass 2C)

Tausche einen Peer-Rig mid-Session aus — Hardware-Defekt, Spot-Reclaim, Upgrade — ohne Rollenabdeckung zu verlieren:

1. **Den Scheidenden drainen.** HMAC-signiertes `POST /nodes` mit `{"action":"remove","id":"rig-3060"}` (Signing-Helper: `scripts/invite.mjs`). `selectNodeForRole()` bewertet sofort neu — dynamic Fallbacks decken die Rolle; In-Flight-Schritte enden oder werden umgeleitet.
2. **Den Ersatz aufsetzen.** Seinen Runner starten, dann mit einem gepresstem Invite beitreten: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815` (ZK-Handshake → Register). SSE `event: nodes` bestätigt bei jedem Observer.
3. **Identity-Swap = TOFU-Rejection.** Eine bekannte id mit einem anderen Ed25519-Key wiederzuverwenden, lässt `POST /nodes` scheitern → `400 … Ed25519 key mismatch (TOFU pin)`. Verifiziere den neuen Fingerprint out-of-band, dann `unpin(id)` über die Registry-API oder starte den Runner für frische Pins neu — einen HTTP-Unpin-Route gibt es per Design nicht.
4. **Verifizieren & beweisen.** `node scripts/doctor.mjs` + signiertes `GET /nodes?probe=0` (Rollen/Slots, kein Re-Probe); `npm run audit:logs` verifiziert die gechainte Spur jedes register/remove/reject — notiere den Head-Mac off-Box (SECURITY.md).

---

## Rezept 5 — AI Game Dev + Lokaler Audio/SFX-Worker & Co-op `$5` Server

**Live-Tooling (v0.4.0) + Blueprint v0.3.0.** Baue ein kleines Koop-Spiel mit dem Squad: Code bleibt modular, jedes Asset passiert ein deterministisches Gate, und die einzige gemietete Hardware ist ein $5/mo-VPS, der autoritative Matches hostet.

### Heute live: Tune, Bootstrap und das Game-Dev-Lint-Gate

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

Das 🎮 **Game Dev**-Popup-Preset (Pro → Hardware Auto-Configure) injiziert dieselben Regeln in `[!CONSTRAINTS]`: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Modulare Entity-Skripte (≤350 LOC jedes)

Spiellogik lebt ein Datei pro Entity/System — `player.gd`, `enemy_spawner.gd`, `net_sync.gd` — jede unter dem repo-weiten 350-LOC-Ceiling, also markiert der Cartographer nie einen Monolithen und jedes Saboteur-Replay bleibt billig. Godot `.gd`-Dateien werden wie alles andere gescannt.

### Observer-Frame-QA + Saboteur-Fuzzing

- **Observer** (`[!VISUAL_ASSERT]`): Nach jedem akzeptierten Schritt holt er Frames und sichert Invarianten ab — Spieler auf dem Boden, kein Wand-Clipping, HUD gezeichnet, keine schwarzen Frames. Eine fehlgeschlagene Assertion ist ein redigierter Beleg ≤180 Tokens, wie jeder andere QA-Schritt auch.
- **Saboteur** spielt Input-/Physik-Chaos in einer `--network=none`-Sandbox ab: Key-Spam beim Laden, 10× dt-Spikes, Packet-Loss-Injection in die Netcode-Sim. Offline-Degradation muss *bewiesen* sein, nicht angenommen (der Loop aus Rezept 3).

### Audio/Asset-Worker + deterministisches Sentinel-Gate

Ein dedizierter Audio/Asset-Worker-Knoten rendert SFX und bäckt Assets; das Sentinel-Gate weist nicht-deterministischen Output ab, bevor er ins Repo gelangt. Die Checks sind reine Mathematik — keine Modellaufrufe, byte-stabile Inputs:

- RMS innerhalb −24…−6 dBFS pro Clip-Klasse (SFX lauter als Ambience).
- LUFS-I innerhalb ±1 LU des Genre-Ziels; True-Peak ≤ −1 dBTP.
- Dauer innerhalb Spec ±5%; `.wav`/`.ogg`-Container + Codec verifiziert.

Ein Re-Render, der RMS um 0,1 dB verschiebt, failt das Gate — heißt: Der *Generator* ist nicht-deterministisch. Repariere den Seed, nicht das Asset.

### Koop-Server: $5/mo-VPS oder ephemeral pro Match

Das einzige gemietete Teil ist ein leichtgewichtiger **deterministischer** autoritativer Server (tick-gesperrt, seed-verifizierter State) auf einem $5/mo-Droplet-Klassen-VPS. Freunde treten über Tailscale oder einen direkten Port bei; der Server hält nie Secrets — Blind-Receipt-Semantik gilt für jeden gepoolten Knoten. Für matchbasiertes Spiel spawne ihn ephemeral und reiß ihn ab, wenn der letzte Spieler geht (`idleShutdownMinutes`-Style): abrechnung pro Stunde, nicht pro Monat.
