> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — Autonomer KI-Workflow-Orchestrator & Kontext-Kompressor

**v0.2.3-dev** — lokale-first Kontextkompression, Secret-Redaction und QA-Gating für lange KI-Coding-Sessions. Null npm-Laufzeitabhängigkeiten: Node-Built-ins im Runner, Browser-Web-APIs in der Extension, sonst nichts.

Truncador überlebt den Tod von Kontextfenstern. Es komprimiert rollenden Projektzustand in redigierte Checkpoints, erzeugt One-Click-Handoffs zwischen einem **Cloud Architect** (der KI, die Ihre Arbeit plant) und einem **Local Workhorse** (dem Modell, das sie ausführt), und schickt jeden QA-Schritt durch einen lokalen Sentinel-Schiedsrichter, bevor ein Fehlerbeleg überhaupt einen weiteren Turn verbrennen darf.

Alles bleibt in `chrome.storage.local` und auf `127.0.0.1`. Keine Server, keine Telemetrie, keine Abhängigkeiten — nicht einmal zur Build-Zeit.

## Warum die meisten KI-Tools auf Consumer-GPUs mit 8GB–16GB scheitern

Sie brauchen keine Cloud-Rechnung und keine 24GB-Karte für einen ernsthaften KI-Workflow. Dieses Setup ist ein **Gaming-Laptop + eine staubige Reserve-GPU (eine GTX 1060 6GB)** plus ein **kostenloser Cloud-Architect-Tier** — und Truncador ist das, was diese Mischung funktionieren lässt: strikte Anonymisierung hält Secrets zu Hause, redigierte Checkpoints halten Kontextfenster am Leben, und der lokale Sentinel-Schiedsrichter hält kleine Modelle ehrlich. Die Reserve-GPU betreibt den Workhorse; der kostenlose Cloud-Tier betreibt den Architect; alles andere verlässt niemals `127.0.0.1`.

## Der 6-Rollen-Autonome-Stack

Sechs Rollenverträge bilden den operationellen Kern — ein *Rollenvertrag* ist ein Direktivenbündel plus Verifikationspflicht, kein separater Prozess. Ein physisches Modell kann über Turns mehrere Hüte tragen; der Sentinel nie (er ist Code, kein Prompt). Modell-Paarungen pro VRAM-Klasse: [RECIPES.md](../RECIPES.md).

| # | Rolle | Aufgabe | Minimales Rig | Empfohlen |
|---|---|---|---|---|
| 1 | **Architect** | Direktor / Planer — zerlegt Arbeit, bestimmt die Warteschlangen-Reihenfolge | Lokal `12GB` `Qwen4-35B-A3B` + SearXNG oder kostenloser Cloud-Chat | Cloud-Frontier `Gemini 2.5 Pro` / `Claude` / `GPT-5`, oder `70B–235B+` Open-Weight |
| 2 | **Scout** | Repo-Mapper & AST/Log-Augen — kartiert das Gelände, bevor jemand editiert | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` oder `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Code-Executor — einen Schritt nach dem anderen im eigenen Budget | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Diff- & zweiachsiger `Severity × Intent` Security-Kritiker | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, oder 2-of-2 Quorum |
| 5 | **Observer** | Browser-DOM-Scrubbing & visuelle Augen via `📸 Snap Tab` | `0` VRAM — Heuristik-Meter in `content.js` | `content.js` + lokaler `1.5B–3B` Klassifikator / `Qwen-VL` |
| 6 | **Sentinel** | Deterministisches Gate & autoritative `ISO-8601` Uhr | `0` VRAM, `0` LLM-Tokens — reiner Node.js/Extension-Code | Gleiches — Determinismus ist das Feature |

Jede Session beginnt mit dem **3-Schritt-Pre-Flight-Readiness-Handshake**: Auto-Probe von Projekt/Runtime durch Scout → Treffer auf den auto-konfigurierten `truncador.qa.json`-Treiber (Extension / Web / Desktop / CLI) → One-Click-Scoped-Consent-Karte mit scharfgestelltem 🛑 Kill Switch (`Alt+Shift+K`). Vollständige Spezifikation: [ARCHITECTURE.md](../ARCHITECTURE.md) §2.

### Interaktionskarte der 6 Rollen

```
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

## Cheat-Sheet v0.2.3-dev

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

Das Befehlspräfix ist konfigurierbar: `[!` kanonisch, `::` und `@trunc:` akzeptiert.

### Gestufte Redaction (`redactor.js`)

- **local**-Tier (Standard): OpenAI-/GitHub-/Google-Keys, `Bearer`-Tokens, PEM-Blöcke, `api_key=`-Zuweisungen, Home-Pfade — maskiert vor dem Speichern oder Export.
- **cloud**-Tier: fügt PII und Netzwerk-Identifikatoren hinzu (E-Mails, `.internal` / `.lan` / `.corp`-Hosts) für alles, was die Maschine verlässt.

### Hardware-Presets

| Preset | Budget | Anwendungsfall |
|---|---|---|
| RTX 4070 Ti | 4,096 Tokens | Lokaler 12GB-Workhorse + Frontier-Cloud-Architect. |
| Pascal 6GB | 1,800 Tokens | Ältere GPU; erzwingt aggressive Kompression. |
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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Scaling-Vision (v0.2.3-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode: cwd-gesperrte stdin-Adapter, Auto-KV Reset, Diff-Hash Loop Breaker, atomare WIP-Commits, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, msmtp/webhook-Freigaben.
- **v0.3.0** — Gemischte Multi-GPU-Rigs: Port-/Rollen-Pinning via `CUDA_VISIBLE_DEVICES`, <10 KB JSON-Diffs, null PCIe-Tensor-Splitting.
- **v0.4.0** — Squads: hierarchische Föderation aus 4–6 Knoten, Rollen-Promotion/Rebalancing, bedingtes `[!RACE: n=2]`, `DRAINING_NODE` ⏸ Finish & Leave mit Live-Countdown-ETA.
- **v0.5.0** — Shadow-Architect-Failover (signierte `#shadow=`-Einladungen, 30s-Heartbeat-Leases, verschlüsselte Delta-Sync, STANDBY_ARMED Auto-Resume), $0-P2P-Signaling und 2-of-2-ZK-Belege. Vereinheitlichte PWA `/deck` + `/arena` mit Raum-Policies, Moderation und rollenspezifischen Bestenlisten.

Vollständiges Design: [ARCHITECTURE.md](../ARCHITECTURE.md) · Praktische Setups:
[RECIPES.md](../RECIPES.md)

## Einschränkungen (nicht verhandelbar)

- Jede Datei ≤350 LOC — erzwungen durch `node scripts/audit.mjs`, einschließlich dieser Docs. Saubere vertikale Formatierung; keine gegolften Einzeiler.
- Null dynamische HTML-Sinks (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) in allen JS-Quellen. DOM wird mit `createElement` + `textContent` gebaut.
- Null npm-Laufzeitabhängigkeiten, Extension und Runner gleichermaßen.
