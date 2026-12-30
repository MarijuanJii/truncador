> 🌐 [English](../SECURITY.md) · [README](README.es.md)

# Truncador — Modelo de seguridad (v0.6.2)

Truncador es una extensión de navegador local-first y sin dependencias para compresión de contexto de AI, más un daemon runner local opcional y un clúster multi-nodo. Este documento es el resumen listo para audit de su postura de seguridad.

## Mapa de defensa en profundidad de 12 capas (v0.6.0)

Cuatro zonas de confianza, doce capas — si una capa sola es comprometida, las defensas posteriores siguen en pie:

| Zona de confianza | Capas |
| --- | --- |
| 🟢 **Zona 1 — Navegador** (páginas de extensión y content scripts) | **L1** allowlist exacta de hosts del sitio + orígenes opcionales autorizados por clic · **L2** cero sinks de HTML dinámico + CSP `'self'`, sin inline/eval · **L3** redactor por capas que limpia secretos *antes* de almacenar, portapapeles o exportar |
| 🔵 **Zona 2 — Daemon loopback** (`127.0.0.1:4815`) | **L4** bind loopback + gate de header Host (`403 HOST_REJECTED`) · **L5** firmas de petición HMAC-SHA256, ventana de replay ≤60s, `timingSafeEqual` · **L6** log de audit append-only con cadena hash (la manipulación es *provable*) |
| 🟣 **Zona 3 — Malla de flota** (pares LAN / Tailscale) | **L7** pins TOFU de claves Ed25519, persistentes en `known-peers.json` 0600 · **L8** tope de cuerpo de sondeo de 256 KB + stripping ANSI de metadatos del par · **L9** sandbox Saboteur rootless: `--network=none`, repo solo-lectura, 512 MB / 1 CPU / 30s |
| 🟠 **Zona 4 — Compuerta de ejecución** (v0.5.0 → v0.6.0) | **L10** compuerta de quórum 2-of-2: rutas destructivas (`.truncador/`, secretos, auth) nunca auto-aprobadas · **L11** Skill Cartridge firmado: verificación Ed25519, `fence.js` neutraliza instrucciones no confiables, claves ejecutables rechazadas en seco · **L12** directorio opt-in de solo metadatos, heartbeats firmados Ed25519, endpoints https/loopback únicamente |

Invariantes transversales: cero dependencias npm en tiempo de ejecución (solo módulos nativos de Node), publicación con hashes deterministas (`SHA256SUMS.txt`) y `shell: false` en cada spawn — los gates 1–10 se exigen en cada release vía `npm run audit`.

## Modelo de amenazas — extensión

| Amenaza | Mitigación |
| --- | --- |
| La extensión lee sitios arbitrarios | Lista blanca estricta de sitios de AI en `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) más `activeTab`. Cualquier otra cosa requiere un permiso explícito por origen vía `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) y el flujo click-to-grant "Enable on Current Site". |
| Secretos que se filtran a almacenamiento / portapapeles / exportaciones | `redactor.js` limpia claves de API, tokens Bearer/JWT, bloques de claves privadas SSH & PGP, asignaciones genéricas de secretos y nombres de usuario del home (`/home/<user>` → `/home/Guest`) **antes** de que nada se persista en `chrome.storage.local`, se copie al portapapeles o se exporte. Cada redacción devuelve `{ redactedText, redactionCount, matchedRules }` para que el inspector *Preview Raw Payload* muestre estadísticas exactas. |
| DOM XSS vía HTML inyectado | Política cero-`innerHTML`: toda la UI dinámica (popup y content script) se construye exclusivamente con `document.createElement` + `textContent`. Esto además evita que las páginas con CSP de Trusted Types (p. ej. Gemini) bloqueen la inyección. Sin `outerHTML`, sin `insertAdjacentHTML` en ninguna parte de `extension/`. |
| Corrupción de prompts/checkpoints por cercas de código anidadas | `protocol.js#wrapSafeMarkdownFence` calcula la secuencia más larga de backticks en la carga y la envuelve en una cerca un tick más larga (`maxRun + 1`, mínimo 3), así los bloques ```` anidados nunca rompen las burbujas de copia de checkpoints. |
| Cadena de suministro / release alterado | Los builds son scripts sin dependencias; los releases se empaquetan determinísticamente y cada artefacto se hashea en `dist-releases/SHA256SUMS.txt` (SHA-256) para verificación. |
| Exfiltración de datos | La extensión no hace llamadas de red propias. Todo el estado vive en `chrome.storage.local` / `sessionStorage`; los backups son únicamente descargas de archivo iniciadas por el usuario. |

## Modelo de amenazas — runner y clúster de nodos (v0.3.0 → v0.4.0 Pass 2C)

El runner local opcional (`runner/truncador-runner.mjs`, `127.0.0.1:4815` por defecto) expone el log de audit, el registro de nodos y las rutas de sesión. Está endurecido como si cada request fuera hostil:

| Amenaza | Mitigación |
| --- | --- |
| Acceso LAN / drive-by al daemon | Bind a loopback por defecto más una compuerta de lista blanca del header Host — cualquier otra cosa recibe `403 HOST_REJECTED` (auditado). Los requests estancados estilo Slowloris mueren en un tope de timeout de idle. |
| Requests sin firmar o reenviados | Cada ruta no-GET requiere `X-Truncador-Sig`: HMAC-SHA256 sobre timestamp + method + path + body, con clave un secreto persistente 0600 (`~/.config/truncador/runner.secret`, renovado solo con `--rotate-secret`) distribuido fuera de banda (handshake de invitación). Los timestamps fuera de una ventana ≤60 s se rechazan; la comparación es `timingSafeEqual`. Los fallos devuelven `401 BAD_SIGNATURE` y quedan auditados. |
| Respuestas de sondeo de pares forjadas / sobredimensionadas | `node-registry.mjs` transmite los cuerpos de sondeo vía `readCappedJson` con un tope duro de 256 KB (`MAX_PROBE_BODY_BYTES`) — un cuerpo JSON sin límite u hostil aborta el sondeo (el nodo se degrada elegantemente, sigue online) en vez de agotar la memoria. |
| Inyección de escape de terminal vía metadatos del nodo | Las cadenas `id`, `url`, `label` y `gpu` suministradas por el par pasan por `stripAnsi()` (eliminación CSI/OSC/ESC-suelto, punto fijo) antes de la normalización, así los cargas ANSI nunca pueden re-aparecer en la salida de `/nodes` ni en logs de terminal. |
| Intercambio de identidad de nodo (re-registro MITM) | **Fijación TOFU de claves** Ed25519: el primer `publicKey` visto para un id (88 caracteres hex = SPKI DER) se fija; un upsert posterior con una clave distinta lanza error y emerge como `400` en `POST /nodes`. Desde v0.5.0 los pins persisten en `~/.config/truncador/known-peers.json` (0600, ruta sobreescribible con `TRUNCADOR_KNOWN_PEERS_PATH`); reiniciar no lava un intercambio de claves; remover es una operación de ops (`invite.mjs --unpin <nodeId>` tras verificación de fingerprint fuera de banda) — deliberadamente **sin ruta HTTP de unpin**. |
| Manipulación del log de audit (editar / borrar / duplicar / reordenar) | Cada línea de audit está encadenada por hash HMAC: `{ chain: { prev, mac } }` donde `mac = HMAC-SHA256(auditKey, prev + "." + body)` (`runner/audit-chain.mjs`). La verificación sigue una generación de rotación y reporta la primera línea rota. Ver limitaciones abajo — esto es *evidencia* de manipulación, no prevención. |
| Confusión del archivo de clave | La clave de la cadena es un secreto estable dedicado (por defecto `runner/audit/audit.key`, modo 0600, gitignoreado; gana la env `TRUNCADOR_AUDIT_KEY`) — deliberadamente **no** el secreto del runner, que puede rotar (`--rotate-secret`) y por eso no puede anclar una cadena. Un archivo de clave existente corrupto falla en cerrado en vez de iniciar silenciosamente una cadena nueva. |

### Semántica de la cadena de audit (sé preciso sobre lo que prueba)

- **Estricta**: el linkage interno `prev`/`mac`. Editar, borrar, duplicar, reordenar o insertar cualquier línea rompe la cadena y la verificación reporta el archivo + línea + razón exactos. La cadena avanza solo tras una escritura durable, así un append fallido nunca deja un hueco.
- **Génesis blanda**: la rotación sobrescribe `<name>.1.jsonl`, así que tras dos rotaciones la cabeza supervivente legitimamente continúa una historia perdida. Eso es indistinguible de un archivo borrado y reporta `fromGenesis:false` (WARN del CLI) en vez de fallar. Archiva `runner/audit/` para restaurar cobertura completa de génesis.
- **Nota de upgrade**: un `audit.jsonl` legacy sin cadena (pre-v0.4.0) falla la verificación una vez que el chaining está activo — bórralo o rótarlo una vez al actualizar.

## Addendum v0.5.0 — quórum, cambios de marcha, cartridges y directorio

- **Compuerta de quórum 2-of-2** (`runner/quorum-gate.mjs`): el trabajo destructivo requiere acuerdo Architect + Sentinel (PASS/FAIL/TIMEOUT); los patrones de ruta destructivos (`.truncador/`, secretos, auth) se rechazan en seco para auto-aprobación.
- **Rescate cloud progresivo**: los pasos locales fallidos escalan Tier 1 local → Tier 2 cloud (solo cargas redactadas) → Tier 3 humano, sin reintentos silenciosos.
- **Modo de cambio de marchas VRAM adaptativo** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`): hot-swap Workhorse ↔ Architect entre nodos bajo presión de VRAM, con ledger de sesión 0600, tope de 2,400 tokens y breaker.
- **Skill Cartridge firmado** (`runner/cartridge-loader.mjs`): `truncador-pack.json` solo se carga tras verificar Ed25519; instrucciones no confiables neutralizadas por `fence.js`, claves ejecutables rechazadas en seco.
- **Pins TOFU persistentes + auto-ducking de Discord + Web Cockpit**: `known-peers.json` (0600) sobrevive reinicios; el volumen de media se baja automáticamente durante la voz; el cockpit de solo lectura `/deck` pasa por gate loopback, cero secretos.

## Addendum v0.4.5 — voz, leases y memoria inmune

- **Redacción del Voice Co-Director**: los enunciados `[!SAY:]` / `[!ASK_VOICE:]` pasan por el redactor antes de la síntesis; los secretos en crudo nunca alcanzan un altavoz ni la costura firmada `/audio/speak` (protegida por HMAC como toda ruta no-GET).
- **Leases de propiedad de archivos** (`runner/lease-manager.mjs`) convierten las ediciones concurrentes en un `409 LEASE_CONFLICT` explícito en vez de pisado silencioso; acotados por TTL (15 m por defecto, máx. 60 m) para que un compañero muerto nunca bloquee un scope para siempre.
- **La cuarentena de antibody es fail-closed**: un paso que acumula ≥4 firmas de fallo queda en cuarentena antes de poder quemar más tokens o re-exponer contenido redactado.

## Compuertas de manifest y empaquetado (`scripts/audit.mjs`, vía `npm run audit`)

Diez compuertas automatizadas hacen valer las restricciones duras; las relevantes para seguridad:

- **Gate 2** — cero sinks de HTML dinámico (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) en extension/, runner/ y scripts/.
- **Gate 8** — sin trampas de escape al shell: cero opciones de spawn `shell: true` y cero sinks directos de exec de child-process en ninguna parte de runner/ o scripts/.
- **Gate 9** — el CSP del manifest existe bajo `content_security_policy.extension_pages` con defaults `'self'`, sin `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`, y un `connect-src` que mantiene el runner loopback alcanzable (`127.0.0.1` + `localhost`).
- **Gate 10** — los `host_permissions` requeridos deben ser sitios exactos; los comodines de host (`<all_urls>`, scheme://host-star) se permiten solo bajo `optional_host_permissions`.

## Invariantes (impuestos por review + tests)

1. **Sin sinks de HTML dinámico.** Un grep de `innerHTML`, `outerHTML`, `insertAdjacentHTML` dentro de `extension/` no debe devolver nada.
2. **Redactar antes de persistir/mostrar.** Cada escritura a storage, cada copia al portapapeles, cada export de backup y cada preview de carga pasa por `TruncadorRedactor`.
3. **Los secretos en crudo nunca se loguean.** Sin `console.log` de cargas de usuario; solo conteos y nombres de reglas pueden loguearse.
4. **Empaquetado determinista.** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` producen conjuntos de archivos idénticos y escriben `SHA256SUMS.txt`.
5. **Cero dependencias npm en runtime.** Solo built-ins de Node.js (`crypto`, `fs`, `path`, `http`) en todo el repo.

## Flujo de datos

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

- `popup` ↔ `background`: settings, alarmas de snooze, requests de checkpoint.
- `background` ↔ `content`: mensajes de captura/checkpoint/insert-prompt; el content script solo corre en orígenes de la lista blanca.
- `protocol.js` define las etiquetas wire canónicas (`[!FOCUS:]`, `[!CHECKPOINT]`, …) que son **siempre inglés** sin importar el idioma de la UI; `i18n.js` localiza solo las etiquetas visibles para humanos.

## Anexo v0.6.0 — memoria del Architect y export de cartridge

- **Export de cartridge contrastivo firmado** (`POST /architect/cartridge/export`): solo lecciones con `weight >= 0.65` son elegibles, y cada patrón exportado pasa por el redactor por capas *antes* de firmar — los secretos nunca pueden viajar en un pack. La clave privada Ed25519 viene de `TRUNCADOR_CARTRIDGE_PRIVKEY` (PEM o semilla base64); si no está definida, la ruta acuña un par de claves efímero y devuelve solo la mitad pública. El export es fail-closed: un archivo sin lecciones verificadas responde `424 NO_VERIFIED_LESSONS` en vez de enviar un pack casi vacío.
- **Privacidad del archivo del Architect**: el archivo JSONL vive en `~/.config/truncador/architect-archive.jsonl` con modo `0600` y nunca sale de la máquina salvo por el export verificado de arriba; las capturas `[!POTENTIAL_PATTERN]` almacenan pares anti/fix redactados, no transcripciones crudas.
- **El step journal crash-resume** es igualmente solo-local (daemon loopback), así un crash a mitad de sesión se reproduce sin ningún estado cruzando la red.

## Limitaciones conocidas (lista honesta)

1. **La truncación de cola es indetectable sin una ancla externa.** Un atacante con acceso de escritura puede soltar las últimas líneas y no volver a sellar nada — la cadena igualmente verifica hasta la nueva cola. `npm run audit:logs` imprime el mac del head; regístralo fuera de la máquina (o publica `audit.jsonl` en solo lectura / fuera del equipo) para detectar truncación.
2. **La clave de la cadena vive en el mismo host que el log.** Un atacante con nivel root puede leer ambas y re-firmar una historia forjada. La cadena eleva la barra para la manipulación casual y da evidencia forense; no es un sistema de atestación remota.
3. **Los pins TOFU comparten el dominio de confianza del host.** Los pins persisten entre reinicios desde v0.5.0, pero el archivo de pins vive en la misma máquina: un atacante nivel root puede leerlo y reemplazarlo. Combínalo con verificaciones de fingerprint fuera de banda para flotas de alta confianza.
4. **Los logs legacy fallan una vez.** Al actualizar desde pre-v0.4.0: borra o rota el `audit.jsonl` sin cadena existente antes de confiar en los resultados de verificación.

## Reportar una vulnerabilidad

**No** abras un issue público para problemas de seguridad. Reporta por cualquiera de estos canales:

- ✉️ Correo **marijuanjii@gmail.com** (preferido — PGP disponible a pedido), o
- 🐙 GitHub **Private Vulnerability Reporting** en la pestaña Security del repo.

Incluye pasos de reproducción, versión afectada (footer del popup o `package.json`) y una evaluación de impacto. Confirmación esperada en 72 h; los fixes aterrizan gateados por audit y salen con el próximo parche — con crédito salvo que prefieras el anonimato.
