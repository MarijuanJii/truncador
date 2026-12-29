> 🌐 [English](../ARCHITECTURE.md) · [README](README.es.md)

# Truncador — Arquitectura

Referencia de diseño **v0.6.0**. Cada componente abajo obedece las dos restricciones duras de este codebase: **≤350 LOC por archivo** (exigido por `scripts/audit.mjs`) y **cero dependencias npm en tiempo de ejecución** (solo módulos nativos de Node + Web APIs del navegador). Las secciones del roadmap son planos con miras al futuro; el núcleo v0.6.0 está completamente implementado y probado en `tests/`.

## 1. La pila autónoma de 6 roles

Seis contratos de rol forman el núcleo operativo — un *contrato de rol* es un paquete de directivas más una obligación de verificación, no un proceso separado. Los roles se componen: un modelo físico puede llevar varios sombreros a lo largo de los turnos, pero nunca dentro del mismo turno. Los modelos mínimos y recomendados por clase de VRAM viven en [RECIPES.md](RECIPES.es.md).

| # | Rol | Contrato |
|---|---|---|
| 1 | **Architect** | Director / planificador. Planifica, descompone, emite `[!STEP_CONFIG]` / `[!ROADMAP]`. Nunca edita código directamente; posee el orden de la cola. |
| 2 | **Scout** | Cartógrafo del repo y ojos de AST/logs. Mapea la estructura del proyecto, los runners de test y el runtime antes de cualquier edición; ejecuta la sonda previa de solo lectura (§2). |
| 3 | **Workhorse** | Ejecuta un paso a la vez dentro de su presupuesto de hardware. Reporta `+ Added / ~ Changed / ! Gotchas`, nunca divaga sin rumbo. |
| 4 | **Verifier** | Crítico de diffs y de seguridad de dos ejes `Severity × Intent`. Ejecuta el comando del paso y nada más — sin DOM, sin opiniones. Emite `{ code, stdout, stderr }` a través de una costura `exec` inyectada para que los tests permanezcan herméticos (`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | Barrido del DOM del navegador y ojos visuales de `📸 Snap Tab`. Afirma el estado visual con `[!VISUAL_ASSERT]` en vez de confiar en afirmaciones textuales sobre la salida renderizada. Se empareja con las «manos» enchufables de reload/click del runner para autopruebas de UI (§7). |
| 6 | **Sentinel** | El árbitro canónico — código determinista, nunca un prompt. Resume PASS o un recibo FAIL quirúrgico ≤180 tokens, redactado mediante TruncadorRedactor para que los secretos nunca salgan de la máquina. Posee el reloj autoritativo `ISO-8601`, la barrera X/X DAG, los debates de cuarentena y la Escalada de 2 turnos (§7). |

Las personas auxiliares se suman a las seis principales con el mismo estilo de contrato: **Distiller** (comprime cualquier carga a ≤180 tokens sin perder hechos relevantes para decisiones — el compresor detrás de Compact Send), **Saboteur** (probador de caos: repite checkpoints en una sandbox `--network=none` para probar la degradación offline elegante), **Meta-Observer** (toca el stream `⟨think⟩` del modelo; los detectores FACT_PIN y THRASHING avisan al Dispatcher, nunca a mitad de turno) y **Scribe** (mantiene README/ARCHITECTURE/RECIPES y los bundles de locale consistentes con el comportamiento entregado; la paridad la exige el audit).

## 2. El apretón de manos de preparación previa de 3 pasos (`truncador.qa.json`)

Nada se ejecuta contra un rig desconocido. Antes del primer paso QA de una sesión, Truncador ejecuta un apretón de manos de tres pasos:

1. **Auto-sondeo de Scout** — escaneo de solo lectura del proyecto + runtime: gestor de paquetes, runner de test, versión de Node, clase de GPU/VRAM, objetivos del navegador y qué superficies QA existen (Extension / Web / Desktop / CLI). Sin escrituras, sin instalaciones.
2. **Auto-Configure `truncador.qa.json`** — los resultados del sondeo se compilan en una coincidencia de driver: cada superficie recibe su driver (Extension → inyección de `content.js`; Web → barrido de DOM con hosts en lista blanca; Desktop → arnés lanzado por el runner; CLI → `node --test` + audit), más presupuestos de tokens por rol y flags de sandbox. El archivo es la única fuente de verdad que la compuerta Sentinel lee en cada despacho.
3. **Tarjeta de consentimiento acotado de un clic** — el usuario ve exactamente qué se sondeó y qué se ejecutará, con los alcances listados; un clic lo arma. El 🛑 Kill Switch (`Alt+Shift+K`) queda armado *antes* de que se ejecute el primer paso — la detención siempre está a una tecla.

Reejecutar el apretón de manos tras cambios de hardware o del stack es barato e idempotente; los diffs de `truncador.qa.json` son JSON de <10 KB como cualquier otra carga.

## 3. Dispatcher: ticks no preemptivos + cola ponderada

El Dispatcher nunca interrumpe un paso en ejecución. Avanza por **ticks** — oportunidades acotadas de planificación entre pasos — y reordena la cola pendiente con una puntuación ponderada de 4 factores:

| Factor | Significado | Dirección del peso |
|---|---|---|
| **Unblocks** | Cuántos pasos pendientes libera este (fan-out de dependencias). | Más desbloqueados → mayor prioridad. |
| **Retry** | Contador de fallos consecutivos para el mismo `stepId+diffSignature`. | Se permite un reintento; un segundo fallo activa la Escalada de 2 turnos (`ESCALATION_REQUIRED`) y el paso sale de la cola. |
| **HardwareFit** | Tokens estimados vs. el presupuesto del nodo (RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom). | Los pasos que caben enteros ganan a los que requieren troceado. |
| **Aging** | Tiempo desde el último despacho. | Evita el hambre de los pasos con puntuación baja. |

Semántica del tick: en cada tick el Dispatcher (a) drena los resultados de pasos terminados, (b) recalcula puntuaciones, (c) admite a lo sumo un paso nuevo por nodo y (d) honra los kill switches de inmediato — `TRUNCADOR_KILL` lanza SIGKILL a los grupos de procesos rastreados sin importar la fase del tick. La no-preempción es deliberada: la preempción a mitad de paso es la que produce diffs aplicados a medias, que el Sentinel tendría que arbitrar de todos modos.

## 4. Protocolo de cableado (`extension/protocol.js`)

- Prefijo de comandos configurable — `[!` canónico; `::` y `@trunc:` aceptados.
- Etiquetas canónicas: interruptores desnudos (`[!ROADMAP]`) y formas con dos puntos (`[!CADENCE:]`).
- `[!STEP_CONFIG]` parsea 3 ejes (profundidad de contexto, presupuesto de salida, acceso a herramientas) con **bloqueos de eje independientes** — un eje bloqueado sobrevive intacto a cualquier traspaso posterior — y validación de valores con enumeraciones cerradas.
- Las etiquetas de cableado son SIEMPRE inglés sin importar el idioma de la UI; i18n solo toca las etiquetas visibles para humanos (`data-i18n` + bundles de locale).
- Un sanitizador dinámico de cercas de backtick normaliza la salida del modelo antes de almacenarla o reenviarla, para que las cercas de código anidadas no puedan corromper el esquema de checkpoints.
- `[!THINKING: off|low|med|high|auto]` — perilla de esfuerzo de razonamiento con validación de enumeración cerrada (`formatThinking` / `parseThinkingLevel`); los niveles desconocidos lanzan error.
- Toda carga `[!CONSTRAINTS]` termina con `style=extract_not_golf`: la contrapartida de cableado de la regla anti-golf del audit — ninguna línea puede empaquetar 3+ sentencias de nivel superior fuera de cabeceras `for (`.

## 5. Niveles de redacción (`extension/redactor.js`)

| Nivel | Reglas | Se aplica cuando |
|---|---|---|
| **local** (predeterminado) | Claves de API (`sk-`, `ghp_`, `AIza…`), tokens `Bearer`, bloques PEM/OpenSSH/PGP, asignaciones `api_key=`, rutas del home. | Cada guardado y cada exportación — nada sin redactar toca nunca el almacenamiento. |
| **cloud** | Añade PII + identificadores de red: correos, hosts `.internal` / `.local` / `.lan` / `.corp` / `home.arpa`. | Todo lo que sale de la máquina (copia de traspaso, despacho del runner). |

La compuerta Sentinel reutiliza el mismo redactor en los recibos FAIL (`redactString`), con un segundo tope duro tras la redacción porque los marcadores `[REDACTED]` alargan el texto. Las estimaciones de tokens son deliberadamente baratas y consistentes: `ceil(chars/4)` en el runner, `ceil(chars/3.6)` en la ruta de presupuesto del troceador/popup.

## 6. Daemon de orquestación local (`runner/truncador-runner.mjs`)

- Servidor HTTP + SSE enlazado **solo a 127.0.0.1**, puerto predeterminado **4815** (`TRUNCADOR_PORT` lo sobrescribe; los tests usan el puerto efímero 0).
- Auth: HMAC-SHA256 `X-Truncador-Sig` sobre `${ts}.${method}.${path}.${body}` con `X-Truncador-Timestamp`, ventana de replay ≤60 s, `timingSafeEqual`.
- Audit: `audit.jsonl` append-only, rota a los 5 MB → `audit.1.jsonl`; los últimos 50 eventos se mantienen en RAM para el HUD.
- Concurrencia: mutex FIFO serializado alrededor de las ejecuciones de la compuerta Sentinel; despacho idempotente vía `idempotencyKey`; watchdog de tokens estancados de 20 s (AbortController); spawn desasociado + limpieza del grupo de procesos con `process.kill(-pid)` en `TRUNCADOR_KILL` / apagado.
- **Pipeline de la compuerta Sentinel** (`sentinel-gate.mjs`): el Verifier ejecuta el paso → el Sentinel emite `[PASS]` o un recibo FAIL quirúrgico (solo las líneas que fallan, ≤12 líneas, ≤180 tokens, redactado) → el Architect decide `CONTINUE`, `RETRY_ALLOWED` o `ESCALATION_REQUIRED`. La clave del breaker es `${stepId}|${diffSignature}`: un diff inalterado que falla dos veces detiene la ejecución.

## 7. Sentinel: el núcleo determinista

El Sentinel es código puro de Node.js/extensión — `0` VRAM, `0` tokens de LLM. Cuatro garantías posee de forma absoluta:

- **Reloj autoritativo `ISO-8601`.** Cada recibo, evento de audit y sello de checkpoint usa el reloj del Sentinel; los modelos nunca se fechan a sí mismos. El orden de timestamps en `audit.jsonl` es por tanto confiable incluso cuando un modelo alucina uno.
- **Barrera X/X DAG.** Los pasos viven en un DAG de dependencias; los pasos aguas abajo se desbloquean solo cuando reportan todas las X de X prerrequisitos. Sin desbloqueos parciales, sin dependientes en carrera — la barrera se revisa en cada tick.
- **Debate de cuarentena de dos ejes.** Cuando el Verifier o el Meta-Observer marcan un diff/salida sospechoso, el Sentinel convoca un debate sobre dos ejes independientes — **Severity** (radio de explosión si es real) × **Malicious Intent** (inyección adversarial vs. error honesto) — mientras el artefacto sospechoso queda en cuarentena en una sandbox `--network=none --read-only --cap-drop=ALL`. Ambos ejes deben despejarse para reencolar; cualquiera que se caliente activa la Escalada de 2 turnos.
- **Diferimiento UI QA con Soft-Skip.** Los pasos de UI cuyos errores del arnés son *imprevistos* (deriva de selectores, modal inesperado, re-render a mitad de aserción) se difieren mediante la compuerta Soft-Skip: marcados SKIPPED — sin turno quemado, sin escalada — y añadidos a una checklist final `[!TEST_WALKTHROUGH]` para ojos humanos. Los fallos deterministas (códigos de salida de test, consola en rojo) nunca hacen soft-skip.

El bucle **manos + ojos** se apoya en estas garantías: el Observer (`content.js` mapa del DOM + `📸 Snap Tab`) aporta los ojos; `truncador-runner` aporta las manos enchufables de reload/click/type; el Sentinel arbitra las capturas a través de la compuerta anterior.

## 8. HUD de AI Override (`extension/popup-override-hud.js`)

Un **banner persistente anclado arriba — nunca un modal** — que se muestra cuando un traspaso de AI sobrescribe los valores predeterminados guardados (`[!STATELESS]`, `[!CONSTRAINTS]`, `[!AUTO_DECIDE]`, `[!STEP_CONFIG]`, `[!NEXT_TURN_CONFIG]`).

- **Snapshot de línea base**: capturado de la configuración antes de que se aplique ningún override.
- **Protección de ejes bloqueados**: los ejes bloqueados en la línea base nunca son sobrescritos por un traspaso entrante.
- **Auto-revert**: al completar la tarea o reabrir tras un crash, vuelven los valores guardados.
- **Recuperación de huérfanos**: el estado persistido bajo `truncador_ai_override_state` se reconcilia en la init del popup, así una sesión que crasheó no puede dejar el HUD varado.

## 9. Puente Auto-AI Orchestrator y mazo de sesiones (v0.2.3-dev)

La tarjeta 🤖 **Auto-AI Orchestrator** del popup (`extension/popup-bridge.js`) convierte la extensión en una consola de despacho acotada. Poner el interruptor en ON captura tu último Deep Save como `preAutoDeepSnapshot`, arma el Override HUD (§8) con `{ autoDecide: true }` y muestra una píldora de estado del puente en vivo. Ponerlo en OFF — o pulsar **Revert & Stop Now** — llama a `reconcileAutoRunCheckpoint()` (`extension/popup-deepsave.js`), que fusiona el objetivo fijado pre-ejecución con el estado verificado post-ejecución en un nuevo checkpoint `ds-*-merge`; si la snapshot desapareció, hace rollback limpiamente en vez de escribir nada.

En el lado del runner, `runner/session-deck.mjs` posee las sesiones:

- **`POST /session/launch`** lanza `opencode` con `{ cwd }` fijado (validado que exista y sea un directorio), un id determinista `sess-NNN` + PID, grupo de procesos desasociado y una advertencia ante colisión de cwd compartido.
- **`POST /session/cmd`** escribe `/new`, `/compact`, `/undo` o `/status` — estrictamente al stdin de la sesión destino, nada más. Las sesiones desconocidas, los ids duplicados y los comandos no soportados se rechazan con un 400.
- El popup firma cada llamada (incluido `GET /health`) con el mismo esquema HMAC-SHA256 de §6 vía `extension/runner-client.js` (Web Crypto en el navegador).

La barra de slash-commands queda ligada al `sessionId` activo; la salud del puente se sondea cada 5 s. Tests: `tests/bridge-session.test.js`.

## 10. Clúster de nodos y enrutado de roles (v0.3.0-dev)

Núcleo vivo en `runner/node-registry.mjs`: un rig se convierte en una vista de flota sin pretender ser una sola GPU grande.

- **Descubrimiento de pares**: env `TRUNCADOR_NODES` (array JSON o URLs separadas por comas) fusionado con `~/.config/truncador/nodes.json`; `probeNode()` toca el `GET /health` de cada par más el `/props` de llama-server → estado (`online`/`offline`), modelo de GPU, VRAM en MiB, `slotsTotal`/`slotsIdle`.
- **Endpoints**: `GET /nodes` y `POST /nodes` (registro · heartbeat · baja) en el runner — mismo esquema HMAC que §6; cada mutación se difunde por SSE (`event: nodes`).
- **Router de roles determinista** `selectNodeForRole(role)`: nodos online que ofrecen el rol con slots libres; los especialistas con `roleMode: "locked"` ganan a los fallback `"dynamic"`, los empates se rompen por más `slotsIdle` y luego por id — la misma flota enruta siempre igual. `{ acquire: true }` reserva un slot (`max_subagents = total_slots`, consciente de llama-server de un solo slot).
- **Control en el popup**: `extension/popup-nodes.js` (Pro → Bridge) renderiza badges de salud en vivo, badges de tier 👑/🛰️ y una píldora térmica, y alterna un nodo entre 🔒 Locked y 🔄 Dynamic con un clic — construido estrictamente con `createElement` + `textContent`.
- **Tiers host/sidecar y failover térmico (Pass 4)**: los nodos llevan `tier: "host"|"sidecar"` (el registro propio del runner es el host; el tier explícito gana, un tier inválido lanza error) y `gpuTempC` sondeado del `/health` de cada par (la máquina local vía un lector nvidia-smi cacheado y no bloqueante). `selectNodeForRole()` prefiere nodos frescos; si todos los candidatos superan los 82 °C igualmente devuelve el mejor nodo caliente etiquetado con `fallbackReason: "thermal_throttle"` — disponibilidad primero, nunca hambre silenciosa. El registro de pares está protegido por un handshake ZK Ed25519 (`runner/zk-peer-auth.mjs`, node:crypto nativo): `POST /nodes/zk-challenge` → el cliente firma el mensaje del challenge con su clave privada → `POST /nodes/zk-verify` verifica la firma y emite un token de 5 min; los nonces son de un solo uso (guardia anti-replay), los challenges expiran a los 60 s.

### Sandbox Saboteur y sonda Observer

- **`runner/sandbox-runner.mjs`**: lotes de test acotados corren en un contenedor Podman rootless desechable (fallback Docker) — mount del repo en solo lectura, scratch tmpfs, `--network=none --memory=512m --cpus=1`, tope de wall ≤30 s. Sin runtime presente → `sandbox_unavailable`; nunca hay fallback a host sin sandbox.
- **`runner/observer-probe.mjs`**: una captura (≤4 MB) se convierte en un veredicto `{pass, summary, issues[]}` de ≤180 tokens, enrutado al nodo que anuncie el rol `observer` vía `selectNodeForRole()`.
- **Tooling**: `scripts/doctor.mjs` imprime una checklist del stack ✅/⚠️/❌ (runner, holgura de slots de llama-server, GPU, disponibilidad de la sandbox) en ~1,5 s; `scripts/bump-version.mjs` mueve los cinco archivos versionados a la par y el audit revierte ese lockstep en cada corrida.

## 11. Escalado de hardware (v0.3.0) — rigs multi-GPU desparejados

El objetivo de diseño: GPUs heterogéneas (p. ej., RTX 4070 Ti + RTX 3060 + GTX 1080 8GB en lanes x1/x4 de risers mineros) se unen a un Squad **sin** pretender ser una sola GPU grande.

- **Fijación de puerto/rol vía `CUDA_VISIBLE_DEVICES`**: cada rol queda fijado a un índice de dispositivo físico; el Workhorse nunca migra a mitad de paso.
- **Diffs JSON <10 KB** son la única carga entre nodos. Sin partición de tensores por PCIe — cero paralelismo de pipeline a través de lanes de riser, porque un diff de checkpoint de 4.096 tokens es más barato de enviar que un shard de KV-cache.
- Los presupuestos siguen siendo por rol: cada nodo conserva su propio tope de tokens `[!CONSTRAINTS]` y su comportamiento de chunker; el factor HardwareFit del Dispatcher enruta los pasos a los nodos donde caben enteros.

## 12. Squads y federación (v0.4.0)

- **Squads jerárquicos de 4–6 nodos**: un Architect por Squad, roles Workhorse/Distiller replicados, Sentinel compartido. Promoción de rol ante fallos y reequilibrio cuando los nodos entran o salen.
- **`[!RACE: n=2]` condicional**: para pasos ambiguos, despacha el mismo paso a dos nodos; el Sentinel arbitra y solo el diff ganador entra en la cola — la carrera es condicional, no predeterminada, así el costo se mantiene acotado.
- **`DRAINING_NODE` ⏳ Finish & Leave**: un nodo al que se le pide salir completa su paso en vuelo y luego publica un ETA de cuenta regresiva en vivo mientras el Dispatcher re-puntúa la cola a su alrededor. Sin preempción, sin pasos huérfanos.

## 13. Shadow Architect (v0.4.0–v0.5.0) — failover ante crash

Un nodo en standby puede hacerse cargo de una sesión de Architect sin perder contexto: un token de invitación `#shadow=` firmado (sin token, sin shadow); un lease de heartbeat de 30 s (re-firma o el estado se recupera); sync incremental de deltas cifrado (solo diffs JSON <10 KB, end-to-end — el shadow nunca ve secretos en crudo); auto-reanudación **STANDBY_ARMED** cuando el primario se queda callado más allá de su lease; y devolución prioritaria **PRIMARY_ONLINE_RECLAIM** cuando vuelve el Architect original (el shadow se drena como cualquier `DRAINING_NODE`).

## 14. Señalización y recibos (v0.5.0)

- **Señalización de $0**: P2P primero, Tailscale de fallback, Cloudflare Worker como último recurso — la coordinación nunca requiere infraestructura paga.
- **Recibos ZK 2-de-2**: tanto el nodo emisor como el receptor producen recibos verificables por cada paso despachado; un Squad puede probar que un paso corrió sin tener que confiar en la palabra de ningún nodo individual.

## 15. Seguridad, moderación y la PWA unificada (`/deck` + `/arena`)

Una PWA, dos superficies: **/deck** (Fleet Command Deck — opera tus Squads) y **/arena** (leaderboards por rol y vista de partidos).

### Manifiesto de política de sala

Cada sala declara sus reglas de antemano: `minContextTokens` (quienes entran por debajo del listón se degradan automáticamente a espectadores), `localOnly` (sin egreso de tier cloud desde esa sala) y comportamiento de auto-degradación cuando el presupuesto de un nodo cae a mitad de sesión.

### Escalera de moderación

- **Rookie Probation**: los miembros nuevos corren en un período de solo lectura / despacho limitado.
- **Freeze Dispatch**: un admin puede congelar la cola de una sala al instante (respuesta a incidentes sin echar a nadie).
- Modo **Spectator**, **Manual Kick** y **Auto-Kick** por umbral (p. ej., banderas THRASHING repetidas del Meta-Observer).
- **Baneos Ed25519 + fingerprint**: ligados a fingerprints de dispositivo, no solo a cuentas — una cuenta nueva en el mismo hardware no lava el baneo.

### Control remoto INPUT_LEASE opt-in

Un host de sala puede otorgar control temporal de una superficie de entrada:

- **PID focus lock** — el lease se liga a un process ID; perder el foco lo termina.
- **Ghost cursor** — la entrada remota se renderiza como un cursor distintivo, nunca suplantando al usuario local.
- **HUMAN_PRIORITY_PAUSE** — cualquier tecla/movimiento local pausa al instante el lease remoto; prompts `[!REQUEST_ACCESS]` en lote + un **Grants Manager** con TTLs de 7 días significan que no hay acceso remoto permanente, nunca.

### Leaderboards de /arena

Leaderboards por rol (Architect / Scout / Workhorse / Verifier / Observer) con **topes de badge Apex en 250 / 500 / 2.500** victorias por rol, más un **ticker de MVP & Clutch Save**. Los Sentinel quedan excluidos del scoring de MVP por diseño: el árbitro no compite.

## 16. Núcleo v0.4.5 → v0.6.0 — director, ledger, leases, cockpit, quórum, cartridges, memoria contrastiva

Los módulos abajo están implementados y probados (`tests/v045-*`, `tests/v050-*`, `tests/v060-*`):

- **Voice Co-Director** (`extension/voice-director.js`) — parsea `[!SAY:]` / `[!ASK_VOICE:]` de las respuestas de AI; redacta cada enunciado antes de hablarlo; el runner expone costuras firmadas `/audio/speak` + `/voice/note`.
- **Grand Ledger** (`extension/grand-ledger.js`) — fusiona checkpoints compartidos en un árbol proyecto → pinned-first con roll-ups por proyecto desduplicados.
- **Antibody Store** (`extension/antibody-store.js`) — las firmas de fallo del Sentinel sobreviven reinicios; ≥2 fallos sugieren una cura, ≥4 ponen el paso en cuarentena.
- **Bandit Router** (`extension/bandit-router.js`) — selección de modelo UCB1 sobre un log de telemetría acotado.
- **Lease Manager** (`runner/lease-manager.mjs`) — leases multiplayer con alcance de archivo; los conflictos responden `409 LEASE_CONFLICT`; TTL predeterminado 15 m.
- **Time-Lapse Ledger** (`extension/timelapse-ledger.js`) — replay visual acotado de los veredictos PASS del Sentinel.
- **Novedad v0.5.0 Pass 1**: pins TOFU persistentes (`tofu-pins.mjs` → `known-peers.json`, 0600, solo CLI `--unpin`), auto-ducking de Discord (`audio-bridge.mjs`) y PWA cockpit web de solo lectura gateada por loopback (`/deck`).
- **Novedad v0.5.0 Pass 2**: compuerta de quórum (`quorum-gate.mjs`, rutas destructivas nunca auto-aprobadas), modo de cambio de marchas adaptativo (`shift-scheduler.mjs`, `[!SHIFT_ROLE]`, ledger 0600 + breaker), Skill Cartridge firmado (`cartridge-loader.mjs` + `fence.js`), directorio, `v050-routes.mjs`, `npm run setup`.
- **Novedad v0.6.0** (`tests/v060-*`, todo en verde): Monotonic Capability Envelopes; `[!STAGE_HANDOFF]` fence-free + Raw Handoff Vault en `/deck`; guards de salida Smart-Quote y Completeness; guarda de contrato `[!API_LOCK]`; archivo del Architect ilimitado (`architect-memory.mjs`) con destilación contrastiva top-2 `{antiPattern, fixPattern}` y export de cartridge firmado Ed25519 (`POST /architect/cartridge/export`); step journal crash-resume (`step-journal.mjs`); enrutado cloud multi-pestaña + rollover de DOM (`tab-orchestrator.js`, `v060-routes.mjs`, `v060-pass2-routes.mjs`); Selector Doctor; benchmarker `/arena`; `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`.

## 17. Mapa de archivos (v0.6.0)
```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director,
                      grand-ledger, antibody-store, bandit-router, timelapse-ledger,
                      popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg,
                      logo-t.svg (banner del README)
runner/               truncador-runner.mjs + sentinel-gate.mjs + session-deck.mjs
                      + node-registry.mjs + tofu-pins.mjs + zk-peer-auth.mjs
                      + sandbox-runner.mjs + lease-manager.mjs + deck-routes.mjs
                      + observer-probe.mjs + quorum-gate.mjs + shift-scheduler.mjs
                      + cartridge-loader.mjs + directory-client.mjs + v050-routes.mjs
                      + architect-memory.mjs + step-journal.mjs + v060-routes.mjs
                      + v060-pass2-routes.mjs (127.0.0.1:4815)
scripts/              audit.mjs, doctor.mjs, setup.mjs, tune.mjs, invite.mjs,
                      bump-version.mjs, build-chromium/firefox.mjs
tests/                31 test files — node --test tests/
README.md             user guide + cheat-sheet (this doc set)
ARCHITECTURE.md       this file
RECIPES.md            hands-on rig recipes
```
