> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Im Chrome Web Store installieren](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Bei Firefox Add-ons installieren](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — Deterministische Multi-KI-Agent-Harness & Kontext-Kompressor

**v0.6.2:** `/deck`-Cockpit vollständig i18n in 10 Sprachen, 🔔 Notification Bay, Bridge-&-Runner-Pills — auf dem bewährten v0.6.0-Kern.

**v0.6.0** — lokale-first Kontextkompression, Secret-Redaction und QA-Gating für lange KI-Coding-Sessions — jetzt mit kontrastivem Top-2-Durchbruchs-Gedächtnis, Ed25519-signiertem Cartridge-Export, Crash-Resume-Schritt-Journal, Multi-Tab-Cloud-Routing, dem Selector Doctor und dem `/arena`-Benchmarker. Null npm-Laufzeitabhängigkeiten: Node-Built-ins im Runner, Browser-Web-APIs in der Extension, sonst nichts.

Truncador überlebt den Tod von Kontextfenstern. Es komprimiert rollenden Projektzustand in redigierte Checkpoints, erzeugt One-Click-Handoffs zwischen einem **Cloud Architect** (der KI, die Ihre Arbeit plant) und einem **Local Workhorse** (dem Modell, das sie ausführt), und schickt jeden QA-Schritt durch einen lokalen Sentinel-Schiedsrichter, bevor ein Fehlerbeleg überhaupt einen weiteren Turn verbrennen darf.

Alles bleibt in `chrome.storage.local` und auf `127.0.0.1`. Keine Server, keine Telemetrie, keine Abhängigkeiten — nicht einmal zur Build-Zeit. Im **Chrome Web Store** erhältlich oder als Repo-Build entpackt laden (siehe *Verifizieren & laden* unten).

## Das Nervensystem auf einen Blick

| Organ | Komponente | Was es tut |
|---|---|---|
| 👀 **Augen & Hände** | Observer (`content.js` + 📸 Snap Tab) · Runner-Treiber | Sieht den DOM, reloadet/klickt/tippt — selbsttestet UI ohne menschlichen Eingriff. |
| 👄 **Mund & Ohren** | Voice-Co-Director (`[!SAY]` / `[!ASK_VOICE]`) | Lokale TTS spricht redigierte Text vor; STT lauscht auf eine gesprochenen Antwort. |
| 🧠 **Arbeitsgedächtnis** | Checkpoints, Deep Save, Crash-Resume-Schritt-Journal | ≤180/≤1,200-Token-Zustand, der den Tod von Kontextfenstern *und* Prozess-Abstürzen überlebt. |
| 📚 **Langzeitgedächtnis** | Architect-Archiv (Lessons + `[!POTENTIAL_PATTERN]`), 👑 Grand Ledger | Gewichtete Lessons und kontrastive Durchbrüche, exportierbar als signierte Cartridges. |
| 🛡️ **Immunsystem** | Selbstheilende Antibodies + Sentinel-Gate | Lernt aus jedem FAIL-Beleg; der deterministische Schiedsrichter verbrennt nie einen dritten Turn. |
| 🦴 **Wirbelsäule & Reflexbogen** | Context-Budget-Spine (`context-budget.mjs`) + Grammatik-Schemas | Dynamisches `[!ENV_BUDGET]`, Prä-Mortem-Invarianten, U-Kurve-Zielanker und Fresh-Context-Handoff halten lange Läufe auf Schienen — ohne menschlichen Babysitter. |

## Neu in v0.6.0

- 📈 **Monotone Capability Envelopes** — Rollen-Budgets rasten mid-run nur aufwärts ein; ein Downgrade braucht ein explizites `[!LESSON_OVERRIDE]`, nie ein stills Reset.
- 🔁 **Fence-freier Stage-Handoff** — `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` bewegt rohe Arbeit zwischen Stages ohne Fence-Escaping; `/deck` behält einen Raw Handoff Vault.
- 🛡️ **Output Guards + Contract Lock** — Smart-Quote- & Completeness-Guards stoppen abgeschnittene Antworten; `[!API_LOCK]` friert einen API-Contract für den ganzen Run ein.
- 🧬 **Kontrastives Gedächtnis** — das Architect-Archiv ist unbegrenzt und destilliert `{ antiPattern, fixPattern }`-Durchbrüche (Top-2-Recall bei Sentinel-FAIL) und exportiert verifizierte Lessons (`weight ≥ 0.65`) als Ed25519-signierte Cartridge-Packs.
- 📓 **Crash-Resume-Schritt-Journal** — jeder Schritt wird journalisiert; ein toter Runner setzt exakt dort wieder auf, wo er stehen geblieben ist, `[!LEASE]`-Scopes inklusive.
- 🗂️ **Multi-Tab-Cloud-Routing** — Cloud-Slots routen über Tabs mit automatischem DOM-Rollover am Tab-Deckel; ein Klick auf den **Selector Doctor** repariert kaputte Harness-Selektoren.
- 🏟️ **`/arena`-Benchmarker + Projekt- & Doctor-APIs** — UCB1-gespeistes Leaderboard für Head-to-Head-Runs; `POST /project/scan` matcht Cartridges zu deinem Stack, `POST /doctor/repair` wendet sichere Fixes an, `npm run invite --stream` hängt einen validierten StreamSync-Room-Link an jede Einladung.

*(Alles aus v0.5.0 — `/deck` PWA, TOFU-Pins, Quorum Gate, Cloud Rescue, `[!SHIFT_ROLE]`, Cartridge-Loading, `npm run setup` — bleibt aktuell; siehe Changelog unten.)*

## Neu in v0.5.0

**Pass 2 — deterministische Ausführung und Flotten-Skalierung:**

- 🧭 **2-of-2-Quorum-Gate** (`runner/quorum-gate.mjs`) — destruktive Arbeit braucht Konsens von Architect + Sentinel (PASS/FAIL/TIMEOUT); destruktive Pfadmuster (`.truncador/`, Secrets, auth) werden für Auto-Freigabe trocken abgelehnt.
- ☁️ **Progressives Cloud-Rescue** — fehlgeschlagene lokale Schritte eskalieren Tier 1 lokal → Tier 2 Cloud (nur redigierte Payloads) → Tier 3 Mensch; keine stillen Retries.
- 🔀 **Adaptiver VRAM-Shift-Modus** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`) — Workhorse ↔ Architect Hot-Swap zwischen Knoten unter VRAM-Druck, mit Session-Ledger 0600, 2,400-Token-Limit und Circuit-Breaker.
- 📦 **Signierte Skill Cartridge** (`runner/cartridge-loader.mjs`) — `truncador-pack.json` wird erst nach Ed25519-Verifikation geladen; nicht vertrauenswürdige Anweisungen von `fence.js` neutralisiert, ausführbare Keys trocken abgelehnt.
- 🗺️ **Kein öffentliches Föderations-Directory** — Knoten werden nur zwischen explizit gekoppelten Peers entdeckt (`npm run invite`, TOFU-Pins in `known-peers.json`); kein Register, kein Relay, kein internet-exposer Endpunkt.
- 🛠️ **`npm run setup`** (`scripts/setup.mjs`) — Hardware-Tuner + Stack-Check in einem Befehl: GPU-Tier-Erkennung, llama-server-Plan, `/deck`-URL.

**Pass 1 — Cockpit und Stimme:**

- 🖥️ **Web-Cockpit-PWA** — installierbare `GET /deck`-Workbench: Live-SSE-Streams von Sentinel PASS/FAIL + Antibody, `[!LEASE]`-Eigentumsboard, ziehbare Time-Lapse-Leiste und gesandboxte StreamSync-Schublade (Loopback-Gate, null Secrets).
- 🔐 **Persistentes TOFU-Pinning** — Ed25519-Keys von Peers überleben Neustarts via `~/.config/truncador/known-peers.json` (0600); rotieren mit `invite.mjs --unpin`. Kein HTTP-Unpin-Pfad, per Design.
- 🎙️ **Discord Auto-Ducking** — opt-in Ducking senkt Medien-Sink-Inputs um 35% während Discord-Voice, mit sanfter Erholung; No-op auf Win/macOS.

## Neu in v0.4.5

- 🎙️ **Cross-Reality-Voice-Co-Director** — `[!SAY:]` / `[!ASK_VOICE:]`-Direktiven werden aus KI-Antworten geparst, zuerst redigiert und dann über die Web-Speech-APIs gesprochen; der Runner stellt signierte `/audio/speak`- + `/voice/note`-Seams bereit.
- 👑 **Grand Ledger** — hierarchischer Checkpoint-Merger: faltet jeden Checkpoint in einen projekt-→pin-first-Baum mit deduplizierten Roll-ups pro Projekt.
- 🧬 **Selbstheilendes Antibody-Immungedächtnis** — Sentinel-Fehler-Signaturen überleben Neustarts: ≥2 Fehlschläge schlagen eine Heilung vor, ≥4 isolieren den Schritt, bevor er weitere Tokens verbrennt.
- 🎰 **UCB1-Bandit-Router** — selbstkalibrierendes Modeldrouting über ein begrenztes Telemetrielog mit 500 Einträgen.
- 🤝 **Datei-Eigentums-Leases** (`[!LEASE]`) — scope-basierte Teammate-Leases mit 15-Minuten-TTL; eine konkurrierende Bearbeitung erhält `409 LEASE_CONFLICT` statt einer überschriebenen Datei.
- ⏱️ **Time-Lapse-Ledger** — eine begrenzte visuelle 200-Frame-Wiederholung der Sentinel-PASS-Urteile, damit man zusehen kann, wie sich die Queue selbst heilt.

## Warum die meisten KI-Tools auf Consumer-GPUs mit 8GB–16GB scheitern

Sie brauchen keine Cloud-Rechnung und keine 24GB-Karte für einen ernsthaften KI-Workflow. Dieses Setup ist ein **Desktop-PC — AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB — mit einem GTX-1080-8GB-Sidecar im LAN/Tailscale-Mesh** plus ein **kostenloser Cloud-Architect-Tier** — und Truncador ist das, was diese Mischung funktionieren lässt: strikte Anonymisierung hält Secrets zu Hause, redigierte Checkpoints halten Kontextfenster am Leben, und der lokale Sentinel-Schiedsrichter hält kleine Modelle ehrlich. Die 4070 Ti betreibt den Workhorse, der 1080-Sidecar übernimmt den Verifier; alles andere verlässt niemals dein eigenes Netzwerk.

## Der 6-Rollen-Autonome-Stack

Sechs Rollenverträge bilden den operationellen Kern — ein *Rollenvertrag* ist ein Direktivenbündel plus Verifikationspflicht, kein separater Prozess. Ein physisches Modell kann über Turns mehrere Hüte tragen; der Sentinel nie (er ist Code, kein Prompt). Modell-Paarungen pro VRAM-Klasse: [RECIPES.md](RECIPES.de.md).

| # | Rolle | Aufgabe | Minimales Rig | Empfohlen |
|---|---|---|---|---|
| 1 | **Architect** | Direktor / Planer — zerlegt Arbeit, bestimmt die Warteschlangen-Reihenfolge | Lokal `12GB` `Qwen4-35B-A3B` + SearXNG oder kostenloser Cloud-Chat | Cloud-Frontier `Gemini 2.5 Pro` / `Claude` / `GPT-5`, oder `70B–235B+` Open-Weight |
| 2 | **Scout** | Repo-Mapper & AST/Log-Augen — kartiert das Gelände, bevor jemand editiert | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` oder `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Code-Executor — einen Schritt nach dem anderen im eigenen Budget | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Diff- & zweiachsiger `Severity × Intent` Security-Kritiker | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, oder 2-of-2 Quorum |
| 5 | **Observer** | Browser-DOM-Scrubbing & visuelle Augen via `📸 Snap Tab` | `0` VRAM — Heuristik-Meter in `content.js` | `content.js` + lokaler `1.5B–3B` Klassifikator / `Qwen-VL` |
| 6 | **Sentinel** | Deterministisches Gate & autoritative `ISO-8601` Uhr | `0` VRAM, `0` LLM-Tokens — reiner Node.js/Extension-Code | Gleiches — Determinismus ist das Feature |

Jede Session beginnt mit dem **3-Schritt-Pre-Flight-Readiness-Handshake**: Auto-Probe von Projekt/Runtime durch Scout → Treffer auf den auto-konfigurierten `truncador.qa.json`-Treiber (Extension / Web / Desktop / CLI) → One-Click-Scoped-Consent-Karte mit scharfgestelltem 🛑 Kill Switch (`Alt+Shift+K`). Vollständige Spezifikation: [ARCHITECTURE.md](ARCHITECTURE.de.md) §2.

### Interaktionskarte der 6 Rollen

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>Planung</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>Code-Augen</i>"]
  S -->|"repo/AST-Map"| W["<b>Workhorse</b><br/><i>Ausführung</i>"]
  W -->|"Diff"| V["<b>Verifier</b><br/><i>2-Achsen-QA</i>"]
  V -->|"Urteile"| G["<b>Sentinel</b><br/><i>deterministisches Gate · X/X-DAG-Barriere</i>"]
  G -->|"PASS-/FAIL-Belege ≤180 tok"| A
  O["<b>Observer</b><br/><i>DOM-Map + 📸 Snap Tab</i>"] -->|"UI-Diff"| G
  H["<b>Hands</b><br/><i>steckbare reload-/click-/type-Treiber</i>"] -->|"DOM-Zustand"| O
  W -.->|"UI-Schritte"| H
  H -.->|"Soft-Skip-Gate → [!TEST_WALKTHROUGH]"| G
```

### Hände + Augen: automatischer UI-Selbsttest

Der **Observer** sind die Augen (DOM-Map in `content.js` + visueller Capture via `📸 Snap Tab` — minimal null VRAM); **truncador-runner** sind die Hände (steckbare Reload-/Click-/Type-Treiber). Zusammen erlauben sie Architect und Workhorse, UI-Builds ohne menschlichen Eingriff zu verifizieren:

1. **Selbsttest-Schleife** — Workhorse patcht ein Panel; Observer scrubbt das DOM davor/danach, während der Runner neu lädt, den Flow durchklickt und Konsolenfehler abfängt. Sentinel vergleicht die zwei DOM-Maps + Snapshots; beide Achsen sauber → PASS, die Queue rückt automatisch vor.
2. **Soft-Skip Gate** — ein Refactoring wirft einen unerwarteten Modal auf, der den Harness-Selektor blockiert: ein *unvorhergesehener* UI-Harness-Fehler, kein Produktfehler. Der Schritt wird als SKIPPED markiert (kein Turn verbrannt, keine Eskalation) und einer finalen `[!TEST_WALKTHROUGH]`-Checkliste für menschliche Augen angehängt.

## Die vier Kernaktionen (Simple mode)

Simple mode ist ein Bildschirm: **Target AI**, **Checkpoint Depth**, **Project Scratchpad** und die Handoff-Buttons. Die vier wichtigen Workflows liegen eine Registerkarte entfernt in Pro mode, sind aber immer einen Klick von Simple entfernt:

| Aktion | Wo sie lebt | Was sie tut |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Wählt ein GPU-Budget (RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom), schreibt `[!CONSTRAINTS]` und scharfstellt das Chunker-Budget. `[!AUTO_DECIDE]` lässt die KI die Aufteilung stattdessen wählen. |
| **Compact Send** | Pro → Checkpoints | Kopiert einen redigierten Checkpoint ≤180 Tokens — der chirurgische Handoff, wenn das Fenster fast voll ist. |
| **Deep Save** | Pro → Checkpoints | Vollständiges strukturiertes Deep-Save-Schema (≤1,200 Tokens, redigiert): geänderte Dateien, letzter Befehl, uncommitteter Diff, Teststatus, nächster Schritt. |
| **Chunk & Send** | Pro → Bridge / chunker | Zerlegt Budget-überschreitende Payloads in markierte `[CHUNK i/N]`-Teile — `manual` (Schritt für Schritt) oder `auto` (gereihte Sends mit Verzögerung + Kill-Switch-Cancel-Hook). |

## Cheat-Sheet

### Wire-Direktiven (immer Englisch, beliebige UI-Sprache)

| Direktive | Zweck |
|---|---|
| `[!STEP_CONFIG]` | 3-achsige Schritt-Konfiguration: Kontexttiefe, Output-Budget, Tool-Zugriff — mit unabhängigen Achsensperren und Closed-Enum-Validierung. |
| `[!CRITIQUE: stance=...]` | Co-Design-Kritiker: Supportive Hardening / Balanced Critic / Devil's Advocate, an jeden Handoff angehängt. |
| `[!ROADMAP]` | Roadmap-Architect-Prompt — bittet die KI zu erweitern, nicht nur zu reparieren. |
| `[!CADENCE:]` | Working-Style-Karte (≤90 Tokens): Tempo, Turn-Länge, Check-in-Rhythmus. |
| `[!STATELESS]` | Erzwingt ein From-Scratch-Neu-Lesen; keine Abhängigkeit von erinnerten Datei-Inhalten. |
| `[!CONSTRAINTS]` | Harte Grenzen: Token-Budget, Hardware-Deckel, verbotene Aktionen — plus `style=extract_not_golf` an jedem Handoff (sauberer vertikaler Code; keine gegolften Einzeiler). |
| `[!AUTO_DECIDE]` | Delegiert die Aufteilungsentscheidung an die KI (mit `⚡ Pick Recommended`-Chip). |
| `[!THINKING]` | Reasoning-Effort-Regler: `off / low / med / high / auto`. Closed Enum — unbekannte Level werden abgelehnt, nie geraten. |
| `[!CHECKPOINT]` | Markiert eine wiederanfangbare Zustands-Grenze im Stream. |
| `[!SAY:]` | Voice-Co-Director: spricht den eingeschlossenen Text per lokaler TTS vor — redigiert, bevor er einen Lautsprecher erreicht. |
| `[!ASK_VOICE:]` | Stellt eine Frage und lauscht auf eine gesprochenen Antwort über lokale STT (one-shot). |
| `[!LEASE: files="src/*"]` | Multiplayer-Datei-Eigentums-Lease — zwei Teammates können nie gleichzeitig denselben Scope bearbeiten (`409 LEASE_CONFLICT`). |

Das Befehlspräfix ist konfigurierbar: `[!` kanonisch, `::` und `@trunc:` akzeptiert.

### Gestufte Redaction (`redactor.js`)

- **local**-Tier (Standard): OpenAI-/GitHub-/Google-Keys, `Bearer`-Tokens, PEM-Blöcke, `api_key=`-Zuweisungen, Home-Pfade — maskiert vor dem Speichern oder Export.
- **cloud**-Tier: fügt PII und Netzwerk-Identifikatoren hinzu (E-Mails, `.internal` / `.lan` / `.corp`-Hosts) für alles, was die Maschine verlässt.

### Hardware-Presets

| Preset | Budget | Anwendungsfall |
|---|---|---|
| RTX 4070 Ti | 4,096 Tokens | Lokaler 12GB-Workhorse + Frontier-Cloud-Architect. |
| Pascal 6GB | 1,800 Tokens | Ältere GPU; erzwingt aggressive Kompression. |
| 🎮 Game Dev | 4,096 Tokens | Godot/Unity/Bevy — injiziert `gamedev=strict` GC + Modularitätsregeln in `[!CONSTRAINTS]`. |
| Custom… | 256+ (Schritt 256) | Beliebiges Rig; speist den Chunker direkt. |

### Session-Tools

- **📸 Snap Tab** — erfasst den aktiven Tab in einem Schritt als Checkpoint-Entwurf.
- **Project Pills** — Checkpoint-Scoping pro Projekt mit Sortierung (Newest / Project A-Z / Pinned); bis zu 500 Checkpoints, alle redigiert.
- **🛑 Kill Switch** (`Alt+Shift+K`) — stoppt die automatische Chunk-Zustellung und schaltet den `TRUNCADOR_KILL` des Runners um (SIGKILL an jede verfolgte Prozessgruppe).
- **🤖 Auto-AI Orchestrator** — Popup-Bridge-Toggle, das Ihren letzten Deep Save snapshottet, eine cwd-gebundene Session auf dem Runner startet, sie mit Slash-Befehlen steuert (`/new`, `/compact`, `/undo`, `/status`) und Zustand vor/nach abgleicht, wenn Sie stoppen oder **Revert & Stop Now** drücken.
- **Top Docked AI Override HUD** — dauerhafter Banner (nie ein Modal), wenn ein KI-Handoff gespeicherte Baseline-Defaults überschreibt. Snapshottet Ihre Baseline, schützt gesperrte Achsen vor Überschreiben, revertiert automatisch bei Abschluss oder Crash-Neustart und stellt verwaisten Override-Zustand beim nächsten Start wieder her.

### Lokaler Orchestrierungs-Daemon

`runner/truncador-runner.mjs` bindet **nur an 127.0.0.1** (Port 4815):

- HMAC-SHA256 `X-Truncador-Sig` über `${ts}.${method}.${path}.${body}` mit ≤60s Replay-Fenster und `timingSafeEqual`-Vergleich.
- Append-only `audit.jsonl` (rotiert bei 5 MB; letzte 50 Events im RAM).
- Serialisierter FIFO-Mutex, idempotente Dispatch via `idempotencyKey`, 20s Token-Stall-Watchdog, Prozessgruppen-Cleanup bei kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`): Verifier → Sentinel → Architect pro QA-Schritt. Fehler erzeugen einen chirurgischen FAIL-Beleg ≤180 Tokens, redigiert durch TruncadorRedactor. Derselbe `stepId+diffSignature`, der zweimal hintereinander fehlschlägt, löst **2-Turn Escalation** aus: der Run stoppt mit `ESCALATION_REQUIRED`, statt einen dritten Turn zu verbrennen.

### Node-Cluster (v0.3.0-dev)

`runner/node-registry.mjs` macht aus einer Maschine eine Flottenansicht: Peers kommen aus `TRUNCADOR_NODES` (JSON-Array oder kommagetrennte URLs) oder `~/.config/truncador/nodes.json`, jeder Knoten wird live sondiert (`GET /health` + llama-server `/props` → GPU-Modell, VRAM MiB, frei/gesamt Slots).

- **`GET /nodes` / `POST /nodes`** (Registrierung · Heartbeat · Entfernung) liegen auf dem Runner und sind HMAC-signiert wie alle anderen Endpunkte; Änderungen werden per SSE broadcastet (`event: nodes`).
- **🔒 Locked- und 🔄 Dynamic-Rollen-Routing**: `selectNodeForRole()` ist deterministisch — gesperrte Experten gewinnen gegen dynamische Fallbacks, Gleichstände entscheiden über freie Slots, dann über die id. Das **Node-Cluster**-Panel im Popup (`extension/popup-nodes.js`, Pro → Bridge) schaltet einen Knoten per Klick zwischen beiden Modi.
- **Saboteur-Sandbox** (`runner/sandbox-runner.mjs`): begrenzte Test-Batches laufen in Einweg-rootless-Podman-Containern (Docker-Fallback) — Repo nur lesend gemountet, tmpfs-Staging, `--network=none --memory=512m --cpus=1`, ≤30s-Cap. Keine Runtime → `sandbox_unavailable`; nie Fallback auf einen Sandbox-freien Host.
- **Observer-Visusonde** (`runner/observer-probe.mjs`): ein Screenshot (≤4 MB) wird zu einem ≤180-Token-Verdikt `{pass, summary, issues[]}`, geroutet an Knoten mit deklariertem `observer`-Rolle.
- **`node scripts/doctor.mjs`** — Ein-Klick ✅/⚠️/❌ Stack-Check (Runner, freie llama-server Slots, GPU, Sandbox bereit, Provider-Timeouts), ~1,5s; **`npm run bump -- <semver>`** rückt fünf Versionsdateien synchron vor, das Audit prüft dieselbe Synchronität bei jedem Release nach.

### Dezentrale Indie-Studio-Flotte

Kein zentraler Server, keine Konten, keine Cloud-Intermediäre — ein „Studio“ ist nur die Maschine von Freunden, die mit einem Einladungstoken der Host-Registry beitreten:

```mermaid
flowchart LR
  subgraph Host["<b>Du (Host-Rig)</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>/nodes-Registry · hash-verkettete Audit-Spur</i>"]
  end
  subgraph Peers["<b>Peer-Rigs (per Einladung)</b>"]
    P1["<b>Workhorse</b> <i>(lokale 12GB-LLM)</i><br/><b>Verifier · Observer · Scout</b> <i>(Reserv-GPU)</i>"]
  end
  Host <-->|"ZK-Handshake · HMAC-signiertes POST /nodes<br/><i>SSE-Events · Ed25519 TOFU-gepinnt · manipulationssichere Kette</i>"| Peers
```

Hot-Swap-Handbuch (Freundesmaschinen mitten in der Session tauschen, ohne Rollen-Overrides zu verlieren): [RECIPES.md](RECIPES.de.md) § Hot-Swap Cluster.

### Härtung & Manipulationssichere Nachweise (v0.4.0 Pass 2C)

- **HMAC-Hash-gekettestes Audit-Log** (`runner/audit-chain.mjs`) — jede `audit.jsonl`-Zeile trägt `{ chain: { prev, mac } }`; Bearbeiten, Löschen, Kopieren oder Umsortieren einer Zeile bricht die Kette, und `npm run audit:logs` meldet die erste beschädigte Datei + Zeilennummer. Signiert mit einem dedizierten stabilen 0600-Schlüssel (nicht dem flüchtigen Runner-Schlüssel); Tail-Truncations werden gegen extern aufgezeichneten Header-mac erkannt. Vollständige Semantik + Grenzen: [SECURITY.md](SECURITY.de.md).
- **Node-Registry-Härtung** — Sonden-Antwortbodyes werden mit hartem 256-KB-Cap gestreamt gelesen (`readCappedJson`); ANSI-Escape-Payloads in peer-gelieferten id/url/label/gpu werden vor der Normalisierung entfernt; **Ed25519-TOFU-Key-Pinning** lehnt Re-Registrierungen ab, die einen gepinnten Node-Public-Key tauschen (`POST /nodes` antwortet `400`).
- **Manifest-CSP + Audit-Gates 9–10** — Extensions-Seiten erhalten eine `'self'` Default-CSP (kein `unsafe-inline`/`unsafe-eval`, Loopback-`connect-src`); erforderliche Host Permissions müssen exakte Sites sein; Platzhalter sind nur unter `optional_host_permissions` erlaubt. Beides erzwingt `npm run audit` bei jedem Release.
- **Adversarial-Fuzzing-Suite** (`tests/fuzz-hardening.test.js`) — 500 deterministische Iterationen: Prototype-Pollution Event-Payloads, Ketten-Manipulationsoperationen (Bit-Flip / Zeilenlöschung / Kopieren / Umsortieren / Müll einfügen), Sonden-Body-Overflows, ANSI-Injection und TOFU-Key-Exchange-Sequenzen.

### Game Dev & Community-Computing-Pooling (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — liest `nvidia-smi`, mappt VRAM auf ein Tier (scout / workhorse / architect), druckt den exakten `llama-server`-Befehl für Ihre Karte, und mit `--bench` echte Decode-tok/s gegen einen laufenden Server. Single-Slot-freundlich: plant für `total_slots = 1`.
- **`node scripts/invite.mjs`** (`npm run invite`) — prägt ein base64url-Einladungstoken (Host-URL, Node-id, frisches ZK-Key-Paar, Runner-Key, Ablauf). Ihr Freund führt den gedruckten Einzeiler aus; der Join-Flow ist zk-challenge → sign → verify → Registrierung via `POST /nodes`. Abgelaufene oder manipulierte Tokens lösen zu null auf.
- **`POST /project/init`** (`runner/project-init.mjs`) — bootstrappt ein Git-freies Projektverzeichnis: Engine-Autoerkennung (godot/unity/unreal/bevy/web), engine-passende `.gitignore`, GDD-Template und `truncador-ai`-Branch, wenn Git existiert. Überschreibt niemals vorhandene Dateien.
- **Game-Dev-Lint-Gate** (`runner/gamedev-gate.mjs`, auch via `POST /gamedev/check`) — statische Checks: Modularität (Skripte >350 LOC), verwaiste `.meta`-Dateien, ungelöste `res://`-Referenzen und GC-Jitter in Hot Loops (`new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate` innerhalb `_process`, `Update(`, `tick()`…). Dieselben Regeln, die der 🎮 Preset in `[!CONSTRAINTS]` injiziert.

## Geschwindigkeit vs. Sorgfalt — wählen Sie Ihren Regler

| Regler | Sorgfältig (Standard) | Schnelles Prototyping |
|---|---|---|
| Datei-Deckel | ≤350 LOC pro Datei, erzwungen durch `scripts/audit.mjs` | Deckel lokal für einen Spike lockern; vor dem Merge neu auditieren |
| QA-Pfad | Sentinel gate bei jedem Schritt: langsamer, aber Belege bleiben sauber und Eskalation ist automatisch | `[!THINKING: off]` + manuelles `node --test tests/` einmal am Ende |
| Handoffs | Compact Send ≤180 tok, Deep-Save-Schema, Redaction in beiden Tiers | Rohe Payload-Vorschau, einfügen und los |

Die Faustregel: **Sorgfalt lohnt sich in dem Moment, in dem eine Session zwei Kontextfenster überspannt.** Darunter schnell ausliefern; darüber den Sentinel-Gate und die Checkpoint-Disziplin das Merken überlassen.

## Verifizieren & laden (Copy-Paste)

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

## Scaling-Vision (v0.2.3 → v0.6.0 ausgeliefert)

- **v0.2.3-dev** — Away Mode: cwd-gesperrte stdin-Adapter, Auto-KV Reset, Diff-Hash Loop Breaker, atomare WIP-Commits, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, msmtp/webhook-Freigaben.
- **v0.3.0-dev** — Multi-Knoten-Cluster-Registry mit 🔒 Locked / 🔄 Dynamic Rollen-Routing und Node-Cluster-Panel im Popup; rootless `--network=none` Saboteur-Sandbox; Observer-Visusonde; `doctor.mjs` + `bump-version.mjs`.
- **v0.3.1** — Attributions-Footer im Popup (Autor + Open-Source-Links), Alt+Shift+K Pause/Resume-Toggle-Fallback in Content-Script und Popup, korrigierter ▶ Start Runner Zwischenablage-Befehl.
- **v0.4.0** — Hardware-Tuner (`tune.mjs`), Computing-Einladungstokens für Freunde mit ZK-Join-Handshake (`invite.mjs`), Git-freier Projekt-Initialisierer (`POST /project/init`), Game-Dev-Preset + Scene/Meta/GC-Lint-Gate (`gamedev-gate.mjs`) und Pass-2C-Härtung: Hash-gekettestes Audit-Log, TOFU-Knoten-Pinning, Sonden-Limits, Manifest-CSP-Gates.
- **v0.4.5** — Cross-Reality-Voice-Co-Director (`[!SAY:]` / `[!ASK_VOICE:]`), 👑 Grand Ledger, selbstheilendes Antibody-Immungedächtnis, UCB1-Bandit-Router, Datei-Eigentums-Leases (`[!LEASE]`) und Time-Lapse-Ledger — alle Module implementiert und getestet.
- **v0.5.0** — Pass 1: Web-Cockpit-PWA (`/deck` mit Live-SSE-Streams + Time-Lapse), persistentes TOFU-Pinning, Discord Auto-Ducking. Pass 2: 2-of-2-Quorum-Gate, progressives Cloud-Rescue, adaptiver VRAM-Shift-Modus (`[!SHIFT_ROLE]`), signierte Skill Cartridges, `npm run setup`. Als Nächstes: Squads — hierarchische Föderation aus 4–6 Knoten, Rollen-Promotion/Rebalancing, bedingtes `[!RACE: n=2]`, `DRAINING_NODE` ⏸ Finish & Leave mit Live-Countdown-ETA; Shadow-Architect-Failover und $0-P2P-Signaling bleiben Blueprint.
- **v0.6.0** *(aktuell)* — Monotone Capability Envelopes, fence-freier `[!STAGE_HANDOFF]` + Raw Handoff Vault, Output Guards + `[!API_LOCK]`, unbegrenztes Architect-Archiv mit kontrastiver Top-2-Destillation & signiertem Cartridge-Export, Crash-Resume-Journal, Multi-Tab-Cloud-Routing, Selector Doctor, `/arena`-Benchmarker, `/project/scan` + `/doctor/repair`, `invite --stream`. Als Nächstes: Shadow-Architect-Failover (signierte `#shadow=`-Einladungen), $0-P2P-Signaling, 2-of-2-ZK-Belege.

Vollständiges Design: [ARCHITECTURE.md](ARCHITECTURE.de.md) · Praktische Setups:
[RECIPES.md](RECIPES.de.md)

## Einschränkungen (nicht verhandelbar)

- Jede Datei ≤350 LOC — erzwungen durch `node scripts/audit.mjs`, einschließlich dieser Docs. Saubere vertikale Formatierung; keine gegolften Einzeiler.
- Null dynamische HTML-Sinks (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) in allen JS-Quellen. DOM wird mit `createElement` + `textContent` gebaut.
- Null npm-Laufzeitabhängigkeiten, Extension und Runner gleichermaßen.
