> 🌐 [English](../SECURITY.md) · [README](README.de.md)

# Truncador — Security-Modell (v0.6.0)

Truncador ist eine local-first, dependencies-freie Browser-Extension für AI-Kontext-Kompression, plus ein optionaler lokaler Runner-Daemon und ein Multi-Knoten-Cluster. Dieses Dokument ist die audit-fähige Zusammenfassung ihrer Security-Haltung.

## 12-Schichten-Verteidigungskarte (v0.6.0)

Vier Vertrauenszonen, zwölf Schichten — wird eine einzelnen Schicht kompromittiert, überleben die folgenden Verteidigungen:

| Vertrauenszone | Schichten |
| --- | --- |
| 🟢 **Zone 1 — Browser** (Extensions-Seiten & Content-Scripts) | **L1** strikte Allowlist der Seiten-Hosts + willkürliche origins nur per Klick · **L2** null dynamische HTML-Sinks + CSP `'self'`, kein inline/eval · **L3** mehrstufige Redaktoren — Secrets *entfernt* vor Speichern, Zwischenablage & Export |
| 🔵 **Zone 2 — Daemon-Loopback** (`127.0.0.1:4815`) | **L4** Loopback-Bindung + Host-Header-Gate (`403 HOST_REJECTED`) · **L5** HMAC-SHA256-Anforderungssignaturen, Replay-Fenster ≤60 s, `timingSafeEqual` · **L6** Append-only Audit-Log mit Hash-Kette (Manipulation *beweisbar*) |
| 🟣 **Zone 3 — Flotten-Mesh** (LAN / Tailscale-Peers) | **L7** TOFU-Pins von Ed25519-Keys, persistent in `known-peers.json` 0600 · **L8** Probe-Body-Limit 256 KB + ANSI-Striping der Peer-Metadaten · **L9** rootless Saboteur-Sandbox: `--network=none`, Read-only-Repo, 512 MB / 1 CPU / 30 s |
| 🟠 **Zone 4 — Execution Gateway** (v0.5.0 → v0.6.0) | **L10** 2-of-2-Quorum-Gate: destruktive Pfade (`.truncador/`, Secrets, auth) nie automatisch freigegeben · **L11** signierte Skill Cartridges: Ed25519-Verifikation, `fence.js` neutralisiert nicht vertrauenswürdige Anweisungen, ausführbare Keys werden trocken abgelehnt · **L12** Opt-in-Metadaten-Directory nur, Ed25519-signierte Heartbeats, nur https-/Loopback-Endpunkte |

Quert invarianten: null npm-Laufzeitabhängigkeiten (nur Node-native Module), deterministische Hash-Releases (`SHA256SUMS.txt`), `shell: false` bei jedem Spawn — Tore 1–10 werden bei jedem Release via `npm run audit` erzwungen.

## Threat Model — Extension

| Bedrohung | Mitigation |
| --- | --- |
| Extension liest beliebige Sites | Strenge AI-Site-Allowlist in `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) plus `activeTab`. Alles andere erfordert einen expliziten Per-Origin-Grant via `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) und den Click-to-Grant-Flow „Enable on Current Site". |
| Secrets lecken in Storage / Zwischenablage / Exporte | `redactor.js` scrubbt API-Keys, Bearer/JWT-Tokens, SSH- & PGP-Private-Key-Blöcke, generische Secret-Zuweisungen und Home-Directory-Benutzernamen (`/home/<user>` → `/home/Guest`), **bevor** irgendetwas in `chrome.storage.local` persistiert, in die Zwischenablage kopiert oder exportiert wird. Jede Redaction liefert `{ redactedText, redactionCount, matchedRules }` zurück, damit der *Preview Raw Payload*-Inspektor exakte Stats zeigt. |
| DOM-XSS via injizierten HTML | Zero-`innerHTML`-Politik: Die gesamte dynamische UI (Popup und Content-Script) wird ausschließlich mit `document.createElement` + `textContent` gebaut. Das verhindert auch, dass Trusted-Types-CSP-Seiten (z. B. Gemini) die Injection blockieren. Kein `outerHTML`, kein `insertAdjacentHTML` irgendwo in `extension/`. |
| Prompt-/Checkpoint-Korruption durch verschachtelte Code-Fences | `protocol.js#wrapSafeMarkdownFence` berechnet den längsten Backtick-Run im Payload und wickelt ihn in einen Fence einen Tick länger (`maxRun + 1`, Minimum 3), damit verschachtelte ```` -Blöcke Checkpoint-Copy-Bubbles nie brechen. |
| Supply-Chain / manipuliertes Release | Builds sind dependencies-freie Skripte; Releases werden deterministisch gepackt und jedes Artefakt wird in `dist-releases/SHA256SUMS.txt` (SHA-256) zur Verifikation gehasht. |
| Datenexfiltration | Die Extension macht keine eigenen Netzwerkaufrufe. Der gesamte Zustand lebt in `chrome.storage.local` / `sessionStorage`; Backups sind ausschließlich nutzerinitiierte Datei-Downloads. |

## Threat Model — Runner & Node-Cluster (v0.3.0 → v0.4.0 Pass 2C)

Der optionale lokale Runner (`runner/truncador-runner.mjs`, Default `127.0.0.1:4815`) stellt Audit-Log, Node-Registry und Session-Routen bereit. Er ist gehärtet, als wäre jede Anfrage feindlich:

| Bedrohung | Mitigation |
| --- | --- |
| LAN-/Drive-by-Zugriff auf den Daemon | Loopback-Bind per Default plus Host-Header-Allowlist-Gate — alles andere bekommt `403 HOST_REJECTED` (wird auditiert). Slowloris-artige stockende Requests sterben an einem Idle-Timeout-Cap. |
| Unsignierte oder replayte Anfragen | Jede Nicht-GET-Route erfordert `X-Truncador-Sig`: HMAC-SHA256 über Timestamp + Methode + Pfad + Body, signiert mit einem persistenten 0600-Secret (`~/.config/truncador/runner.secret`, nur per `--rotate-secret` erneuert), das out-of-band verteilt wird (Invite-Handshake). Timestamps außerhalb eines ≤60-s-Fensters werden abgelehnt; der Vergleich ist `timingSafeEqual`. Fehlschläge liefern `401 BAD_SIGNATURE` zurück und werden auditiert. |
| Gefälschte / überdimensionierte Peer-Probe-Antworten | `node-registry.mjs` streamt Probe-Bodies durch `readCappedJson` mit hartem 256-KB-Cap (`MAX_PROBE_BODY_BYTES`) — ein unbegrenzter oder feindlicher JSON-Body bricht die Probe ab (der Knoten degradiert graceful und bleibt online), statt den Speicher zu erschöpfen. |
| Terminal-Escape-Injection via Node-Metadaten | Peer-gelieferte `id`, `url`, `label`- und `gpu`-Strings laufen vor der Normalisierung durch `stripAnsi()` (CSI/OSC/lone-ESC-Entfernung, fixed-point), damit ANSI-Payloads nie wieder in `/nodes`-Output oder Terminal-Logs auftauchen. |
| Node-Identity-Swap (MITM-Re-Registrierung) | Ed25519-**TOFU-Key-Pinning**: Der erste für eine id gesehene `publicKey` (88 Hex-Zeichen = SPKI DER) wird gepinnt; ein späterer Upsert mit anderem Key wirft und erscheint als `400` auf `POST /nodes`. Seit v0.5.0 sind Pins persistent in `~/.config/truncador/known-peers.json` (0600, überschreibbar via `TRUNCADOR_KNOWN_PEERS_PATH`), sodass Neustarts den Key-Austausch nicht mehr waschen; das Entfernen ist ein Ops-Vorgang (`invite.mjs --unpin <nodeId>`, nach out-of-band-Fingerprint-Verifikation) — per Design **kein HTTP-Unpin-Pfad**. |
| Audit-Log-Manipulation (Edit / Delete / Duplizieren / Reorder) | Jede Audit-Zeile ist HMAC-hash-gechained: `{ chain: { prev, mac } }` wobei `mac = HMAC-SHA256(auditKey, prev + "." + body)` (`runner/audit-chain.mjs`). Die Verifikation folgt einer Rotations-Generation und meldet die erste gebrochene Zeile. Siehe Einschränkungen unten — das ist Tamper-*Beleg*, nicht -Verhinderung. |
| Key-File-Verwechslung | Der Chain-Key ist ein dediziertes stabiles Secret (Default `runner/audit/audit.key`, Mode 0600, gitignored; Env `TRUNCADOR_AUDIT_KEY` gewinnt) — bewusst **nicht** das Runner-Secret, das rotieren kann (`--rotate-secret`) und deshalb keine Chain verankern kann. Eine korrupte vorhandene Key-Datei failt closed, statt still eine neue Chain zu starten. |

### Audit-Chain-Semantik (sei präzise, was sie beweist)

- **Strict**: interne `prev`/`mac`-Verknüpfung. Editieren, Löschen, Duplizieren, Reorderen oder Einfügen einer beliebigen Zeile bricht die Chain, und die Verifikation meldet exakte Datei + Zeile + Grund. Die Chain rückt erst nach einem durablen Write vor, daher hinterlässt ein fehlgeschlagener Append nie eine Lücke.
- **Soft genesis**: Rotation überschreibt `<name>.1.jsonl`, sodass der überlebende Head nach zwei Rotationen legitimerweise eine verlorene History fortsetzt. Das ist von einem gelöschten Archiv nicht zu unterscheiden und meldet `fromGenesis:false` (CLI WARN) statt zu failen. Archivar `runner/audit/`, um volle Genesis-Abdeckung wiederherzustellen.
- **Upgrade-Hinweis**: Ein legacy unchained `audit.jsonl` (pre-v0.4.0) failt die Verifikation, sobald Chaining an ist — beim Upgrade einmal löschen oder rotieren.

## v0.5.0-Addendum — Cockpit, persistente Pins, Auto-Ducking & Execution-Gates

- **2-of-2-Quorum-Gate** (`runner/quorum-gate.mjs`): destruktive Arbeit braucht Konsens von Architect + Sentinel (PASS/FAIL/TIMEOUT); destruktive Pfadmuster (`.truncador/`, Secrets, auth) werden für Auto-Freigabe trocken abgelehnt.
- **Progressives Cloud-Rescue**: fehlgeschlagene lokale Schritte eskalieren Tier 1 lokal → Tier 2 Cloud (nur redigierte Payloads) → Tier 3 Mensch; keine stillen Retries.
- **Adaptiver VRAM-Shift-Modus** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`): Workhorse ↔ Architect Hot-Swap zwischen Knoten unter VRAM-Druck; Session-Ledger 0600, 2,400-Token-Limit und Circuit-Breaker inklusive.
- **Signierte Skill Cartridges** (`runner/cartridge-loader.mjs` + `fence.js`): `truncador-pack.json` wird erst nach Ed25519-Verifikation geladen; nicht vertrauenswürdige Anweisungen werden neutralisiert, ausführbare Keys (Commands, Skripte) trocken abgelehnt — eine Cartridge trägt Prompts, nie Code.
- **Persistentes TOFU-Pinning + Discord Auto-Ducking + Web-Cockpit**: `known-peers.json` (0600, atomar geschrieben; korrupte Datei failt closed auf leere Pins und wird auditiert) überlebt Neustarts; Medien-Sink-Inputs werden während Voice automatisch geduckt (`pactl`/`wpctl` mit Argument-Arrays, `shell: false`); das Read-only-`/deck`-Cockpit ist loopback-gated, secret-frei und sein StreamSync-iFrame streng auf die exakte HTTPS-Origin sandboxes; der Directory-Client (`runner/directory-client.mjs`) sendet nur Node-ID/Capabilities — keine Payloads, Pfade oder Keys — und bleibt aus, solange kein `TRUNCADOR_DIRECTORY_URL` gesetzt ist.

## v0.4.5-Addendum — Voice, Leases & Immungedächtnis

- **Voice-Co-Director-Redaction**: `[!SAY:]` / `[!ASK_VOICE:]`-Äußerungen laufen durch den Redactor vor der Synthese; rohe Secrets erreichen nie einen Speaker oder den signierten `/audio/speak`-Seam (HMAC-gated wie jede Nicht-GET-Route).
- **File-Ownership-Leases** (`runner/lease-manager.mjs`) machen gleichzeitige Edits zu einem expliziten `409 LEASE_CONFLICT` statt stillen Clobberings; TTL-begrenzt (Default 15m, max 60m), damit ein toter Teammate einen Scope nie für immer lockt.
- **Antibody-Quarantäne ist fail-closed**: Ein Schritt, der ≥4 Failure-Signaturen auslöst, wird in Quarantäne gestellt, bevor er weitere Tokens verbrennen oder redigierte Inhalte re-exponieren kann.

## Manifest- & Packaging-Gates (`scripts/audit.mjs`, gelaufen via `npm run audit`)

Zehn automatisierte Gates erzwingen die harten Constraints; die security-relevanten:

- **Gate 2** — null dynamische HTML-Sinks (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) in extension/, runner/ und scripts/.
- **Gate 8** — keine Shell-Escape-Klappen: null `shell: true`-Spawn-Optionen und null direkte Child-Process-Exec-Sinks irgendwo in runner/ oder scripts/.
- **Gate 9** — Manifest-CSP existiert unter `content_security_policy.extension_pages` mit `'self'`-Defaults, ohne `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`, und einem `connect-src`, der den Loopback-Runner erreichbar hält (`127.0.0.1` + `localhost`).
- **Gate 10** — erforderliche `host_permissions` müssen exakte Sites sein; Host-Teil-Wildcards (`<all_urls>`, scheme://host-star) sind nur unter `optional_host_permissions` erlaubt.

## Invarianten (erzwungen durch Review + Tests)

1. **Keine dynamischen HTML-Sinks.** Ein Grep nach `innerHTML`, `outerHTML`, `insertAdjacentHTML` innerhalb von `extension/` muss leer bleiben.
2. **Redact before persist/display.** Jeder Storage-Write, Clipboard-Write, Backup-Export und Payload-Preview läuft durch `TruncadorRedactor`.
3. **Rohe Secrets werden nie geloggt.** Kein `console.log` von Nutzer-Payloads; nur Counts und Regelnamen dürfen geloggt werden.
4. **Deterministisches Packaging.** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` produzieren identische Datei-Sets und schreiben `SHA256SUMS.txt`.
5. **Null npm-Laufzeitabhängigkeiten.** Nur Node.js-Built-ins (`crypto`, `fs`, `path`, `http`) im gesamten Repo.

## Datenfluss

```
  popup.html/popup.js ──messages──▶ background.js (service worker / event page)
        │                              │
        │ redactor.js (save/export)    │ commands: Alt+Shift+C / Alt+Shift+S
        ▼                              ▼ tabs.sendMessage (+ scripting fallback)
 chrome.storage.local ◀──────── content.js (AI hosts only)
                                    │      │
                          selectors.js   protocol.js / i18n.js
                          (DOM finders)  (tags, fences, labels)
```

- `popup` ↔ `background`: Einstellungen, Snooze-Alarme, Checkpoint-Anfragen.
- `background` ↔ `content`: Capture-/Checkpoint-/Insert-Prompt-Nachrichten; das Content-Script läuft nur auf Allowlist-Origins.
- `protocol.js` definiert die kanonischen Wire-Tags (`[!FOCUS:]`, `[!CHECKPOINT]`, …), die **immer Englisch** sind, unabhängig von der UI-Sprache; `i18n.js` lokalisiert nur menschenlesbare Labels.

## v0.6.0-Addendum — Architect-Gedächtnis & Cartridge-Export

- **Signierter kontrastiver Cartridge-Export** (`POST /architect/cartridge/export`): nur Lessons mit `weight >= 0.65` sind eligible, und jedes exportierte Pattern läuft *vor* dem Signieren durch den mehrstufigen Redactor — Secrets können nie einen Pack reiten. Der Ed25519-Private-Key kommt aus der Env `TRUNCADOR_CARTRIDGE_PRIVKEY` (PEM oder base64-Seed); ist sie nicht gesetzt, wirft die Route ein ephemeres Keypair und gibt nur die öffentliche Hälfte zurück. Der Export ist fail-closed: Ein Archiv ohne verifizierte Lessons antwortet mit `424 NO_VERIFIED_LESSONS` statt einen fast-leeren Pack auszuliefern.
- **Archiv-Privatsphäre**: Das JSONL-Archiv lebt unter `~/.config/truncador/architect-archive.jsonl` mit Mode `0600` und verlässt die Maschine nie außer durch den verifizierten Export oben; `[!POTENTIAL_PATTERN]`-Captures speichern redigierte Anti-/Fix-Pattern-Paare, keine rohen Transkripte.
- **Crash-Resume-Schritt-Journal** ist likewise nur lokal (Loopback-Daemon), damit ein Crash mid-Session replays, ohne dass irgendein State das Netzwerk überquert.

## Bekannte Einschränkungen (ehrliche Liste)

1. **Tail-Truncation ist ohne externen Anker nicht detektierbar.** Ein Angreifer mit Write-Zugriff kann die letzten Zeilen verwerfen und nichts neu stempeln — die Chain verifiziert trotzdem bis zum neuen Tail. `npm run audit:logs` druckt den Head-Mac; notiere ihn off-box (oder liefere `audit.jsonl` read-only / off-machine aus), um Truncation zu erkennen.
2. **Der Chain-Key lebt auf derselben Maschine wie das Log.** Ein Angreifer auf Root-Level kann beide lesen und eine gefälschte History neu signieren. Die Chain erhöht die Hürde für beiläufige Manipulation und liefert forensische Belege; sie ist kein Remote-Attestation-System.
3. **TOFU-Pins teilen die Vertrauensdomäne des Hosts.** Seit v0.5.0 sind Pins persistent über Neustarts hinweg, aber die Pin-Datei liegt auf derselben Maschine: ein Angreifer auf Root-Ebene kann sie lesen und ersetzen. Paare es für Flotten mit hoher Assurance mit out-of-band-Fingerprint-Checks.
4. **Legacy-Logs failen einmal.** Upgrade von pre-v0.4.0: Das vorhandene unchained `audit.jsonl` löschen oder rotieren, bevor du Verifikationsergebnissen vertraust.

## Eine Schwachstelle melden

Öffne **kein öffentliches Issue** für Sicherheitsprobleme. Melde sie über einen dieser Kanäle:

- ✉️ E-Mail an **marijuanjii@gmail.com** (bevorzugt — PGP auf Anfrage), oder
- 🐙 GitHub **Private Vulnerability Reporting** im Security-Tab des Repos.

Bitte reproduce Schritte, betroffene Version (Popup-Footer oder `package.json`) und eine Impact-Bewertung beilegen. Bestätigung innerhalb von 72 h erwartet; Fixes landen gate-gesichert mit dem nächsten Patch — mit Nennung, außer du wishst Anonymität.