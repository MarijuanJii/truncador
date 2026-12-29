> 🌐 [English](../ARCHITECTURE.md) · [README](README.de.md)

# Truncador — Architektur

**v0.6.0** Designreferenz. Jede Komponente unten gehorcht den zwei harten Constraints dieses Codebase: **≤350 LOC pro Datei** (erzwungen durch `scripts/audit.mjs`) und **null npm-Laufzeitabhängigkeiten** (nur Node-Built-ins + Browser-Web-APIs). Roadmap-Abschnitte sind vorwärtsgerichtete Blueprints; der v0.6.0-Kern (Passes 1–2) ist vollständig implementiert und in `tests/` getestet.

## 1. Der 6-Rollen-autonome Stack

Sechs Rollenverträge bilden den operationellen Kern — ein *Rollenvertrag* ist ein Direktivenbündel plus Verifikationspflicht, kein separater Prozess. Rollen komponieren: ein physisches Modell kann über Turns mehrere Hüte tragen, aber nie innerhalb desselben Turns. Mindest- vs. empfohlene Modelle pro VRAM-Klasse stehen in [RECIPES.md](RECIPES.de.md).

| # | Rolle | Vertrag |
|---|---|---|
| 1 | **Architect** | Direktor / Planer. Plant, zerlegt, emittiert `[!STEP_CONFIG]` / `[!ROADMAP]`. Editiert niemals direkt Code; besitzt die Queue-Reihenfolge. |
| 2 | **Scout** | Repo-Mapper & AST/Log-Augen. Kartiert Projektstruktur, Test-Runner und Runtime vor jedem Edit; führt den Read-only-Pre-Flight-Check aus (§2). |
| 3 | **Workhorse** | Führt einen Schritt nach dem anderen im eigenen Hardware-Budget aus. Meldet `+ Added / ~ Changed / ! Gotchas`, frei assoziiert nie. |
| 4 | **Verifier** | Diff- & zweiachsiger `Severity × Intent` Security-Kritiker. Führt den Schrittbefehl aus und nichts sonst — kein DOM, keine Meinungen. Emittiert `{ code, stdout, stderr }` über einen injizierten `exec`-Seam, damit Tests hermetisch bleiben (`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | Browser-DOM-Scrubbing & visuelle Augen via `📸 Snap Tab`. Behauptet visuellen Zustand mit `[!VISUAL_ASSERT]`, statt textlichen Aussagen über gerenderte Ausgabe zu vertrauen. Paart sich mit den steckbaren Reload-/Click-"Händen" des Runners für UI-Selbsttests (§7). |
| 6 | **Sentinel** | Der kanonische Schiedsrichter — deterministischer Code, nie ein Prompt. Fasst als PASS oder als chirurgischen FAIL-Beleg ≤180 Tokens zusammen, redigiert durch TruncadorRedactor, damit Secrets die Maschine nie verlassen. Besitzt die maßgebliche `ISO-8601`-Uhr, das X/X-DAG-Barriere, Quarantäne-Debatten und 2-Turn Escalation (§7). |

Auxiliäre Personas legen sich mit demselben Vertragstil über die sechs Kernrollen: **Distiller** (komprimiert jeden Payload auf ≤180 Tokens, ohne entscheidungsrelevante Fakten zu verlieren — der Kompressor hinter Compact Send), **Saboteur** (Chaos-Tester: spielt Checkpoints in einer `--network=none`-Sandbox ab, um graceful Offline-Degradation zu beweisen), **Meta-Observer** (zapft den `⟨think⟩`-Stream des Modells ab; die Detektoren FACT_PIN und THRASHING melden an den Dispatcher, nie mid-Turn) und **Scribe** (hält README/ARCHITECTURE/RECIPES und Locale-Bundles konsistent zum ausgelieferten Verhalten; Parität ist audit-erzwungen).

## 2. Der 3-stufige Pre-Flight-Readiness-Handshake (`truncador.qa.json`)

Gegen einen unbekannten Rig wird nichts ausgeführt. Vor dem ersten QA-Schritt einer Session führt Truncador einen dreistufigen Handshake aus:

1. **Scout-Autoprobe** — Read-only-Scan von Projekt + Runtime: Paketmanager, Test-Runner, Node-Version, GPU/VRAM-Klasse, Browser-Ziele und welche QA-Oberflächen existieren (Extension / Web / Desktop / CLI). Keine Writes, keine Installs.
2. **Auto-Konfiguration von `truncador.qa.json`** — Die Probeergebnisse kompilieren zu einem Treffer-Match: jede Oberfläche bekommt ihren Driver (Extension → `content.js`-Injection; Web → DOM-Scrub mit Allowlist-Hosts; Desktop → runner-gespawnnter Harness; CLI → `node --test` + Audit), plus Token-Budgets pro Rolle und Sandbox-Flags. Die Datei ist die einzige Quelle der Wahrheit, die das Sentinel-Gate bei jedem Dispatch liest.
3. **Scoped-Consent-Card mit einem Klick** — Der Nutzer sieht exakt, was probed wurde und was laufen wird, mit aufgelisteten Scopes; ein Klick scharfstellt. Der 🛑 Kill Switch (`Alt+Shift+K`) ist *vor* der Ausführung des ersten Schritts scharfgestellt — ein Stopp ist immer nur einen Tastendruck entfernt.

Den Handshake nach Hardware- oder Stack-Änderungen erneut auszuführen ist billig und idempotent; `truncador.qa.json`-Diffs sind <10 KB JSON wie jeder andere Payload.

## 3. Dispatcher: non-preemptive Ticks + gewichtete Queue

Der Dispatcher unterbricht niemals einen laufenden Schritt. Er schreitet auf **Ticks** vor — begrenzte Scheduling-Gelegenheiten zwischen Schritten — und sortiert die wartende Queue nach einem gewichteten Score aus 4 Faktoren um:

| Faktor | Bedeutung | Richtung des Gewichts |
|---|---|---|
| **Unblocks** | Wie viele wartende Schritte dieser Schritt freilegt (Dependency-Fan-out). | Mehr freigeschaltet → höhere Priorität. |
| **Retry** | Anzahl aufeinanderfolgender Fehlschläge für dasselbe `stepId+diffSignature`. | Ein Retry erlaubt; ein zweiter Fehlschlag löst 2-Turn Escalation (`ESCALATION_REQUIRED`) aus und der Schritt verlässt die Queue. |
| **HardwareFit** | Geschätzte Tokens vs. Budget des Knotens (RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom). | Schritte, die ganz passen, schlagen Schritte, die Chunking brauchen. |
| **Aging** | Zeit seit dem letzten Dispatch. | Verhindert Verhungern von Schritten mit niedrigem Score. |

Tick-Semantik: Bei jedem Tick der Dispatcher (a) fertige Schritt-Ergebnisse einsammelt, (b) Scores neu berechnet, (c) pro Knoten höchstens einen neuen Schritt zulässt und (d) Kill Switches sofort beachtet — `TRUNCADOR_KILL` sigkillt verfolgte Prozessgruppen unabhängig von der Tick-Phase. Non-Preemption ist absichtlich: Preemption mid-Step produziert halbangewandte Diffs, die der Sentinel ohnehin schlichten müsste.

## 4. Wire-Protokoll (`extension/protocol.js`)

- Konfigurierbares Kommando-Präfix — `[!` kanonisch; `::` und `@trunc:` akzeptiert.
- Kanonische Tags: nackte Schalter (`[!ROADMAP]`) und Doppelpunkt-Formen (`[!CADENCE:]`).
- `[!STEP_CONFIG]` parst 3 Achsen (Kontexttiefe, Output-Budget, Tool-Zugriff) mit **unabhängigen Achsen-Locks** — eine gesperrte Achse übersteht jeden späteren Handoff unberührt — und Closed-Enum-Validierung der Werte.
- Wire-Tags sind IMMER Englisch, unabhängig von der UI-Sprache; i18n berührt nur menschenlesbare Labels (`data-i18n` + Locale-Bundles).
- Ein dynamischer Backtick-Fence-Sanitizer normalisiert Model-Output, bevor er gespeichert oder weitergeleitet wird, damit verschachtelte Code-Fences das Checkpoint-Schema nicht korrumptieren können.
- `[!THINKING: off|low|med|high|auto]` — Reasoning-Effort-Regler mit Closed-Enum-Validierung (`formatThinking` / `parseThinkingLevel`); unbekannte Level werfen einen Fehler.
- Jeder `[!CONSTRAINTS]`-Payload endet mit `style=extract_not_golf`: das Wire-Pendant zur Anti-Golf-Regel des Audits — keine Zeile darf 3+ Top-Level-Anweisungen außerhalb von `for (`-Köpfen packen.

## 5. Redaction-Stufen (`extension/redactor.js`)

| Stufe | Regeln | Wann angewendet |
|---|---|---|
| **local** (Standard) | API-Keys (`sk-`, `ghp_`, `AIza…`), `Bearer`-Tokens, PEM/OpenSSH/PGP-Blöcke, `api_key=`-Zuweisungen, Home-Pfade. | Jeder Save und jeder Export — nichts Unredigiertes berührt je den Speicher. |
| **cloud** | Kommt PII + Netzwerk-Identifikatoren hinzu: E-Mails, `.internal` / `.local` / `.lan` / `.corp` / `home.arpa`-Hosts. | Alles, was die Maschine verlässt (Handoff-Kopie, Runner-Dispatch). |

Das Sentinel-Gate wiederverwendet denselben Redactor auf FAIL-Belegen (`redactString`), mit einem zweiten harten Cap nach der Redaction, weil `[REDACTED]`-Marker Texte verlängern. Token-Schätzungen sind bewusst billig und konsistent: `ceil(chars/4)` im Runner, `ceil(chars/3.6)` im Chunker/Popup-Budget-Pfad.

## 6. Lokaler Orchestrierungs-Daemon (`runner/truncador-runner.mjs`)

- HTTP + SSE Server, gebunden an **nur 127.0.0.1**, Standard-Port **4815** (`TRUNCADOR_PORT` überschreibt; Tests nutzen ephemeren Port 0).
- Auth: HMAC-SHA256 `X-Truncador-Sig` über `${ts}.${method}.${path}.${body}` mit `X-Truncador-Timestamp`, ≤60s Replay-Fenster, `timingSafeEqual`.
- Audit: Append-only `audit.jsonl`, rotiert bei 5 MB → `audit.1.jsonl`, die letzten 50 Events bleiben im RAM für das HUD.
- Nebenläufigkeit: serialisierter FIFO-Mutex um Sentinel-Gate-Runs; idempotenter Dispatch via `idempotencyKey`; 20s Token-Stall-Watchdog (AbortController); detached Spawn + `process.kill(-pid)` Prozessgruppen-Cleanup bei `TRUNCADOR_KILL` / Shutdown.
- **Sentinel-Gate-Pipeline** (`sentinel-gate.mjs`): Verifier führt den Schritt aus → Sentinel emittiert `[PASS]` oder einen chirurgischen FAIL-Beleg (nur fehlschlagende Zeilen, ≤12 Zeilen, ≤180 Tokens, redigiert) → Architect entscheidet `CONTINUE`, `RETRY_ALLOWED` oder `ESCALATION_REQUIRED`. Der Breaker-Key ist `${stepId}|${diffSignature}`: ein unveränderter Diff, der zweimal fehlschlägt, stoppt den Run.

## 7. Sentinel: der deterministische Kern

Der Sentinel ist reiner Node.js/Extension-Code — `0` VRAM, `0` LLM-Tokens. Vier Garantien besitzt er unmittelbar selbst:

- **Maßgebliche `ISO-8601`-Uhr.** Jeder Beleg, jedes Audit-Event und jeder Checkpoint-Stempel nutzt die Uhr des Sentinel; Modelle datieren nie selbst. Die Timestamp-Reihenfolge in `audit.jsonl` ist daher vertrauenswürdig, selbst wenn ein Modell einen halluziniert.
- **X/X-DAG-Barriere.** Schritte liegen in einem Dependency-DAG; nachgelagerte Schritte entsperren erst, wenn alle X von X Vorbedingungen melden. Keine partiellen Entsperren, keine rennenden Abhängigkeiten — die Barriere wird bei jedem Tick neu geprüft.
- **Zweiachsige Quarantäne-Debatte.** Wenn Verifier oder Meta-Observer einen verdächtigen Diff/die verdächtige Ausgabe markieren, ruft der Sentinel eine Debatte auf zwei unabhängigen Achsen zusammen — **Severity** (Blast Radius, falls real) × **Malicious Intent** (adversariale Injection vs. ehrlicher Irrtum) — während das verdächtige Artefakt in einer `--network=none --read-only --cap-drop=ALL`-Sandbox isoliert wird. Beide Achsen müssen passieren, um es zurück in die Queue zu stellen; schon eine einzelne heiße Achse löst sofort 2-Turn Escalation aus.
- **Soft-Skip-UI-QA-Vertagung.** UI-Schritte, deren Harness-Fehler *unvorhergesehen* sind (Selector-Drift, unerwarteter Modal, Re-Render mid-Assertion), werden durch das Soft-Skip-Gate vertagt: markiert als SKIPPED — kein Turn verbrannt, keine Escalation — und einer finalen `[!TEST_WALKTHROUGH]`-Checkliste für menschliche Augen angehängt. Deterministische Fehlschläge (Test-Exit-Codes, rotes Konsole) soft-skippen nie.

Der **Hände + Augen**-Loop reitet auf diesen Garantien: Observer (`content.js` DOM-Map + `📸 Snap Tab`) liefert die Augen; `truncador-runner` liefert steckbare Reload-/Click-/Type-Hände; Sentinel schlichtet die Snapshots durch das Gate oben.

## 8. AI Override HUD (`extension/popup-override-hud.js`)

Ein persistenter **top-docked Banner — nie ein Modal** — der angezeigt wird, wenn ein AI-Handoff gespeicherte Baseline-Defaults überschreibt (`[!STATELESS]`, `[!CONSTRAINTS]`, `[!AUTO_DECIDE]`, `[!STEP_CONFIG]`, `[!NEXT_TURN_CONFIG]`).

- **Baseline-Snapshot**: wird aus den Einstellungen erfasst, bevor irgendein Override wirkt.
- **Locked-Axis-Schutz**: im Baseline gesperrte Achsen werden nie von einem eingehenden Handoff überschrieben.
- **Auto-Revert**: bei Task-Abschluss oder Crash-Reopen kehren die gespeicherten Defaults zurück.
- **Waisen-Wiederherstellung**: Zustand unter `truncador_ai_override_state` wird bei der Popup-Init abgeglichen, damit eine abgestürzte Session das HUD nicht stranded.

## 9. Auto-AI Orchestrator Bridge & Session Deck (v0.2.3-dev)

Die 🤖 **Auto-AI Orchestrator**-Karte des Popups (`extension/popup-bridge.js`) verwandelt die Extension in eine begrenzte Dispatch-Konsole. Den Toggle einzuschalten snapshottet deinen letzten Deep Save als `preAutoDeepSnapshot`, scharfstellt das Override HUD (§8) mit `{ autoDecide: true }` und zeigt eine Live-Bridge-Status-Pill. Ausschalten — oder **Revert & Stop Now** drücken — ruft `reconcileAutoRunCheckpoint()` auf (`extension/popup-deepsave.js`), das das gepinnte Vor-Run-Ziel mit dem verifizierten Nach-Run-Zustand zu einem neuen `ds-*-merge`-Checkpoint zusammenführt; ist der Snapshot weg, rollt es sauber zurück, statt etwas zu schreiben.

Auf der Runner-Seite besitzt `runner/session-deck.mjs` die Sessions:

- **`POST /session/launch`** spawnnt `opencode` mit gepinntem `{ cwd }` (validiert auf Existenz und Verzeichnis), deterministischer `sess-NNN`-id + PID, detacheder Prozessgruppe und einer Warnung bei Kollision des geteilten cwd.
- **`POST /session/cmd`** schreibt `/new`, `/compact`, `/undo` oder `/status` — strikt in die stdin der Ziel-Session, nichts sonst. Unbekannte Sessions, doppelte ids und nicht unterstützte Kommandos werden mit 400 abgelehnt.
- Das Popup signiert jeden Aufruf (einschließlich `GET /health`) mit demselben HMAC-SHA256-Schema wie §6 via `extension/runner-client.js` (Web Crypto im Browser).

Die Slash-Kommando-Leiste ist an die aktive `sessionId` gebunden; Bridge-Health wird alle 5 s abgefragt. Tests: `tests/bridge-session.test.js`.

## 10. Node-Cluster & Rollen-Routing (v0.3.0-dev)

Live-Kern in `runner/node-registry.mjs`: ein Rig wird zur Flottenansicht, ohne sich als eine große GPU auszugeben.

- **Peer-Discovery**: Env `TRUNCADOR_NODES` (JSON-Array oder kommagetrennte URLs), gemerged mit `~/.config/truncador/nodes.json`; `probeNode()` trifft das `GET /health` jedes Peers plus llama-server `/props` → Status (`online`/`offline`), GPU-Modell, VRAM MiB, `slotsTotal`/`slotsIdle`.
- **Endpoints**: `GET /nodes` und `POST /nodes` (Registrierung · Heartbeat · Entfernen) auf dem Runner — dasselbe HMAC-Schema wie §6; jede Mutation wird über SSE gebroadcastet (`event: nodes`).
- **Deterministischer Rollen-Router** `selectNodeForRole(role)`: online Knoten, die die Rolle mit idle Slots anbieten; `roleMode: "locked"`-Spezialisten schlagen `"dynamic"`-Fallbacks, Gleichstand geht auf mehr `slotsIdle`, dann id — dieselbe Flotte routet immer gleich. `{ acquire: true }` reserviert einen Slot (`max_subagents = total_slots`, single-slot-llama-server-bewusst).
- **Popup-Steuerung**: `extension/popup-nodes.js` (Pro → Bridge) rendert Live-Health-Badges, 👑/🛰️-Tier-Badges und eine Thermal-Pill und klappt einen Knoten mit einem Klick zwischen 🔒 Locked und 🔄 Dynamic um — strikt gebaut mit `createElement` + `textContent`.
- **Host/Sidecar-Tiers & Thermal-Failover (Pass 4)**: Knoten tragen `tier: "host"|"sidecar"` (der eigene Runner-Eintrag ist der Host; explizites Tier gewinnt, kaputtes Tier wirft) und `gpuTempC`, geprobt aus dem `/health` jedes Peers (lokale Kiste via gecachtem, non-blocking nvidia-smi-Reader). `selectNodeForRole()` bevorzugt kühle Knoten; übersteigt jeder Kandidat 82 °C, gibt er trotzdem den besten heißen Knoten mit `fallbackReason: "thermal_throttle"` zurück — Verfügbarkeit zuerst, nie stilles Verhungern. Peer-Registrierung ist durch einen Ed25519-ZK-Handshake gated (`runner/zk-peer-auth.mjs`, natives node:crypto): `POST /nodes/zk-challenge` → der Client signiert die Challenge-Nachricht mit seinem privaten Schlüssel → `POST /nodes/zk-verify` prüft die Signatur und stellt ein 5-Minuten-Token aus; Nonces sind einmalig nutzbar (Replay-Guard), Challenges laufen nach 60 s ab.

### Saboteur-Sandbox & Observer-Probe

- **`runner/sandbox-runner.mjs`**: begrenzte Test-Batches laufen in einer Wegwerf-Rootless-Podman-Container (Docker-Fallback) — Read-only-Repo-Mount, tmpfs-Scratch, `--network=none --memory=512m --cpus=1`, ≤30s Wall-Cap. Kein Runtime vorhanden → `sandbox_unavailable`; es gibt niemals einen unsandboxed Host-Fallback.
- **`runner/observer-probe.mjs`**: ein Screenshot (≤4 MB) wird zu einem ≤180-Token-Verdikt `{pass, summary, issues[]}`, geroutet an den Knoten, der die Rolle `observer` via `selectNodeForRole()` bewirbt.
- **Tooling**: `scripts/doctor.mjs` druckt eine ✅/⚠️/❌-Stack-Checkliste (Runner, llama-server-Slot-Headroom, GPU, Sandbox-Readiness) in ~1,5s; `scripts/bump-version.mjs` bewegt alle fünf versionierten Dateien im Lockstep, und das Audit prüft diesen Lockstep bei jedem Lauf erneut.

## 11. Hardware-Skalierung (v0.3.0) — mismatched Multi-GPU-Rigs

Das Designziel: heterogene GPUs (z. B. RTX 4070 Ti + RTX 3060 + GTX 1080 8GB auf x1/x4-Mining-Riser-Lanes) bilden einen Squad **ohne** vorzugeben, eine große GPU zu sein.

- **Port-/Rollen-Pinning via `CUDA_VISIBLE_DEVICES`**: jede Rolle ist an einen physischen Device-Index gepinnt; der Workhorse migriert nie mid-Step.
- **<10 KB JSON-Diffs** sind der einzige Inter-Knoten-Payload. Kein Tensor-Splitting über PCIe — null Pipeline-Parallelität über Riser-Lanes, denn ein 4,096-Token-Checkpoint-Diff ist billiger zu senden als ein KV-Cache-Shard.
- Budgets bleiben pro Rolle: jeder Knoten behält sein eigenes `[!CONSTRAINTS]`-Token-Ceiling und Chunker-Verhalten; der HardwareFit-Faktor des Dispatchers routet Schritte an Knoten, auf denen sie ganz passen.

## 12. Squads & Federation (v0.4.0)

- **Hierarchische 4–6-Knoten-Squads**: ein Architect pro Squad, Workhorse/Distiller-Rollen repliziert, Sentinel geteilt. Rollen-Promotion bei Ausfall und Rebalancing, wenn Knoten beitreten oder gehen.
- **Bedingtes `[!RACE: n=2]`**: für mehrdeutige Schritte wird derselbe Schritt an zwei Knoten dispatched; der Sentinel schlichtet und nur der Gewinner-Diff geht in die Queue — Rennen ist bedingt, nicht Default, damit die Kosten begrenzt bleiben.
- **`DRAINING_NODE` ⏳ Finish & Leave**: ein Knoten, dem Leave aufgetragen wird, beendet seinen laufenden Schritt und publiziert dann eine Live-Countdown-ETA, während der Dispatcher die Queue um ihn herum neu bewertet. Keine Preemption, keine verwaisten Schritte.

## 13. Shadow Architect (v0.4.0–v0.5.0) — Crash-Failover

Ein Standby-Knoten kann eine Architect-Session übernehmen, ohne Kontext zu verlieren: ein signierter `#shadow=`-Invite-Token (kein Token, kein Shadow); ein 30s-Heartbeat-Lease (re-sign, sonst wird der Zustand zurückgefordert); inkrementeller verschlüsselter Delta-Sync (nur <10 KB JSON-Diffs, Ende-zu-Ende — der Shadow sieht nie rohe Secrets); **STANDBY_ARMED** Auto-Resume, wenn der Primär über sein Lease hinaus still wird; und **PRIMARY_ONLINE_RECLAIM** Priority-Handback, wenn der ursprüngliche Architect zurückkehrt (der Shadow drainet wie jeder `DRAINING_NODE`).

## 14. Signaling & Belege (v0.5.0)

- **$0-Signaling**: P2P zuerst, Tailscale-Fallback, Cloudflare Worker als letzte Instanz — Koordination erfordert niemals bezahlte Infrastruktur.
- **2-of-2-ZK-Belege**: sowohl der Sender- als auch der Empfänger-Knoten erzeugen verifizierbare Belege für jeden dispatched Schritt; ein Squad kann beweisen, dass ein Schritt lief, ohne dem Wort eines einzelnen Knotens zu vertrauen.

## 15. Security, Moderation & die unified PWA (`/deck` + `/arena`)

Eine PWA, zwei Oberflächen: **/deck** (Fleet Command Deck — deine Squads betreiben) und **/arena** (Leaderboards pro Rolle und Match-Ansicht).

### Room Policy Manifest

Jeder Raum deklariert seine Regeln vorab: `minContextTokens` (Beitretende unter der Schwelle werden automatisch auf Spectator downgegradet), `localOnly` (kein Cloud-Tier-Egress aus diesem Raum) und `auto-downgrade`-Verhalten, wenn das Budget eines Knotens mid-Session sinkt.

### Moderations-Leiter

- **Rookie Probation**: neue Mitglieder laufen in einer Read-only/Begrenzt-Dispatch-Phase.
- **Freeze Dispatch**: ein Admin kann die Queue eines Raums sofort einfrieren (Incident Response, ohne jemanden rauszuwerfen).
- **Spectator**-Modus, **Manual Kick** und schwellenbasierter **Auto-Kick** (z. B. wiederholte THRASHING-Flags vom Meta-Observer).
- **Ed25519 + Fingerprint-Banns**: an Geräte-Fingerprints gebunden, nicht nur an Accounts — ein neuer Account auf derselben Hardware wäscht den Ban nicht weg.

### Opt-in INPUT_LEASE Fernsteuerung

Ein Raum-Host kann temporäre Kontrolle über eine Input-Oberfläche gewähren:

- **PID-Focus-Lock** — der Lease ist an eine Prozess-ID gebunden; Focus-Verlust beendet ihn.
- **Ghost-Cursor** — Remote-Input rendert als eigener Cursor und impersoniert nie den lokalen Nutzer.
- **HUMAN_PRIORITY_PAUSE** — jeder lokale Tastendruck / jede Bewegung pausiert den Remote-Lease sofort; gebatchte `[!REQUEST_ACCESS]`-Prompts + ein **Grants Manager** mit 7-Tage-TTLs bedeuten: niemals permanenter Remote-Zugriff.

### /arena Leaderboards

Leaderboards pro Rolle (Architect / Scout / Workhorse / Verifier / Observer) mit **Apex-Badge-Caps bei 250 / 500 / 2,500** Wins pro Rolle plus einem **MVP & Clutch Save-Ticker**. Sentinels sind per Design von der MVP-Wertung ausgeschlossen: der Schiedsrichter tritt nicht an.

## 16. v0.4.5 → v0.6.0-Kern — Director, Ledger, Leases, Cockpit, Quorum, Cartridges, kontrastives Gedächtnis

Alle Module unten sind implementiert und getestet (`tests/v045-*`, `tests/v050-*`):

- **Voice Co-Director** (`extension/voice-director.js`) — parst `[!SAY:]` / `[!ASK_VOICE:]` aus AI-Antworten; redigiert jede Äußerung vor dem Sprechen; der Runner stellt signierte `/audio/speak`- + `/voice/note`-Seams bereit.
- **Grand Ledger** (`extension/grand-ledger.js`) — führt geteilte Checkpoints zu einem Projekt → gepinnt-first-Baum mit deduplizierten Per-Projekt-Roll-ups zusammen.
- **Antibody Store** (`extension/antibody-store.js`) — Sentinel-Fehler-Signaturen überleben Restarts; ≥2 Fails schlagen einen Heal vor, ≥4 isolieren den Schritt in Quarantäne.
- **Bandit Router** (`extension/bandit-router.js`) — UCB1-Modellauswahl über ein begrenztes Telemetrie-Log.
- **Lease Manager** (`runner/lease-manager.mjs`) — Datei-gescannte Multiplayer-Leases; Konflikte antworten `409 LEASE_CONFLICT`; Default-TTL 15m.
- **Time-Lapse Ledger** (`extension/timelapse-ledger.js`) — begrenzte visuelle Wiedergabe von Sentinel-PASS-Verdikten.
- **v0.5.0 Pass 1 neu**: persistentes TOFU-Pinning (`tofu-pins.mjs` → `known-peers.json`, 0600, nur CLI `--unpin`), Discord Auto-Ducking (`audio-bridge.mjs`), Read-only-PWA-Web-Cockpit (`/deck`) mit Loopback-Gate.
- **v0.5.0 Pass 2 neu**: Quorum-Gate (`quorum-gate.mjs`, destruktive Pfade nie automatisch freigegeben), adaptiver Shift-Modus (`shift-scheduler.mjs`, `[!SHIFT_ROLE]`, Ledger 0600 + Circuit-Breaker), signierte Skill Cartridges (`cartridge-loader.mjs` + `fence.js`), Directory, `v050-routes.mjs`, `npm run setup`.
- **v0.6.0 neu** (`tests/v060-*`, alle grün): Monotone Capability Envelopes; fence-freier `[!STAGE_HANDOFF]` + `/deck` Raw Handoff Vault; Smart-Quote- & Completeness-Output-Guards; `[!API_LOCK]`-Contract-Guard; unbegrenztes Architect-Archiv (`architect-memory.mjs`) mit kontrastiver Top-2-Destillation von `{antiPattern, fixPattern}` und Ed25519-signiertem Cartridge-Export (`POST /architect/cartridge/export`); Crash-Resume-Schritt-Journal (`step-journal.mjs`); Multi-Tab-Cloud-Slot-Routing + DOM-Rollover (`tab-orchestrator.js`, `v060-routes.mjs`, `v060-pass2-routes.mjs`); Selector Doctor; `/arena`-Benchmarker; `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`.

## 17. File-Map (v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director,
                      grand-ledger, antibody-store, bandit-router, timelapse-ledger,
                      popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generierte 16/32/48/128 PNGs), triad.svg,
                      logo-t.svg (README-Banner)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs
                      + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs
                      + sandbox-runner.mjs + lease-manager.mjs + deck-routes.mjs
                      + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs
                      + cartridge-loader.mjs + directory-client.mjs + v050-routes.mjs
                      + architect-memory.mjs + step-journal.mjs + v060-routes.mjs
                      + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs,
                      bump-version.mjs, build-chromium/firefox.mjs
tests/                31 Test-Dateien — node --test tests/
README.md             user guide + cheat-sheet (dieses Doc-Set)
ARCHITECTURE.md       dieses Dokument
RECIPES.md            praktische Rig-Rezepte
```
