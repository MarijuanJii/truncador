> 🌐 [English](../RECIPES.md) · [README](README.es.md)

# Truncador — Recetas

Configuraciones prácticas desde un escritorio individual hasta un squad de cómputo de grupo de amigos — piezas vivas marcadas como tales, colas de roadmap apuntando a [ARCHITECTURE.md](ARCHITECTURE.es.md).

---

## Hardware → emparejamientos de modelo (copy-paste)

Tres clases probadas de VRAM mapeadas a roles del stack. Cada servidor se enlaza a `127.0.0.1`; la compuerta Sentinel limita los prompts al presupuesto preset de cada rol.

| VRAM | Rig | Rol(es) del stack | Modelo | Presupuesto |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` o `Qwen3-4B` (Q4) | preset ≤1,800 tok |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; rec `Qwen4-35B-A3B` `UD-Q4_K_XL` | preset ≤4,096 tok |
| 24 GB | 2× RTX 3060 | Local Architect + Workhorses paralelos | `Qwen4-35B-A3B` `UD-Q4_K_XL` dividido entre ambas tarjetas; Workhorses `Qwen2.5-Coder-14B` ×2 | ctx 8,192 / ≤4,096 tok |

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

### Tiers Host / Sidecar y failover térmico (v0.3.0 Pass 4)

Tres tiers de escalado, una vista de flota — 👑 **Host** es la máquina que corre el runner (127.0.0.1:4815); 🛰️ **Sidecars** son cajas pares en tu malla LAN/Tailscale que se registran vía un handshake ZK Ed25519 (node:crypto nativo; `POST /nodes/zk-challenge` → sign → `POST /nodes/zk-verify` → token de 5 min).

| Tier | Rig | Qué corre ahí |
|---|---|---|
| 👑 Host | Escritorio Ryzen 7 5800X3D + RTX 4070 Ti 12GB | Daemon runner + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | Caja GTX 1080 8GB en LAN/Tailscale | Par `TRUNCADOR_NODES`; roles Verifier / Scout |
| 🛰️ Fleet | 2+ sidecars | `selectNodeForRole()` hace fan-out; las cajas de un solo slot siguen secuenciales |

- **Thermal watchdog**: cualquier nodo que reporte `gpuTempC` por encima de 82 °C se enratea automáticamente (`fallbackReason: "thermal_throttle"`); doctor/popup marcan los nodos calientes ⚠️.

---

### v0.5.0 → v0.6.0 — del comando al stack listo

`npm run setup` ejecuta el afinador de hardware y el chequeo del stack de una vez (tier GPU, plan de llama-server, URL de `/deck`); luego abre `http://127.0.0.1:4815/deck` para el cockpit web — streams SSE Sentinel/Antibody en vivo, tablero de leases, barra de arrastre Time-Lapse, vistas Topology/Briefing.

- **Cambio de marchas adaptativo** (`[!SHIFT_ROLE]`) hot-swap Workhorse ↔ Architect bajo presión de VRAM — ledger de sesión 0600, tope de 2,400 tokens, breaker.
- **Quórum y rescate cloud progresivo**: los pasos destructivos requieren quórum 2-of-2; los fallos escalan local → cloud (redactado) → humano, sin reintentos silenciosos.
- **v0.6.0**: step journal crash-resume, benchmarker `/arena`, destilación contrastiva de lecciones Top-2 + export de cartridge firmado (`POST /architect/cartridge/export`).

---

## Receta 1 — Solo: RTX 4070 Ti 12GB + Frontier Cloud Architect

**Vivo hoy.** La configuración de referencia: un Workhorse local en una RTX 4070 Ti, un modelo frontier cloud como Architect, Truncador pegándolos.

### Hardware y roles

| Rol | Modelo | Dónde | Presupuesto |
|---|---|---|---|
| Architect | Frontier cloud (planificación) | Cloud | n/a — solo planea |
| Workhorse | Modelo local 12GB | RTX 4070 Ti | preset de 4,096 tokens |

### Flujo exacto de test y build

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
### Bucle de sesión

1. Abre el popup (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`. Esto escribe `[!CONSTRAINTS]` y arma el presupuesto del chunker.
2. Pega el plan del Architect cloud en la pestaña del Workhorse. Si excede 4,096 tokens, **Chunk & Send** lo parte en `[CHUNK i/N]` (modo automático con retardo de 1,5 s; 🛑 o `Alt+Shift+K` cancela a mitad del stream).
3. Cada paso QA pasa por la compuerta Sentinel en el runner: PASS es silencioso, FAIL produce un recibo redactado ≤180 tokens. Dos fallos consecutivos sobre el mismo `stepId+diffSignature` → `ESCALATION_REQUIRED` (la regla de 3 strikes).
4. Antes de cerrar la sesión: **Deep Save** (esquema estructurado ≤1,200 tokens) o **Compact Send** (≤180 tokens). Al día siguiente, pega el handoff en un contexto nuevo — `[!STATELESS]` hace que el modelo relea en vez de confiar en la memoria.
5. Si un handoff de AI sobrescribe tus valores guardados, aparece el **AI Override HUD** anclado arriba; los ejes bloqueados están protegidos y todo se revierte automáticamente.

---

## Receta 2 — Rig multi-GPU desparejado (amigable con risers mineros)

**Núcleo vivo + cola de blueprint.** El registro de nodos, el enrutado de roles 🔒 Locked / 🔄 Dynamic y la sandbox Saboteur `--network=none` están vivos (ARCHITECTURE.md §10); la fijación puerto/rol vía `CUDA_VISIBLE_DEVICES` (§11) es el blueprint restante — el pegamento de federación aún no está entregado.

**Rig:** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (riser x4) + GTX 1080 8GB (riser x1). Tres clases distintas de VRAM, tres anchos de lane PCIe — la idea es que Truncador los trata como *tres nodos*, no como una GPU.

### Clúster de nodos vivo

Los pares vienen de `TRUNCADOR_NODES` (array JSON o URLs separadas por comas) o de `~/.config/truncador/nodes.json`, se sondean por la red (`GET /health` + `/props` de llama-server) y los sirve el runner en `GET /nodes`:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` enruta entonces de forma determinista: nodos online que ofrezcan el rol con slots libres, especialistas locked antes que fallbacks dynamic, empates rotos por más slots idle y luego por id. Alterna cualquier nodo entre 🔒 Locked y 🔄 Dynamic en el panel **Node Cluster** del popup (Pro → Bridge), registra/elimina pares vía `POST /nodes` firmado con HMAC y revisa la salud del stack con `node scripts/doctor.mjs`.

### Fijación de roles vía `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Reglas que hacen funcionar el hardware desparejado:

- **Sin partición de tensores por PCIe.** La única carga entre nodos son diffs JSON <10 KB (checkpoints, recibos, resultados de pasos). La latencia de un lane de riser nunca toca los pesos del modelo.
- **Los presupuestos siguen siendo por rol.** El nodo Turing conserva el preset de 1,800 tokens y trocea agresivamente; el factor HardwareFit del Dispatcher simplemente enruta los pasos grandes a la 4070 Ti.
- **El Verifier en la tarjeta más débil está bien** — los pasos QA son ejecuciones de comandos, no generación. Mantén al Saboteur (replays de caos `--network=none`) en la 1080: solo necesita probar la degradación offline, nada más.
- **Sin paralelismo de pipeline.** Un diff de checkpoint de 4,096 tokens cuesta kilobytes; un shard de KV-cache a través de lanes x1 cuesta milisegundos por token, para siempre.

---

## Receta 3 — Away Mode nocturno y Saboteur → Audit → Modularize

**Vivo (v0.2.3+).** Tú te vas; el Squad sigue trabajando dentro de los límites y te llama solo cuando necesita una decisión.

### Mecánica del Away Mode

- **Adaptadores stdin con cwd fijado**: cada sesión lanzada queda fijada a su directorio de trabajo (`POST /session/launch`) y se alimenta vía slash commands por stdin — ningún paso puede vagar al árbol de otro proyecto.
- **Auto-KV Reset**: cuando el contexto de un nodo cruza su presupuesto, se resetea en duro desde el último Deep Save en vez de degradarse silenciosamente.
- **Diff-Hash Loop Breaker**: hashea cada diff propuesto; un hash repetido dentro de un paso es un fallo automático (esta es la mitad `diffSignature` del breaker vivo de Escalada de 2 turnos — el Away Mode simplemente lo vuelve no atendido).
- **Atomic WIP Commits**: cada paso aceptado aterriza como su propio commit, así que un crash nocturno cuesta a lo sumo un paso.
- **⏸ Pause & Shelve → ▶ Resume**: guarda la cola entera en disco; reanuda desde el último checkpoint por la mañana.
- **VRAM Yield + Anti-Cheat Safe-Mode**: antes de ceder VRAM el nodo hace checkpoint y verifica el hash de su propio estado; `yieldOnApps` (launchers de juegos, jobs de render) suspende automáticamente la entrada sintética + captura — el anti-cheat ve un navegador inactivo.

### Flujo de aprobación mientras estás fuera

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Nada se ejecuta hasta que se apruebe; la cola se congela (Freeze Dispatch) en vez de adivinar.

### El bucle Saboteur → Audit → Modularize

1. **Saboteur** repite los checkpoints de anoche en una sandbox `--network=none` y registra cada crash, cuelgue y degradación silenciosa.
2. **Audit**: triajea los recibos — cada uno ya es ≤180 tokens y está redactado, así que el audit es un ejercicio de lectura, no una excavación arqueológica.
3. **Modularize**: cualquier módulo que falló dos veces bajo sabotaje se parte hasta que cada pieza quepa en el tope de ≤350 LOC *y* sobreviva limpia un replay de sabotaje. Los archivos pequeños son la solución; el tope la exige.

### Sandboxes desechables para experimentos hostiles

- **Los replays del Saboteur** corren en un contenedor `--network=none` *y* un `git worktree` desechable (`git worktree add --detach /tmp/sab-replay HEAD`): el replay obtiene su propio checkout, y `git worktree remove --force` lo destruye — un árbol sabotizado nunca toca tu copia de trabajo.
- **Benchmarks PoC de `[!LANG_ADVISOR]`**: las decisiones de lenguaje/biblioteca se zanján con pruebas de concepto desechables en un directorio aislado `/tmp/truncador-poc-*`; solo los números regresan a la cola, y al repo nunca se le escribe.

---

## Receta 4 — Squad de cómputo de grupo de amigos y pooling de spot-rental

**Flujo de invitación vivo + compuerta v0.6.0.** Cuatro amigos, cuatro rigs (más GPUs spot rentadas ocasionalmente), un Squad con contabilidad justa.

### Vivo hoy: acuña una invitación, tu amigo entra con un comando

```sh
# Host: mints a base64url token (host URL, node id, fresh ZK keypair, runner secret,
# expiry) and prints the exact join line to send your friend; --stream=<room>
# adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Formación del Squad

- Squad jerárquico de 4–6 nodos (ARCHITECTURE.md §12): un Architect (quien tenga la suscripción frontier), Workhorse/Distiller replicados entre rigs, un Sentinel compartido. Promoción de rol cuando un nodo falla: un Distiller limpio se promueve a Workhorse por la sesión.
- La señalización es $0: P2P primero, Tailscale de fallback, Worker último recurso.

### Pooling de GPUs spot-rental — haciendo seguro el hardware prestado

Las GPUs spot rentadas son no confiables por defecto. Dos mecanismos las contienen:

- **Blind Receipt**: el nodo rentador ejecuta un paso y devuelve solo un recibo redactado (≤180 tokens, tier cloud) más un hash del diff — la redacción elimina claves, PII e identificadores de red antes de que nada cruce el cable.
- **`idleShutdownMinutes`**: cada nodo poolado se libera automáticamente tras N minutos de silencio de cola, así una instancia spot olvidada factura minutos, no noches. La liberación es un `DRAINING_NODE` ⏳ Finish & Leave: el paso en vuelo se completa, se publica el ETA de cuenta regresiva, la cola se re-puntúa a su alrededor.

### Failover ante crash del Shadow Architect (v0.5.0)

A mitad de sesión, la máquina del Architect muere. El standby toma el control sin que nadie vuelva a teclear (ARCHITECTURE.md §13):

1. El standby sostiene una invitación `#shadow=` firmada, sincronizando deltas JSON cifrados <10 KB en un lease de heartbeat de 30 s.
2. El primario se queda callado más allá de su lease → el standby se autopromueve (**STANDBY_ARMED** auto-resume) desde el último checkpoint sincronizado.
3. Cuando el primario regresa, **PRIMARY_ONLINE_RECLAIM** devuelve el control con prioridad; el ex-primario se drena como cualquier nodo que sale.
4. A v0.5.0 ambos lados producen **recibos ZK 2-de-2** por cada paso despachado, así el Squad puede probar qué corrió — y en qué hardware — sin confiar en la palabra de ningún miembro individual.

### Hot-Swap Cluster Playbook (v0.4.0 Pass 2C)

Intercambia un rig par a mitad de sesión — fallo de hardware, reclaim spot, upgrade — sin perder cobertura de rol:

1. **Drena al que sale.** `POST /nodes` firmado con HMAC con `{"action":"remove","id":"rig-3060"}` (helper de firma: `scripts/invite.mjs`). `selectNodeForRole()` re-puntúa al instante — los fallbacks dynamic cubren el rol; los pasos en vuelo se completan o rerutean.
2. **Levanta al reemplazo.** Arranca su runner, luego únete con una invitación acuñada: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815` (handshake zk → register). El SSE `event: nodes` lo confirma en cada observer.
3. **Cambio de identidad = rechazo TOFU.** Reusar un id conocido con una clave Ed25519 distinta falla `POST /nodes` → `400 … Ed25519 key mismatch (TOFU pin)`. Verifica el nuevo fingerprint fuera de banda, luego `unpin(id)` vía la API del registro o reinicia el runner para pins frescos — no existe ruta HTTP de unpin por diseño.
4. **Verifica y prueba.** `node scripts/doctor.mjs` + `GET /nodes?probe=0` firmado (roles/slots, sin re-sondeo); `npm run audit:logs` verifica la trail encadenada de cada register/remove/reject — registra el mac del head fuera de la máquina (SECURITY.md).

---

## Receta 5 — AI Game Dev + Worker de Audio/SFX local y servidor co-op `$5`

**Tooling vivo (v0.4.0) + blueprint v0.3.0.** Lanza un juego co-op pequeño con el Squad: el código se mantiene modular, cada asset pasa una compuerta determinista, y el único hardware rentado es un VPS de $5/mes que aloja los partidos autoritativos.

### Vivo hoy: tune, bootstrap y la compuerta de lint Game Dev

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

El preset 🎮 **Game Dev** del popup (Pro → Hardware Auto-Configure) inyecta las mismas reglas en `[!CONSTRAINTS]`: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Scripts de entidad modulares (≤350 LOC cada uno)

La lógica de juego vive en un archivo por entidad/sistema — `player.gd`, `enemy_spawner.gd`, `net_sync.gd` — cada uno bajo el tope de 350 LOC del repo entero, así el Cartographer nunca marca un monolito y cada replay del Saboteur sigue siendo barato. Los archivos `.gd` de Godot se escanean como todo lo demás.

### QA de frames con Observer + fuzzing con Saboteur

- **Observer** (`[!VISUAL_ASSERT]`): tras cada paso aceptado captura frames y afirma invariantes — jugador en el suelo, sin clipping en paredes, HUD dibujado, sin frames negros. Una aserción fallida es un recibo redactado ≤180 tokens, igual que cualquier otro paso QA.
- **Saboteur** repite caos de input/física en una sandbox `--network=none`: spam de teclas durante la carga, picos de dt ×10, inyección de pérdida de paquetes en la sim del netcode. La degradación offline debe estar *probada*, no asumida (el bucle de la Receta 3).

### Worker de Audio/Assets + compuerta Sentinel determinista

Un nodo dedicado de Audio/Assets renderiza SFX y hornea assets; la compuerta Sentinel rechaza la salida no determinista antes de que entre al repo. Las verificaciones son matemática pura — sin llamadas a modelos, entradas byte-estables:

- RMS dentro de −24…−6 dBFS por clase de clip (SFX más fuerte que la ambiencia).
- LUFS-I dentro de ±1 LU del objetivo del género; true-peak ≤ −1 dBTP.
- Duración dentro de spec ±5%; contenedor + codec `.wav`/`.ogg` verificado.

Un re-render que mueva el RMS 0,1 dB falla la compuerta — lo que significa que el *generador* es no determinista. Arregla la semilla, no el asset.

### Servidor co-op: VPS de $5/mes o efímero por partido

La única pieza rentada es un servidor autoritativo **determinista** ligero (estado con tick fijado y semilla verificada) en un VPS clase droplet de $5/mes. Los amigos entran por Tailscale o un puerto directo; el servidor nunca guarda secretos — la semántica de Blind Receipt aplica a todo nodo poolado. Para juego basado en partidos, lánzalo de forma efímera y desmóntalo cuando salga el último jugador (estilo `idleShutdownMinutes`): factura por hora, no por mes.
