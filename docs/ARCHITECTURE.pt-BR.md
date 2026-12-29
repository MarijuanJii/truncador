> 🌐 [English](../ARCHITECTURE.md) · [README](README.pt-BR.md)

# Truncador — Arquitetura

**v0.6.0** referência de design. Cada componente abaixo obedece às duas restrições duras deste codebase: **≤350 LOC por arquivo** (imposto por `scripts/audit.mjs`) e **zero dependências npm em runtime** (somente built-ins do Node + Web APIs do navegador). As seções de roadmap são blueprints prospectivos; a v0.6.0 (Passes 1–2) está totalmente implementada e testada em `tests/`.

## 1. A stack autônoma de 6 papéis

Seis contratos de papel formam o núcleo operacional — um *contrato de papel* é um pacote de diretivas mais uma obrigação de verificação, não um processo separado. Os papéis se compõem: um modelo físico pode usar vários chapéus ao longo dos turnos, mas nunca dentro do mesmo turno. Modelos mínimos vs. recomendados por classe de VRAM ficam em [RECIPES.md](RECIPES.pt-BR.md).

| # | Papel | Contrato |
|---|---|---|
| 1 | **Architect** | Diretor / planejador. Planeja, decompõe, emite `[!STEP_CONFIG]` / `[!ROADMAP]`. Nunca edita código diretamente; possui a ordem da fila. |
| 2 | **Scout** | Mapeador de repo & olhos de AST/logs. Mapeia estrutura do projeto, test runners e runtime antes de qualquer edição; executa a sonda pré-voo somente leitura (§2). |
| 3 | **Workhorse** | Executa uma etapa por vez dentro do seu orçamento de hardware. Reporta `+ Added / ~ Changed / ! Gotchas`, nunca divaga. |
| 4 | **Verifier** | Crítico de diff & segurança em dois eixos `Severity × Intent`. Roda o comando da etapa e nada mais — sem DOM, sem opiniões. Emite `{ code, stdout, stderr }` através de uma costura `exec` injetada para que os testes permaneçam herméticos (`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | Limpeza de DOM do navegador & olhos visuais `📸 Snap Tab`. Afirma o estado visual com `[!VISUAL_ASSERT]` em vez de confiar em alegações textuais sobre a saída renderizada. Combina com as "mãos" plugáveis de reload/click do runner para auto-teste de UI (§7). |
| 6 | **Sentinel** | O árbitro canônico — código determinístico, nunca um prompt. Resume PASS ou um recibo FAIL cirúrgico ≤180 tokens, redigido via TruncadorRedactor para que segredos nunca saiam da máquina. Possui o relógio autoritário `ISO-8601`, a barreira X/X do DAG, os debates de quarentena e a Escalada de 2 Turnos (§7). |

Personas auxiliares se sobrepõem aos seis centrais com o mesmo estilo de contrato: **Distiller** (comprime qualquer payload para ≤180 tokens sem perder fatos relevantes para decisão — o compressor por trás do Compact Send), **Saboteur** (testador de caos: repassa checkpoints em um sandbox `--network=none` para provar a degradação offline graciosa), **Meta-Observer** (escuta o stream `⟨think⟩` do modelo; os detectores FACT_PIN e THRASHING sinalizam o Dispatcher, nunca no meio do turno) e **Scribe** (mantém README/ARCHITECTURE/RECIPES e os bundles de locale consistentes com o comportamento entregue; a paridade é imposta pelo audit).

## 2. Handshake de prontidão pré-voo em 3 etapas (`truncador.qa.json`)

Nada executa contra um rig desconhecido. Antes da primeira etapa QA de uma sessão, o Truncador executa um handshake de três etapas:

1. **Scout auto-probe** — varredura somente leitura do projeto + runtime: gerenciador de pacotes, test runner, versão do Node, classe de GPU/VRAM, alvos de navegador e quais superfícies QA existem (Extension / Web / Desktop / CLI). Sem escritas, sem instalações.
2. **Auto-Configure `truncador.qa.json`** — os resultados da sonda compilam em uma correspondência de driver: cada superfície recebe seu driver (Extension → injeção no `content.js`; Web → limpeza de DOM com hosts na allowlist; Desktop → harness iniciado pelo runner; CLI → `node --test` + audit), além de orçamentos de tokens por papel e flags de sandbox. O arquivo é a única fonte de verdade que o gate do Sentinel lê em cada dispatch.
3. **Cartão de consentimento escopado de um clique** — o usuário vê exatamente o que foi sondado e o que vai rodar, com os escopos listados; um clique o arma. O 🛑 Kill Switch (`Alt+Shift+K`) é armado *antes* da primeira etapa executar — a parada está sempre a uma tecla de distância.

Reexecutar o handshake após mudanças de hardware ou stack é barato e idempotente; diffs de `truncador.qa.json` são JSON <10 KB como qualquer outro payload.

## 3. Dispatcher: ticks não preemptivos + fila ponderada

O Dispatcher nunca interrompe uma etapa em execução. Ele avança em **ticks** — oportunidades limitadas de agendamento entre etapas — e reordena a fila pendente por uma pontuação ponderada de 4 fatores:

| Fator | Significado | Direção do peso |
|---|---|---|
| **Unblocks** | Quantas etapas pendentes esta libera (fan-out de dependências). | Mais desbloqueadas → prioridade maior. |
| **Retry** | Contador de falhas consecutivas para o mesmo `stepId+diffSignature`. | Uma retry permitida; uma segunda falha dispara a Escalada de 2 Turnos (`ESCALATION_REQUIRED`) e a etapa sai da fila. |
| **HardwareFit** | Tokens estimados vs. o orçamento do nó (RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / custom). | Etapas que cabem inteiras vencem etapas que precisam de chunking. |
| **Aging** | Tempo desde o último dispatch. | Evita inanição de etapas de pontuação baixa. |

Semântica de tick: a cada tick o Dispatcher (a) drena resultados de etapas finalizadas, (b) recalcula pontuações, (c) admite no máximo uma nova etapa por nó e (d) honra kill switches imediatamente — `TRUNCADOR_KILL` envia SIGKILL para grupos de processos rastreados independentemente da fase do tick. A não-preempção é deliberada: preempção no meio da etapa é o que produz diffs pela metade, que o Sentinel de qualquer forma teria de arbitrar.

## 4. Protocolo de fio (`extension/protocol.js`)

- Prefixo de comando configurável — `[!` canônico; `::` e `@trunc:` aceitos.
- Tags canônicas: chaves nuas (`[!ROADMAP]`) e formas com dois-pontos (`[!CADENCE:]`).
- `[!STEP_CONFIG]` analisa 3 eixos (profundidade de contexto, orçamento de saída, acesso a ferramentas) com **travas de eixo independentes** — um eixo travado sobrevive intacto a todo handoff posterior — e validação por enumeração fechada dos valores.
- Tags de fio são SEMPRE em inglês independentemente do idioma da UI; i18n só toca rótulos voltados ao usuário (`data-i18n` + bundles de locale).
- Sanitizador dinâmico de cercas de crase normaliza a saída do modelo antes de ser armazenada ou encaminhada, para que cercas de código aninhadas não corrompam o schema do checkpoint.
- `[!THINKING: off|low|med|high|auto]` — seletor de esforço de raciocínio com validação por enumeração fechada (`formatThinking` / `parseThinkingLevel`); níveis desconhecidos lançam erro.
- Todo payload `[!CONSTRAINTS]` termina com `style=extract_not_golf`: a contraparte de fio da regra anti-golf do audit — nenhuma linha pode empilhar 3+ instruções de nível superior fora de cabeçalhos `for (`.

## 5. Níveis de redação (`extension/redactor.js`)

| Nível | Regras | Aplicado quando |
|---|---|---|
| **local** (padrão) | Chaves de API (`sk-`, `ghp_`, `AIza…`), tokens `Bearer`, blocos PEM/OpenSSH/PGP, atribuições `api_key=`, caminhos home. | Toda gravação e toda exportação — nada sem redação nunca toca o armazenamento. |
| **cloud** | Adiciona PII + identificadores de rede: emails, hosts `.internal` / `.local` / `.lan` / `.corp` / `home.arpa`. | Tudo que sai da máquina (cópia de handoff, dispatch do runner). |

O gate do Sentinel reutiliza o mesmo redator em recibos FAIL (`redactString`), com um segundo teto rígido após a redação porque os marcadores `[REDACTED]` alongam o texto. Estimativas de tokens são deliberadamente baratas e consistentes: `ceil(chars/4)` no runner, `ceil(chars/3.6)` no caminho de orçamento do chunker/popup.

## 6. Daemon de orquestração local (`runner/truncador-runner.mjs`)

- Servidor HTTP + SSE vinculado **somente a 127.0.0.1**, porta padrão **4815** (`TRUNCADOR_PORT` sobrepõe; testes usam porta efêmera 0).
- Auth: HMAC-SHA256 `X-Truncador-Sig` sobre `${ts}.${method}.${path}.${body}` com `X-Truncador-Timestamp`, janela de replay ≤60s, `timingSafeEqual`.
- Audit: `audit.jsonl` append-only, rotaciona em 5 MB → `audit.1.jsonl`, últimos 50 eventos mantidos na RAM para o HUD.
- Concorrência: mutex FIFO serializado ao redor das execuções do gate do Sentinel; dispatch idempotente via `idempotencyKey`; watchdog de travamento de tokens de 20s (AbortController); spawn detached + limpeza de grupos de processos com `process.kill(-pid)` em `TRUNCADOR_KILL` / shutdown.
- **Pipeline do gate do Sentinel** (`sentinel-gate.mjs`): Verifier roda a etapa → Sentinel emite `[PASS]` ou um recibo FAIL cirúrgico (apenas linhas com falha, ≤12 linhas, ≤180 tokens, redigido) → Architect decide `CONTINUE`, `RETRY_ALLOWED` ou `ESCALATION_REQUIRED`. A chave do breaker é `${stepId}|${diffSignature}`: um diff inalterado que falha duas vezes interrompe a execução.

## 7. Sentinel: o núcleo determinístico

O Sentinel é código puro Node.js/extensão — `0` VRAM, `0` tokens de LLM. Quatro garantias que ele possui de forma absoluta:

- **Relógio autoritário `ISO-8601`.** Todo recibo, evento de audit e carimbo de checkpoint usa o relógio do Sentinel; modelos nunca se datam sozinhos. A ordenação de timestamps em `audit.jsonl` é portanto confiável mesmo quando um modelo alucina um.
- **Barreira X/X do DAG.** Etapas ficam em um DAG de dependências; etapas a jusante destravam somente quando todas as X pré-condições de X reportam. Sem destravamentos parciais, sem dependentes correndo — a barreira é reverificada a cada tick.
- **Debate de quarentena em dois eixos.** Quando o Verifier ou o Meta-Observer sinaliza um diff/saída suspeito, o Sentinel convoca um debate em dois eixos independentes — **Severity** (raio de explosão se for real) × **Malicious Intent** (injeção adversarial vs. erro honesto) — enquanto o artefato suspeito fica em quarentena em um sandbox `--network=none --read-only --cap-drop=ALL`. Ambos os eixos precisam limpar para reenfileirar; qualquer um deles dispara na hora a Escalada de 2 Turnos.
- **Adiamento Soft-Skip de QA de UI.** Etapas de UI cujos erros de harness são *imprevistos* (deriva de seletor, modal inesperado, re-render no meio da asserção) são adiadas pelo Soft-Skip Gate: marcadas como SKIPPED — nenhum turno queimado, sem escalada — e anexadas a um checklist final `[!TEST_WALKTHROUGH]` para olhos humanos. Falhas determinísticas (códigos de saída de teste, console vermelho) nunca sofrem soft-skip.

O loop de **mãos + olhos** apoia-se nessas garantias: o Observer (mapa DOM no `content.js` + `📸 Snap Tab`) fornece os olhos; o `truncador-runner` fornece as mãos plugáveis de reload/click/type; o Sentinel arbitra os snapshots através do gate acima.

## 8. AI Override HUD (`extension/popup-override-hud.js`)

Um **banner persistente ancorado no topo — nunca um modal** — exibido quando um handoff de IA sobrescreve os padrões salvos da baseline (`[!STATELESS]`, `[!CONSTRAINTS]`, `[!AUTO_DECIDE]`, `[!STEP_CONFIG]`, `[!NEXT_TURN_CONFIG]`).

- **Snapshot da baseline**: capturado das configurações antes de qualquer override ser aplicado.
- **Proteção de eixos travados**: eixos travados na baseline nunca são sobrescritos por um handoff entrante.
- **Auto-reversão**: na conclusão da tarefa ou reabertura após crash, os padrões salvos retornam.
- **Recuperação de órfãos**: o estado persistido em `truncador_ai_override_state` é reconciliado na inicialização do popup, para que uma sessão com crash não deixe o HUD órfão.

## 9. Ponte Auto-AI Orchestrator & session deck (v0.2.3-dev)

O cartão 🤖 **Auto-AI Orchestrator** do popup (`extension/popup-bridge.js`) transforma a extensão em um console de dispatch limitado. Ligar o toggle captura seu Deep Save mais recente como `preAutoDeepSnapshot`, arma o Override HUD (§8) com `{ autoDecide: true }` e mostra uma pílula de status da ponte ao vivo. Desligar — ou apertar **Revert & Stop Now** — chama `reconcileAutoRunCheckpoint()` (`extension/popup-deepsave.js`), que mescla a meta fixada pré-execução com o estado verificado pós-execução em um novo checkpoint `ds-*-merge`; se o snapshot sumiu, ele reverte limpo em vez de escrever qualquer coisa.

Do lado do runner, `runner/session-deck.mjs` possui as sessões:

- **`POST /session/launch`** inicia `opencode` com `{ cwd }` fixado (validado como existente e diretório), id `sess-NNN` + PID determinísticos, grupo de processos detached e um aviso em colisão de cwd compartilhado.
- **`POST /session/cmd`** escreve `/new`, `/compact`, `/undo` ou `/status` — estritamente no stdin da sessão alvo, nada mais. Sessões desconhecidas, ids duplicados e comandos não suportados são rejeitados com 400.
- O popup assina toda chamada (incluindo `GET /health`) com o mesmo esquema HMAC-SHA256 da §6 via `extension/runner-client.js` (Web Crypto no navegador).

A barra de comandos slash é vinculada ao `sessionId` ativo; a saúde da ponte é consultada a cada 5 s. Testes: `tests/bridge-session.test.js`.

## 10. Cluster de nós & roteamento de papéis (v0.3.0-dev)

Núcleo vivo em `runner/node-registry.mjs`: um rig se torna uma visão de frota sem fingir ser uma GPU grande.

- **Descoberta de pares**: env `TRUNCADOR_NODES` (array JSON ou URLs separadas por vírgula) mesclado com `~/.config/truncador/nodes.json`; `probeNode()` acessa o `GET /health` de cada par mais `/props` do llama-server → status (`online`/`offline`), modelo da GPU, VRAM MiB, `slotsTotal`/`slotsIdle`.
- **Endpoints**: `GET /nodes` e `POST /nodes` (register · heartbeat · remove) no runner — mesmo esquema HMAC da §6; toda mutação é transmitida via SSE (`event: nodes`).
- **Roteador de papéis determinístico** `selectNodeForRole(role)`: nós online que oferecem o papel com slots livres; especialistas `roleMode: "locked"` vencem fallbacks `"dynamic"`, empates decididos por mais `slotsIdle` e depois id — a mesma frota sempre roteia igual. `{ acquire: true }` reserva um slot (`max_subagents = total_slots`, ciente de llama-server de slot único).
- **Controle no popup**: `extension/popup-nodes.js` (Pro → Bridge) renderiza badges de saúde ao vivo, badges de tier 👑/🛰️ e uma pílula térmica, e alterna um nó entre 🔒 Locked e 🔄 Dynamic com um clique — construído estritamente com `createElement` + `textContent`.
- **Tiers Host/Sidecar & failover térmico (Pass 4)**: nós carregam `tier: "host"|"sidecar"` (o registro do próprio runner é o host; tier explícito vence, tier inválido lança erro) e `gpuTempC` sondado do `/health` de cada par (máquina local via um leitor nvidia-smi em cache, não bloqueante). `selectNodeForRole()` prefere nós frescos; se todo candidato exceder 82 °C, ainda retorna o melhor nó quente marcado com `fallbackReason: "thermal_throttle"` — disponibilidade primeiro, nunca inanição silenciosa. O registro de pares é protegido por um handshake ZK Ed25519 (`runner/zk-peer-auth.mjs`, node:crypto nativo): `POST /nodes/zk-challenge` → o cliente assina a mensagem de desafio com sua chave privada → `POST /nodes/zk-verify` verifica a assinatura e emite um token de 5 min; nonces são de uso único (guarda de replay), desafios expiram após 60 s.

### Sandbox do Saboteur & sonda do Observer

- **`runner/sandbox-runner.mjs`**: lotes de teste limitados rodam em um container Podman rootless descartável (fallback Docker) — montagem read-only do repo, scratch tmpfs, `--network=none --memory=512m --cpus=1`, teto de ≤30s de wall clock. Sem runtime presente → `sandbox_unavailable`; nunca há fallback no host sem sandbox.
- **`runner/observer-probe.mjs`**: uma captura de tela (≤4 MB) vira um veredito `{pass, summary, issues[]}` ≤180 tokens, roteado para o nó que anuncia o papel `observer` via `selectNodeForRole()`.
- **Ferramentas**: `scripts/doctor.mjs` imprime um checklist de stack ✅/⚠️/❌ (runner, folga de slot do llama-server, GPU, prontidão do sandbox) em ~1.5s; `scripts/bump-version.mjs` move os cinco arquivos versionados em lockstep e o audit reverifica esse lockstep a cada execução.

## 11. Escalonamento de hardware (v0.3.0) — rigs multi-GPU heterogêneos

O objetivo de design: GPUs heterogêneas (ex.: RTX 4070 Ti + RTX 3060 + GTX 1080 8GB em lanes x1/x4 de mining-riser) entram em um único Squad **sem** fingir ser uma GPU grande.

- **Fixação de porta/papel via `CUDA_VISIBLE_DEVICES`**: cada papel é fixado a um índice de dispositivo físico; o Workhorse nunca migra no meio da etapa.
- **Diffs JSON <10 KB** são o único payload entre nós. Sem divisão de tensores via PCIe — zero paralelismo de pipeline através de lanes de riser, porque um diff de checkpoint de 4,096 tokens é mais barato de enviar do que um shard de KV-cache.
- Orçamentos permanecem por papel: cada nó mantém seu próprio teto de tokens `[!CONSTRAINTS]` e comportamento do chunker; o fator HardwareFit do Dispatcher roteia etapas para nós em que elas cabem inteiras.

## 12. Squads & federação (v0.4.0)

- **Squads hierárquicos de 4–6 nós**: um Architect por Squad, papéis Workhorse/Distiller replicados, Sentinel compartilhado. Promoção de papel em caso de falha e rebalanceamento quando nós entram ou saem.
- **`[!RACE: n=2]` condicional**: para etapas ambíguas, despacha a mesma etapa para dois nós; o Sentinel arbitra e só o diff vencedor entra na fila — corrida é condicional, não padrão, então o custo permanece limitado.
- **`DRAINING_NODE` ⏳ Finish & Leave**: um nó pedido para sair conclui sua etapa em andamento e depois publica um ETA de contagem regressiva ao vivo enquanto o Dispatcher re-pontua a fila ao redor dele. Sem preempção, sem etapas órfãs.

## 13. Shadow Architect (v0.4.0–v0.5.0) — failover de crash

Um nó em standby pode assumir uma sessão do Architect sem perder contexto: um token de convite `#shadow=` assinado (sem token, sem shadow); um lease de heartbeat de 30s (re-assine ou o estado é recuperado); sync incremental de deltas criptografados (apenas diffs JSON <10 KB, ponta a ponta — o shadow nunca vê segredos brutos); **STANDBY_ARMED** auto-resume quando o primário fica quieto além do seu lease; e **PRIMARY_ONLINE_RECLAIM** devolução prioritária quando o Architect original retorna (o shadow drena como qualquer `DRAINING_NODE`).

## 14. Sinalização & recibos (v0.5.0)

- **Sinalização $0**: P2P primeiro, fallback Tailscale, Cloudflare Worker como último recurso — coordenação nunca requer infraestrutura paga.
- **Recibos ZK 2-of-2**: tanto o nó emissor quanto o receptor produzem recibos verificáveis para cada etapa despachada; um Squad pode provar que uma etapa rodou sem confiar na palavra de nenhum nó único.

## 15. Segurança, moderação & PWA unificada (`/deck` + `/arena`)

Uma PWA, duas superfícies: **/deck** (Fleet Command Deck — operando seus Squads) e **/arena** (leaderboards por papel e visão de partidas).

### Room Policy Manifest

Toda sala declara suas regras antecipadamente: `minContextTokens` (entrantes abaixo do mínimo são rebaixados automaticamente a espectador), `localOnly` (sem egresso de tier de nuvem a partir dessa sala) e comportamento de `auto-downgrade` quando o orçamento de um nó cai no meio da sessão.

### Escada de moderação

- **Rookie Probation**: novos membros rodam em um período somente leitura/dispatch limitado.
- **Freeze Dispatch**: um admin pode congelar a fila de uma sala instantaneamente (resposta a incidentes sem expulsar ninguém).
- Modo **Spectator**, **Manual Kick** e **Auto-Kick** baseado em limiares (ex.: flags THRASHING repetidos do Meta-Observer).
- **Ban por Ed25519 + fingerprint**: vinculado a fingerprints de dispositivo, não só a contas — uma conta nova no mesmo hardware não lava o ban.

### Controle remoto INPUT_LEASE opt-in

Um host de sala pode conceder controle temporário de uma superfície de entrada:

- **PID focus lock** — o lease é vinculado a um process ID; perda de foco o encerra.
- **Ghost cursor** — entrada remota renderiza como um cursor distinto, nunca se passando pelo usuário local.
- **HUMAN_PRIORITY_PAUSE** — qualquer tecla/movimento local pausa instantaneamente o lease remoto; prompts `[!REQUEST_ACCESS]` em lote + um **Grants Manager** com TTLs de 7 dias significam que não há acesso remoto permanente, jamais.

### Leaderboards do /arena

Leaderboards por papel (Architect / Scout / Workhorse / Verifier / Observer) com **tetos de badge Apex em 250 / 500 / 2,500** vitórias por papel, mais um **ticker de MVP & Clutch Save**. Sentinels são excluídos da pontuação de MVP por design: o árbitro não compete.

## 16. Núcleo v0.4.5 → v0.6.0 — diretor, ledger, leases, cockpit, quórum, cartridges, memória contrastiva

Todos os módulos abaixo estão implementados e testados (`tests/v045-*`, `tests/v050-*`):

- **Voice Co-Director** (`extension/voice-director.js`) — analisa `[!SAY:]` / `[!ASK_VOICE:]` em respostas de IA; redige toda utterance antes de falar; o runner expõe as costuras assinadas `/audio/speak` + `/voice/note`.
- **Grand Ledger** (`extension/grand-ledger.js`) — mescla checkpoints compartilhados em uma árvore projeto → pinned-first com roll-ups por projeto deduplicados.
- **Antibody Store** (`extension/antibody-store.js`) — assinaturas de falha do Sentinel sobrevivem a reinícios; ≥2 falhas sugerem uma cura, ≥4 colocam a etapa em quarentena.
- **Bandit Router** (`extension/bandit-router.js`) — seleção de modelo UCB1 sobre um log de telemetria limitado.
- **Lease Manager** (`runner/lease-manager.mjs`) — leases multiplayer com escopo de arquivo; conflitos respondem `409 LEASE_CONFLICT`; TTL padrão 15m.
- **Time-Lapse Ledger** (`extension/timelapse-ledger.js`) — replay visual limitado de vereditos PASS do Sentinel.
- **Novidades v0.5.0 Pass 1**: pins TOFU persistentes (`tofu-pins.mjs` → `known-peers.json`, 0600, apenas CLI `--unpin`), auto-ducking do Discord (`audio-bridge.mjs`), cockpit web PWA somente leitura (`/deck`) com gate loopback.
- **Novidades v0.5.0 Pass 2**: gate de quórum (`quorum-gate.mjs`, caminhos destrutivos nunca auto-aprovados), modo shift adaptativo (`shift-scheduler.mjs`, `[!SHIFT_ROLE]`, ledger 0600 + circuit breaker), Skill Cartridges assinadas (`cartridge-loader.mjs` + `fence.js`), diretório, `v050-routes.mjs`, `npm run setup`.
- **Novidades v0.6.0** (`tests/v060-*`, todas verdes): Monotonic Capability Envelopes; `[!STAGE_HANDOFF]` fence-free + Raw Handoff Vault no `/deck`; output guards Smart-Quote & Completeness; contract guard `[!API_LOCK]`; arquivo do Architect ilimitado (`architect-memory.mjs`) com destilação contrastiva top-2 de `{antiPattern, fixPattern}` e exportação de cartridge assinada Ed25519 (`POST /architect/cartridge/export`); step journal crash-resume (`step-journal.mjs`); roteamento multi-aba de slots cloud + DOM rollover (`tab-orchestrator.js`, `v060-routes.mjs`, `v060-pass2-routes.mjs`); Selector Doctor; benchmarker `/arena`; `POST /project/scan`; `POST /doctor/repair`; `npm run invite --stream`.

## 17. Mapa de arquivos (v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director,
                      grand-ledger, antibody-store, bandit-router, timelapse-ledger,
                      popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg,
                      logo-t.svg (banner do README)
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
