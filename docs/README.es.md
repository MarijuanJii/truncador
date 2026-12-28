> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Instalar en Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.5.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — Motor de ejecución multi-IA determinista y compresor de contexto

**v0.5.0** — compresión de contexto local-first, redacción de secretos y control QA para sesiones largas de programación con AI — ahora con el cockpit web (`/deck`), la compuerta de quórum 2-of-2, el modo de cambio de marchas VRAM adaptativo, Skill Cartridges firmados, directorio solo-metadatos y `npm run setup` en un comando. Cero dependencias npm en tiempo de ejecución: módulos nativos de Node en el runner, Web APIs del navegador en la extensión, nada más.

Truncador sobrevive a la muerte de las ventanas de contexto. Comprime el estado rodante del proyecto en checkpoints redactados, genera traspasos de un clic entre un **Cloud Architect** (la AI que planifica tu trabajo) y un **Local Workhorse** (el modelo que lo ejecuta), y pasa cada paso QA por un árbitro Sentinel local antes de permitir que cualquier recibo de fallo queme otro turno.

Todo permanece en `chrome.storage.local` y en `127.0.0.1`. Sin servidores, sin telemetría, sin dependencias — ni siquiera al compilar. Disponible en **Chrome Web Store** o carga el build del repo sin empaquetar (ver *Verificar y cargar* abajo).

## Novedades en v0.5.0

**Pass 2 — ejecución determinista y escalado de flota:**

- 🧭 **Compuerta de quórum 2-of-2** (`runner/quorum-gate.mjs`) — el trabajo destructivo requiere acuerdo Architect + Sentinel (PASS/FAIL/TIMEOUT); los patrones de ruta destructivos (`.truncador/`, secretos, auth) se rechazan en seco para auto-aprobación.
- ☁️ **Rescate cloud progresivo** — los pasos locales fallidos escalan Tier 1 local → Tier 2 cloud (solo cargas redactadas) → Tier 3 humano, sin reintentos silenciosos.
- 🔀 **Modo de cambio de marchas VRAM adaptativo** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`) — hot-swap Workhorse ↔ Architect entre nodos bajo presión de VRAM, con ledger de sesión 0600, tope de 2,400 tokens y breaker.
- 📦 **Skill Cartridge firmado** (`runner/cartridge-loader.mjs`) — `truncador-pack.json` solo se carga tras verificar Ed25519; instrucciones no confiables neutralizadas por `fence.js`, claves ejecutables rechazadas en seco.
- 🗺️ **Directorio opt-in de solo metadatos** (`runner/directory-client.mjs`) — heartbeats firmados Ed25519 (TTL 60s) que anuncian capacidades; solo metadatos, endpoints https/loopback únicamente, apagado si no hay `TRUNCADOR_DIRECTORY_URL`.
- 🛠️ **`npm run setup`** (`scripts/setup.mjs`) — afinador de hardware + chequeo del stack en un comando: detección de tier GPU, plan de llama-server, URL de `/deck`.

**Pass 1 — cockpit y voz:**

- 🖥️ **PWA Web Cockpit** — banco de trabajo instalable `GET /deck`: streams SSE en vivo de Sentinel PASS/FAIL + Antibody, tablero de propiedad `[!LEASE]`, barra de arrastre Time-Lapse y cajón StreamSync sandboxeado (gate loopback, cero secretos).
- 🔐 **Pins TOFU persistentes** — claves Ed25519 de pares sobreviven reinicios vía `~/.config/truncador/known-peers.json` (0600); rota con `invite.mjs --unpin`. Sin ruta HTTP de unpin por diseño.
- 🎙️ **Auto-ducking de Discord** — el ducking opcional baja los sink-inputs de media un 35% durante la voz de Discord, con recuperación suave; no-op en Win/macOS.

## Novedades en v0.4.5

- 🎙️ **Co-Director de voz Cross-Reality** — las directivas `[!SAY:]` / `[!ASK_VOICE:]` se parsean de las respuestas de la AI, se redactan primero y luego se hablan con las Web Speech APIs del navegador; el runner expone costuras firmadas `/audio/speak` + `/voice/note`.
- 👑 **Grand Ledger** — fusionador jerárquico de checkpoints: pliega cada checkpoint en un árbol proyecto → fijados-primero con roll-ups deduplicados por proyecto.
- 🧬 **Memoria inmune Antibody auto-reparante** — las firmas de fallo del Sentinel sobreviven reinicios: ≥2 fallos sugiere una cura, ≥4 pone el paso en cuarentena antes de quemar más tokens.
- 🎰 **Router bandit UCB1** — enrutado de modelos autocalibrado sobre un registro de telemetría acotado de 500 entradas.
- 🤝 **Arriendos de propiedad de archivos** (`[!LEASE]`) — arriendos de compañeros con alcance y TTL de 15m; una edición en conflicto recibe `409 LEASE_CONFLICT` en vez de un archivo pisado.
- ⏱️ **Ledger Time-Lapse** — una repetición visual acotada de 200 fotogramas de los veredictos PASS del Sentinel, para ver cómo la cola se cura a sí misma.

## Por qué la mayoría de las herramientas AI fracasan en GPU de consumo de 8GB–16GB

No necesitas una factura de nube ni una tarjeta de 24GB para ejecutar un flujo de trabajo AI serio. Este equipo es un **PC de escritorio — AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB — con un sidecar GTX 1080 8GB en la malla LAN/Tailscale** más un **nivel Architect gratuito en la nube** — y Truncador es lo que hace que esa mezcla funcione: el anonimizado estricto mantiene los secretos en casa, los checkpoints redactados mantienen vivas las ventanas de contexto y el árbitro Sentinel local mantiene honestos a los modelos pequeños. La 4070 Ti ejecuta el Workhorse y el sidecar 1080 asume el Verifier; todo lo demás nunca sale de tu propia red.

## La pila autónoma de 6 roles

Seis contratos de rol forman el núcleo operativo — un *contrato de rol* es un paquete de directivas más una obligación de verificación, no un proceso separado. Un modelo físico puede llevar varios sombreros a lo largo de los turnos; el Sentinel nunca lleva ninguno (es código, no un prompt). Combinaciones de modelos por clase de VRAM: [RECIPES.md](RECIPES.es.md).

| # | Rol | Trabajo | Equipo mínimo | Recomendado |
|---|---|---|---|---|
| 1 | **Architect** | Director / Planificador — descompone el trabajo, posee el orden de la cola | Local `12GB` `Qwen4-35B-A3B` + SearXNG o chat gratuito en la nube | Frontera en la nube `Gemini 2.5 Pro` / `Claude` / `GPT-5`, o pesos abiertos `70B–235B+` |
| 2 | **Scout** | Cartógrafo del repo y ojos de AST/logs — mapea el terreno antes de que nadie edite | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` o `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Ejecutor de código — un paso a la vez dentro de su presupuesto | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Crítico de diffs y de seguridad de dos ejes `Severity × Intent` | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, o cuórum 2-of-2 |
| 5 | **Observer** | Barrido del DOM del navegador y ojos visuales de `📸 Snap Tab` | `0` VRAM — medidor heurístico en `content.js` | `content.js` + clasificador local `1.5B–3B` / `Qwen-VL` |
| 6 | **Sentinel** | Compuerta determinista y reloj autoritativo `ISO-8601` | `0` VRAM, `0` tokens de LLM — puro código Node.js/extensión | Igual — el determinismo es la función |

Cada sesión se abre con el **apretón de manos de preparación previa de 3 pasos**: auto-sondeo de proyecto/runtime por Scout → coincidencia de driver autoconfigurada en `truncador.qa.json` (Extension / Web / Desktop / CLI) → tarjeta de consentimiento acotado de un clic con el 🛑 Kill Switch (`Alt+Shift+K`) armado. Especificación completa: [ARCHITECTURE.md](ARCHITECTURE.es.md) §2.

### Mapa de interacción de los 6 roles

```diff
@@ Architect (planificación) → Scout (ojos de código) → Workhorse (ejecuta) → Verifier (QA dos ejes) @@
+ [!STEP_CONFIG] divide el trabajo · mapa repo/AST · diff por paso · revisión Severity × Intent
@@ Verifier → Sentinel: veredictos entran, recibos salen — compuerta determinista, jamás prompting @@
+ Recibos PASS / FAIL ≤180 tok · sello ISO-8601 · barrera DAG X/X · redacción antes de la salida
@@ Observer (ojos) ⇄ truncador-runner (manos): bucle de autopruebas UI @@
+ Mapa DOM de content.js + 📸 Snap Tab → drivers pluggables reload / click / type → Sentinel compara ambos mapas
! Soft-Skip Gate: errores de harness UI imprevistos → pasos SKIPPED + checklist [!TEST_WALKTHROUGH] (no quema turnos)
```

### Manos + ojos: autopruebas de UI automáticas

El **Observer** es los ojos (mapa del DOM en `content.js` + captura visual `📸 Snap Tab` — cero VRAM como mínimo); **truncador-runner** es las manos (drivers enchufables de reload/click/type). Juntos permiten a Architect y Workhorse verificar compilaciones de UI sin intervención humana:

1. **Ciclo de autoprueba** — el Workhorse parchea un panel; el Observer barre el DOM antes/después mientras el runner recarga, hace clic por todo el flujo y captura errores de consola. Sentinel difdea los dos mapas del DOM + las capturas; ambos ejes limpios → PASS, la cola avanza automáticamente.
2. **Soft-Skip Gate** — un refactor provoca un modal inesperado que bloquea el selector del arnés: es un error *imprevisto* del arnés de UI, no un fallo del producto. El paso se marca SKIPPED (sin turno quemado, sin escalada) y se añade a una lista final `[!TEST_WALKTHROUGH]` para ojos humanos en la revisión.

## Las cuatro acciones clave (modo Simple)

El modo Simple es una sola pantalla: **Target AI**, **Checkpoint Depth**, **Project Scratchpad** y los botones de traspaso. Los cuatro flujos que importan viven en otra pestaña del modo Pro, pero siempre están a un clic del modo Simple:

| Acción | Dónde vive | Qué hace |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Elige un presupuesto de GPU (RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom), escribe `[!CONSTRAINTS]` y arma el presupuesto del troceador. `[!AUTO_DECIDE]` deja que la AI elija el corte. |
| **Compact Send** | Pro → Checkpoints | Copia un checkpoint redactado de ≤180 tokens — el traspaso quirúrgico cuando la ventana está casi llena. |
| **Deep Save** | Pro → Checkpoints | Esquema Deep Save estructurado completo (≤1,200 tokens, redactado): archivos sucios, último comando, diff sin confirmar, estado de tests, siguiente paso. |
| **Chunk & Send** | Pro → Bridge / chunker | Divide cargas que exceden el presupuesto en piezas etiquetadas `[CHUNK i/N]` — `manual` (paso a paso) o `auto` (envíos secuenciados con retardo + gancho de cancelación del kill-switch). |

## Chuleta

### Directivas de cableado (siempre en inglés, cualquier idioma de UI)

| Directiva | Propósito |
|---|---|
| `[!STEP_CONFIG]` | Configuración de paso de 3 ejes: profundidad de contexto, presupuesto de salida, acceso a herramientas — con bloqueos de eje independientes y validación de enumeraciones cerradas. |
| `[!CRITIQUE: stance=...]` | Crítico de co-diseño: Supportive Hardening / Balanced Critic / Devil's Advocate adjunto a cada traspaso. |
| `[!ROADMAP]` | Prompt del Roadmap Architect — le pide a la AI extender, no solo arreglar. |
| `[!CADENCE:]` | Tarjeta de estilo de trabajo (≤90 tokens): ritmo, longitud de turno, frecuencia de chequeos. |
| `[!STATELESS]` | Fuerza una relectura desde cero; sin confiar en contenido de archivos recordado. |
| `[!CONSTRAINTS]` | Límites duros: presupuesto de tokens, techo de hardware, acciones prohibidas — más `style=extract_not_golf` en cada traspaso (código vertical limpio; nada de golf de una línea). |
| `[!AUTO_DECIDE]` | Delega la decisión de corte a la AI (con el chip `⚡ Pick Recommended`). |
| `[!THINKING]` | Perilla de esfuerzo de razonamiento: `off / low / med / high / auto`. Enumeración cerrada — los niveles desconocidos se rechazan, nunca se adivinan. |
| `[!CHECKPOINT]` | Marca un límite de estado reanudable en el flujo. |
| `[!SAY:]` | Co-Director de voz: habla el texto incluido en voz alta con TTS local — redactado antes de llegar a cualquier altavoz. |
| `[!ASK_VOICE:]` | Hace una pregunta y escucha una respuesta hablada con STT local (one-shot). |
| `[!LEASE: files="src/*"]` | Arriendo multiplayer de propiedad de archivos — dos compañeros nunca editan el mismo alcance a la vez (`409 LEASE_CONFLICT`). |

El prefijo de comandos es configurable: `[!` canónico, `::` y `@trunc:` aceptados.

### Redacción por niveles (`redactor.js`)

- Nivel **local** (predeterminado): claves de OpenAI/GitHub/Google, tokens `Bearer`, bloques PEM, asignaciones `api_key=`, rutas del home — enmascaradas antes de guardar o exportar.
- Nivel **cloud**: añade PII e identificadores de red (correos, hosts `.internal` / `.lan` / `.corp`) para todo lo que sale de la máquina.

### Preajustes de hardware

| Preajuste | Presupuesto | Caso de uso |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Workhorse local de 12GB + architect de frontera en la nube. |
| Pascal 6GB | 1,800 tokens | GPU más antigua; fuerza una compactación agresiva. |
| 🎮 Game Dev | 4,096 tokens | Godot/Unity/Bevy — inyecta GC `gamedev=strict` + reglas de modularidad en `[!CONSTRAINTS]`. |
| Custom… | 256+ (paso 256) | Cualquier equipo; alimenta directamente al troceador. |

### Herramientas de sesión

- **📸 Snap Tab** — captura la pestaña activa en un borrador de checkpoint en un paso.
- **Project Pills** — acotado de checkpoints por proyecto con ordenación (Newest / Project A-Z / Pinned); hasta 500 checkpoints, todos redactados.
- **🛑 Kill Switch** (`Alt+Shift+K`) — detiene la entrega automática de trozos y voltea el `TRUNCADOR_KILL` del runner (SIGKILL a cada grupo de procesos rastreado).
- **🤖 Auto-AI Orchestrator** — interruptor de puente en el popup que hace una instantánea de tu último Deep Save, lanza una sesión con cwd fijado en el runner, la conduce con comandos barra (`/new`, `/compact`, `/undo`, `/status`) y reconcilia el estado previo/posterior cuando paras o pulsas **Revert & Stop Now**.
- **Top Docked AI Override HUD** — banner persistente (nunca un modal) cuando un traspaso de AI sobrescribe los valores base guardados. Instanteiza tu línea base, protege los ejes bloqueados de ser sobrescritos, revierte automáticamente al completar o reabrir tras un fallo, y recupera estados de anulación huérfanos en el siguiente arranque.

### Daemon local de orquestación

`runner/truncador-runner.mjs` se une **solo a 127.0.0.1** (puerto 4815):

- HMAC-SHA256 `X-Truncador-Sig` sobre `${ts}.${method}.${path}.${body}` con ventana de repetición ≤60s y comparación `timingSafeEqual`.
- `audit.jsonl` de solo adjunción (rota a los 5 MB; últimos 50 eventos en RAM).
- Mutex FIFO serializado, despacho idempotente vía `idempotencyKey`, watchdog de token estancado de 20s, limpieza de grupos de procesos al kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`): Verifier → Sentinel → Architect por cada paso QA. Los fallos producen un recibo FAIL quirúrgico de ≤180 tokens, redactado mediante TruncadorRedactor. El mismo `stepId+diffSignature` que falla dos veces seguidas activa la **Escalada de 2 turnos**: la ejecución se detiene con `ESCALATION_REQUIRED` en lugar de quemar un tercer turno.

### Clúster de nodos (v0.3.0-dev)

`runner/node-registry.mjs` convierte una máquina en una vista de flota: los pares vienen de `TRUNCADOR_NODES` (matriz JSON o URLs separadas por comas) o de `~/.config/truncador/nodes.json`, y cada nodo se sondea en vivo (`GET /health` + `/props` de llama-server → modelo de GPU, VRAM MiB, ranuras libres/totales).

- **`GET /nodes` / `POST /nodes`** (registro · latido · borrado) viven en el runner y se firman con HMAC como todos los demás endpoints; los cambios se difunden por SSE (`event: nodes`).
- **Enrutamiento de roles 🔒 Locked / 🔄 Dynamic**: `selectNodeForRole()` es determinista — los expertos bloqueados ganan a los respaldo dinámicos, los empates se deciden por ranuras libres y luego por id. El panel **Node Cluster** del popup (`extension/popup-nodes.js`, Pro → Bridge) cambia un nodo entre ambos modos con un clic.
- **Sandbox Saboteur** (`runner/sandbox-runner.mjs`): lotes de prueba acotados corren en contenedores Podman rootless desechables (fallback Docker) — montaje de solo lectura del repo, staging tmpfs, `--network=none --memory=512m --cpus=1`, tope ≤30s. Sin runtime → `sandbox_unavailable`; nunca hay degradación al host sin sandbox.
- **Sonda visual del Observer** (`runner/observer-probe.mjs`): una captura (≤4 MB) se convierte en un veredicto `{pass, summary, issues[]}` de ≤180 tokens, enrutado a nodos que anuncian el rol `observer`.
- **`node scripts/doctor.mjs`** — chequeo ✅/⚠️/❌ del stack en un paso (runner, ranuras libres de llama-server, GPU, sandbox listo, timeouts del proveedor), ~1.5s; **`npm run bump -- <semver>`** avanza los cinco archivos de versión a la vez y el audit revierte esa sincronía en cada release.

### Flota indie descentralizada

Sin servidor central, sin cuentas, sin intermediarios en la nube — un "estudio" es solo las máquinas de tus amigos unidas al registro del host con un token de invitación:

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

Manual de hot-swap (intercambiar máquinas de amigos a mitad de sesión sin perder overrides de rol): [RECIPES.md](RECIPES.es.md) § Hot-Swap Cluster.

### Hardening y evidencia anti-tampering (v0.4.0 Pass 2C)

- **Log de auditoría con cadena HMAC** (`runner/audit-chain.mjs`) — cada línea de `audit.jsonl` lleva `{ chain: { prev, mac } }`; editar, borrar, copiar o reordenar cualquier línea rompe la cadena y `npm run audit:logs` reporta el primer archivo dañado + número de línea. Firmado con una clave dedicada estable 0600 (no la clave efímera del runner); las truncaciones de cola se detectan contra el mac de cabecera registrado externamente. Semántica completa + limitaciones: [SECURITY.md](SECURITY.es.md).
- **Hardening del registro de nodos** — los cuerpos de respuesta de sondas se leen en streaming con tope duro de 256 KB (`readCappedJson`); cargas ANSI en id/url/label/gpu aportados por el par se eliminan antes de normalizar; el anclaje **TOFU de clave Ed25519** rechaza re-registros que intercambien la clave pública de un nodo ya anclado (`POST /nodes` responde `400`).
- **CSP del manifest + gates 9–10 del audit** — las páginas de la extensión reciben una CSP `'self'` por defecto (sin `unsafe-inline`/`unsafe-eval`, `connect-src` loopback); los host permissions requeridos deben ser sitios exactos; los comodines solo se permiten bajo `optional_host_permissions`. Ambos los exige `npm run audit` en cada release.
- **Suite de fuzzing adversarial** (`tests/fuzz-hardening.test.js`) — 500 iteraciones deterministas: payloads de eventos con contaminación de prototipo, operaciones de tampering de cadena (flip de bits / borrado / copia / reordenación / basura insertada), desbordes del cuerpo de sondas, inyección ANSI y secuencias de intercambio de claves TOFU.

### Game Dev y pooling comunitario de cómputo (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — lee `nvidia-smi`, mapea la VRAM a un tier (scout / workhorse / architect), imprime el comando exacto de `llama-server` para tu tarjeta, y con `--bench` mide tok/s de decodificación reales contra un servidor en marcha. Amigable con ranura única: planifica para `total_slots = 1`.
- **`node scripts/invite.mjs`** (`npm run invite`) — acuña un token de invitación base64url (URL del host, id de nodo, par ZK nuevo, clave del runner, expiración). Tu amigo ejecuta la línea de un clic impresa; el flujo de unión es zk-challenge → sign → verify → registro vía `POST /nodes`. Los tokens caducados o alterados resuelven a null.
- **`POST /project/init`** (`runner/project-init.mjs`) — arranca un directorio de proyecto sin git: detección automática del motor (godot/unity/unreal/bevy/web), `.gitignore` acorde al motor, plantilla GDD y rama `truncador-ai` cuando existe git. Nunca sobrescribe archivos existentes.
- **Gate de lint Game Dev** (`runner/gamedev-gate.mjs`, también vía `POST /gamedev/check`) — chequeos estáticos: modularidad (scripts >350 LOC), archivos `.meta` huérfanos, referencias `res://` sin resolver y jitter de GC en bucles calientes (`new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate` dentro de `_process`, `Update(`, `tick()`…). Mismas reglas que el preset 🎮 inyecta en `[!CONSTRAINTS]`.

## Velocidad vs. rigor — elige tu perilla

| Perilla | Riguroso (predeterminado) | Prototipado rápido |
|---|---|---|
| Techo de archivos | ≤350 LOC por archivo, exigido por `scripts/audit.mjs` | Relaja el techo localmente para un spike; reaudita antes de fusionar |
| Ruta QA | Sentinel gate en cada paso: más lento, pero los recibos quedan limpios y la escalada es automática | `[!THINKING: off]` + `node --test tests/` manual una vez al final |
| Traspasos | Compact Send ≤180 tok, esquema Deep Save, redacción en ambos niveles | Vista previa de carga cruda, pegar y salir |

La regla práctica: **el rigor se paga solo en el momento en que una sesión abarca dos ventanas de contexto.** Por debajo de esa línea, publica rápido; por encima, deja que el Sentinel gate y la disciplina de checkpoints recuerden por ti.

## Verificar y cargar (copiar-pegar)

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

## Visión de escalado (hoja de ruta evolutiva)

- **v0.2.3-dev** — Away Mode: adaptadores stdin con cwd bloqueado, Auto-KV Reset, Diff-Hash Loop Breaker, commits WIP atómicos, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, aprobaciones por msmtp/webhook.
- **v0.3.0-dev** — Registro de clúster multi-nodo con enrutamiento de roles 🔒 Locked / 🔄 Dynamic y el panel Node Cluster del popup; sandbox Saboteur rootless `--network=none`; sonda visual del Observer; `doctor.mjs` + `bump-version.mjs`.
- **v0.3.1** — Pie de atribución en el popup (autor + enlaces open source), respaldo de alternancia pausa/reanudar Alt+Shift+K en el content script y el popup, y un comando de portapapeles ▶ Start Runner corregido.
- **v0.4.0** — Afinador de hardware (`tune.mjs`), tokens de invitación de cómputo entre amigos con handshake ZK de unión (`invite.mjs`), arrancador de proyectos sin git (`POST /project/init`), preset Game Dev + gate de lint Scene/Meta/GC (`gamedev-gate.mjs`), y hardening Pass 2C: log de auditoría con cadena hash, anclaje TOFU de nodos, límites de sondas, gates CSP del manifest.
- **v0.4.5** — Co-Director de voz Cross-Reality (`[!SAY:]` / `[!ASK_VOICE:]`), 👑 Grand Ledger, memoria inmune Antibody auto-reparante, router bandit UCB1, arriendos de propiedad de archivos (`[!LEASE]`) y ledger Time-Lapse — todos los módulos implementados y probados.
- **v0.5.0** *(actual)* — PWA cockpit web (`/deck`, streams SSE en vivo + Time-Lapse), pins TOFU persistentes, auto-ducking de Discord; compuerta de quórum 2-of-2, rescate cloud progresivo, modo de cambio de marchas VRAM adaptativo (`[!SHIFT_ROLE]`), Skill Cartridges firmados, directorio solo-metadatos y `npm run setup`. Lo siguiente: escuadras — federación jerárquica de 4–6 nodos, promoción/rebalanceo de roles, `[!RACE: n=2]` condicional, `DRAINING_NODE` ⏸ Finish & Leave con ETA de cuenta atrás en vivo; el failover de Shadow Architect y la señalización P2P de $0 siguen en el blueprint.

Diseño completo: [ARCHITECTURE.md](ARCHITECTURE.es.md) · Configuraciones prácticas:
[RECIPES.md](RECIPES.es.md)

## Restricciones (innegociables)

- Cada archivo ≤350 LOC — exigido por `node scripts/audit.mjs`, incluidas estas docs. Formato vertical limpio; nada de golf de una línea.
- Cero sumideros HTML dinámicos (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) en ningún código JS. El DOM se construye con `createElement` + `textContent`.
- Cero dependencias npm en tiempo de ejecución, tanto la extensión como el runner.
