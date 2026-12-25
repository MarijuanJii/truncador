> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — Orquestador de flujos de trabajo AI autónomo y compresor de contexto

**v0.2.3-dev** — compresión de contexto local-first, redacción de secretos y control QA para sesiones largas de programación con AI. Cero dependencias npm en tiempo de ejecución: módulos nativos de Node en el runner, Web APIs del navegador en la extensión, nada más.

Truncador sobrevive a la muerte de las ventanas de contexto. Comprime el estado rodante del proyecto en checkpoints redactados, genera traspasos de un clic entre un **Cloud Architect** (la AI que planifica tu trabajo) y un **Local Workhorse** (el modelo que lo ejecuta), y pasa cada paso QA por un árbitro Sentinel local antes de permitir que cualquier recibo de fallo queme otro turno.

Todo permanece en `chrome.storage.local` y en `127.0.0.1`. Sin servidores, sin telemetría, sin dependencias — ni siquiera al compilar.

## Por qué la mayoría de las herramientas AI fracasan en GPU de consumo de 8GB–16GB

No necesitas una factura de nube ni una tarjeta de 24GB para ejecutar un flujo de trabajo AI serio. Este equipo es una **portátil gamer + una GPU de repuesto polvorienta (una GTX 1060 6GB)** más un **nivel Architect gratuito en la nube** — y Truncador es lo que hace que esa mezcla funcione: el anonimizado estricto mantiene los secretos en casa, los checkpoints redactados mantienen vivas las ventanas de contexto y el árbitro Sentinel local mantiene honestos a los modelos pequeños. La GPU de repuesto ejecuta el Workhorse; el nivel gratuito de la nube ejecuta el Architect; todo lo demás nunca sale de `127.0.0.1`.

## La pila autónoma de 6 roles

Seis contratos de rol forman el núcleo operativo — un *contrato de rol* es un paquete de directivas más una obligación de verificación, no un proceso separado. Un modelo físico puede llevar varios sombreros a lo largo de los turnos; el Sentinel nunca lleva ninguno (es código, no un prompt). Combinaciones de modelos por clase de VRAM: [RECIPES.md](../RECIPES.md).

| # | Rol | Trabajo | Equipo mínimo | Recomendado |
|---|---|---|---|---|
| 1 | **Architect** | Director / Planificador — descompone el trabajo, posee el orden de la cola | Local `12GB` `Qwen4-35B-A3B` + SearXNG o chat gratuito en la nube | Frontera en la nube `Gemini 2.5 Pro` / `Claude` / `GPT-5`, o pesos abiertos `70B–235B+` |
| 2 | **Scout** | Cartógrafo del repo y ojos de AST/logs — mapea el terreno antes de que nadie edite | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` o `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Ejecutor de código — un paso a la vez dentro de su presupuesto | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Crítico de diffs y de seguridad de dos ejes `Severity × Intent` | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, o cuórum 2-of-2 |
| 5 | **Observer** | Barrido del DOM del navegador y ojos visuales de `📸 Snap Tab` | `0` VRAM — medidor heurístico en `content.js` | `content.js` + clasificador local `1.5B–3B` / `Qwen-VL` |
| 6 | **Sentinel** | Compuerta determinista y reloj autoritativo `ISO-8601` | `0` VRAM, `0` tokens de LLM — puro código Node.js/extensión | Igual — el determinismo es la función |

Cada sesión se abre con el **apretón de manos de preparación previa de 3 pasos**: auto-sondeo de proyecto/runtime por Scout → coincidencia de driver autoconfigurada en `truncador.qa.json` (Extension / Web / Desktop / CLI) → tarjeta de consentimiento acotado de un clic con el 🛑 Kill Switch (`Alt+Shift+K`) armado. Especificación completa: [ARCHITECTURE.md](../ARCHITECTURE.md) §2.

### Mapa de interacción de los 6 roles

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

## Chuleta de v0.2.3-dev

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

El prefijo de comandos es configurable: `[!` canónico, `::` y `@trunc:` aceptados.

### Redacción por niveles (`redactor.js`)

- Nivel **local** (predeterminado): claves de OpenAI/GitHub/Google, tokens `Bearer`, bloques PEM, asignaciones `api_key=`, rutas del home — enmascaradas antes de guardar o exportar.
- Nivel **cloud**: añade PII e identificadores de red (correos, hosts `.internal` / `.lan` / `.corp`) para todo lo que sale de la máquina.

### Preajustes de hardware

| Preajuste | Presupuesto | Caso de uso |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Workhorse local de 12GB + architect de frontera en la nube. |
| Pascal 6GB | 1,800 tokens | GPU más antigua; fuerza una compactación agresiva. |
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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Visión de escalado (v0.2.3-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode: adaptadores stdin con cwd bloqueado, Auto-KV Reset, Diff-Hash Loop Breaker, commits WIP atómicos, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, aprobaciones por msmtp/webhook.
- **v0.3.0** — Equipos multi-GPU heterogéneos: fijación de puerto/rol vía `CUDA_VISIBLE_DEVICES`, diffs JSON <10 KB, cero particionado de tensores por PCIe.
- **v0.4.0** — Escuadras: federación jerárquica de 4–6 nodos, promoción/rebalanceo de roles, `[!RACE: n=2]` condicional, `DRAINING_NODE` ⏸ Finish & Leave con ETA de cuenta atrás en vivo.
- **v0.5.0** — Failover de Shadow Architect (invitaciones `#shadow=` firmadas, arrendamientos de latido de 30s, sincronía delta cifrada, reanudación automática STANDBY_ARMED), señalización P2P de $0 y recibos ZK 2-of-2. PWA unificada `/deck` + `/arena` con políticas de sala, moderación y tablas de clasificación por rol.

Diseño completo: [ARCHITECTURE.md](../ARCHITECTURE.md) · Configuraciones prácticas:
[RECIPES.md](../RECIPES.md)

## Restricciones (innegociables)

- Cada archivo ≤350 LOC — exigido por `node scripts/audit.mjs`, incluidas estas docs. Formato vertical limpio; nada de golf de una línea.
- Cero sumideros HTML dinámicos (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) en ningún código JS. El DOM se construye con `createElement` + `textContent`.
- Cero dependencias npm en tiempo de ejecución, tanto la extensión como el runner.
