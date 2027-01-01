> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Instalar no Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Instalar no Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — Arnês de agentes multi-IA determinístico & compressor de contexto

**v0.6.2:** cockpit `/deck` totalmente i18n em 10 idiomas, Notification Bay e pílulas Bridge & Runner — sobre o núcleo v0.6.0.

**v0.6.0** — compressão de contexto local-first, redação de segredos e gating de QA para longas sessões de codificação com IA — agora com **memória contrastiva de breakthroughs top-2**, exportação de cartridges assinada Ed25519, um step journal de crash-resume, roteamento multi-aba na nuvem, o Selector Doctor e o benchmarker `/arena`. Zero dependências npm em runtime: built-ins do Node no runner, Web APIs do navegador na extensão, nada mais.

O Truncador sobrevive à morte das janelas de contexto. Ele comprime o estado rolante do projeto em checkpoints redigidos, produz handoffs de um clique entre um **Cloud Architect** (a IA que planeja seu trabalho) e um **Local Workhorse** (o modelo que o executa), e passa cada etapa de QA por um árbitro Sentinel local antes que qualquer recibo de falha possa queimar mais um turno.

Tudo permanece em `chrome.storage.local` e em `127.0.0.1`. Sem servidores, sem telemetria, sem dependências — nem na compilação.

## O sistema nervoso num relance

| Órgão | Componente | O que faz |
|---|---|---|
| 👀 **Olhos & Mãos** | Observer (`content.js` + 📸 Snap Tab) · drivers do runner | Vê o DOM, recarrega/clica/digita — auto-testa a UI sem ninguém no loop. |
| 👄 **Boca & Ouvidos** | Voice Co-Director (`[!SAY]` / `[!ASK_VOICE]`) | TTS local fala o texto redigido em voz alta; STT escuta uma resposta falada. |
| 🧠 **Memória de Trabalho** | Checkpoints, Deep Save, step journal de crash-resume | Estado ≤180/≤1,200 tokens que sobrevive à morte da janela de contexto *e* a crashes do processo. |
| 📚 **Memória de Longo Prazo** | Arquivo do Architect (lições + `[!POTENTIAL_PATTERN]`), 👑 Grand Ledger | Lições ponderadas e breakthroughs contrastivos, exportáveis como cartridges assinadas. |
| 🛡️ **Sistema Imune** | Anticorpos auto-cicatrizantes + gate Sentinel | Aprende com cada recibo FAIL; o árbitro determinístico nunca queima um terceiro turno. |
| 🦴 **Coluna vertebral & arco reflexo** | Coluna de orçamento de contexto (`context-budget.mjs`) + esquemas de gramática | `[!ENV_BUDGET]` dinâmico, invariantes pré-mortem, âncoras de objetivo em U e transferência de contexto fresco mantêm execuções longas nos trilhos sem babá humana. |

## Novidades na v0.6.0

- 📈 **Monotonic Capability Envelopes** — orçamentos de papel só se elevam em pleno andamento; um downgrade exige um `[!LESSON_OVERRIDE]` explícito, nunca um reset silencioso.
- 🔁 **Fence-Free Stage Handoff** — `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` move trabalho bruto entre estágios sem nenhum escape de fence; o `/deck` mantém um Raw Handoff Vault.
- 🛡️ **Output Guards + Contract Lock** — os guards Smart-Quote & Completeness impedem respostas truncadas; `[!API_LOCK]` congela um contrato de API para a run inteira.
- 🧬 **Memória Contrastiva** — o arquivo do Architect é ilimitado e destila breakthroughs `{ antiPattern, fixPattern }` (recall top-2 em FAIL do Sentinel), exportando lições verificadas (`weight ≥ 0.65`) como pacotes de cartridge assinados Ed25519.
- 📓 **Crash-Resume Step Journal** — cada etapa é journalada; um runner morto retoma exatamente onde parou, com escopos `[!LEASE]` intactos.
- 🗂️ **Multi-Tab Cloud Routing** — slots de nuvem roteiam entre abas com rollover automático de DOM no teto de abas; o **Selector Doctor** de um clique repara seletores quebrados do harness.
- 🏟️ **Benchmarker `/arena` + APIs de Projeto & Doctor** — leaderboard alimentado por UCB1 para runs frente a frente; `POST /project/scan` casa cartridges com seu stack, `POST /doctor/repair` aplica correções seguras e `npm run invite --stream` adiciona um link de sala StreamSync validado a cada convite.

*(Tudo da v0.5.0 — PWA `/deck`, pins TOFU, Quorum Gate, Cloud Rescue, `[!SHIFT_ROLE]`, carregamento de cartridges, `npm run setup` — continua atual; veja o changelog abaixo.)*

## Novidades no v0.5.0

**Pass 2 — execução determinística e escala da frota:**

- 🧭 **Gate de quórum 2-of-2** (`runner/quorum-gate.mjs`) — trabalho destrutivo exige consenso Architect + Sentinel (PASS/FAIL/TIMEOUT); padrões de caminho destrutivo (`.truncador/`, segredos, auth) são rejeitados a seco para auto-aprovação.
- ☁️ **Resgate cloud progressivo** — passos locais com falha eskalam Tier 1 local → Tier 2 nuvem (apenas payloads redigidos) → Tier 3 humano; nunca retry silencioso.
- 🔀 **Modo de troca adaptativa de VRAM** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`) — hot-swap Workhorse ↔ Architect entre nós sob pressão de VRAM, com ledger de sessão 0600, teto de 2.400 tokens e circuit breaker.
- 📦 **Skill Cartridge assinada** (`runner/cartridge-loader.mjs`) — `truncador-pack.json` só carrega após verificação Ed25519; instruções não confiáveis neutralizadas pelo `fence.js`, chaves executáveis rejeitadas a seco.
- 🗺️ **Sem diretório de federação pública** — nós só são descobertos entre pares explicitamente emparelhados (`npm run invite`, pins TOFU em `known-peers.json`); sem registro público, sem relay, sem endpoint exposto à internet.
- 🛠️ **`npm run setup`** (`scripts/setup.mjs`) — afinador de hardware + checagem do stack em um comando: detecção de tier GPU, plano llama-server, URL `/deck`.

**Pass 1 — cockpit e voz:**

- 🖥️ **PWA Cockpit Web** — workbench instalável `GET /deck`: streams SSE ao vivo de Sentinel PASS/FAIL + Antibody, quadro de propriedade `[!LEASE]`, barra Time-Lapse arrastável e gaveta StreamSync sandboxada (gate loopback, zero segredos).
- 🔐 **Pins TOFU persistentes** — chaves Ed25519 dos pares sobrevivem a reinícios via `~/.config/truncador/known-peers.json` (0600); rotacione com `invite.mjs --unpin`. Sem rota HTTP de unpin, por design.
- 🎙️ **Auto-ducking do Discord** — o ducking opt-in baixa os sink-inputs de mídia em 35% durante a voz do Discord, com recuperação suave; no-op em Win/macOS.

## Por que a maioria das ferramentas IA falha em GPUs de consumo de 8GB–16GB

Você não precisa de uma conta de nuvem nem de uma placa de 24GB para um workflow IA sério. Este setup é um **PC de mesa — AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB — com um sidecar GTX 1080 8GB na malha LAN/Tailscale** mais um **tier gratuito de Cloud Architect** — e o Truncador é o que faz essa mistura funcionar: anonimização estrita mantém os segredos em casa, checkpoints redigidos mantêm as janelas de contexto vivas, e o árbitro Sentinel local mantém os modelos pequenos honestos. A 4070 Ti roda o Workhorse e o sidecar 1080 assume o Verifier; tudo o mais nunca sai da sua própria rede.

## A stack autônoma de 6 papéis

Seis contratos de papel formam o núcleo operacional — um *contrato de papel* é um pacote de diretivas mais uma obrigação de verificação, não um processo separado. Um modelo físico pode usar vários chapéus ao longo dos turnos; o Sentinel nunca (é código, não prompt). Pares de modelos por classe de VRAM: [RECIPES.md](RECIPES.pt-BR.md).

| # | Papel | Trabalho | Setup mínimo | Recomendado |
|---|---|---|---|---|
| 1 | **Architect** | Diretor / Planejador — decompõe o trabalho, possui a ordem da fila | Local `12GB` `Qwen4-35B-A3B` + SearXNG ou chat gratuito na nuvem | Frontier de nuvem `Gemini 2.5 Pro` / `Claude` / `GPT-5`, ou open-weight `70B–235B+` |
| 2 | **Scout** | Mapeador de repo & olhos de AST/logs — mapeia o terreno antes de qualquer edição | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` ou `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Executor de código — uma etapa por vez dentro do seu orçamento | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Crítico de diff e segurança em dois eixos `Severity × Intent` | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, ou quórum 2-of-2 |
| 5 | **Observer** | Limpeza de DOM do navegador & olhos visuais `📸 Snap Tab` | `0` VRAM — medidor heurístico no `content.js` | `content.js` + classificador local `1.5B–3B` / `Qwen-VL` |
| 6 | **Sentinel** | Gate determinístico & relógio autoritário `ISO-8601` | `0` VRAM, `0` tokens de LLM — código puro Node.js/extensão | Mesma coisa — o determinismo é o recurso |

Toda sessão abre com o **handshake de prontidão pré-voo em 3 etapas**: auto-sonda de projeto/runtime pelo Scout → correspondência do driver configurado automaticamente no `truncador.qa.json` (Extension / Web / Desktop / CLI) → cartão de consentimento escopado de um clique com o 🛑 Kill Switch (`Alt+Shift+K`) armado. Especificação completa: [ARCHITECTURE.md](ARCHITECTURE.pt-BR.md) §2.

### Mapa de interação dos 6 papéis

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>planejamento</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>olhos do código</i>"]
  S -->|"mapa repo/AST"| W["<b>Workhorse</b><br/><i>execução</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>QA de dois eixos</i>"]
  V -->|"vereditos"| G["<b>Sentinel</b><br/><i>gate determinístico · barreira DAG X/X</i>"]
  G -->|"recibos PASS / FAIL ≤180 tok"| A
  O["<b>Observer</b><br/><i>mapa DOM + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>drivers plugáveis de reload / click / type</i>"] -->|"estado do DOM"| O
  W -.->|"passos de UI"| H
  H -.->|"Gate Soft-Skip → [!TEST_WALKTHROUGH]"| G
```

### Mãos + olhos: auto-teste de UI automático

O **Observer** são os olhos (mapa DOM no `content.js` + captura visual `📸 Snap Tab` — zero VRAM no mínimo); o **truncador-runner** são as mãos (drivers plugáveis de reload/click/type). Juntos, eles permitem que Architect e Workhorse verifiquem builds de UI sem ninguém no loop:

1. **Loop de auto-teste** — o Workhorse corrige um painel; o Observer limpa o DOM antes/depois enquanto o runner recarrega, percorre o fluxo com cliques e captura erros do console. O Sentinel compara os dois mapas DOM + snapshots; ambos os eixos limpos → PASS, a fila avança automaticamente.
2. **Soft-Skip Gate** — um refactoring abre um modal inesperado que bloqueia o seletor do harness: um erro *imprevisto* de harness de UI, não uma falha do produto. A etapa é marcada como SKIPPED (nenhum turno queimado, sem escalada) e adicionada a um checklist final `[!TEST_WALKTHROUGH]` para olhos humanos na hora do walkthrough.

## As quatro ações principais (Simple mode)

O Simple mode é uma tela: **Target AI**, **Checkpoint Depth**, **Project Scratchpad** e os botões de handoff. Os quatro workflows que importam moram a uma aba de distância no Pro mode, mas estão sempre a um clique do Simple:

| Ação | Onde mora | O que faz |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Escolhe um orçamento de GPU (RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom), escreve `[!CONSTRAINTS]` e arma o orçamento do chunker. `[!AUTO_DECIDE]` deixa a IA escolher a divisão em vez disso. |
| **Compact Send** | Pro → Checkpoints | Copia um checkpoint redigido ≤180 tokens — o handoff cirúrgico quando a janela está quase cheia. |
| **Deep Save** | Pro → Checkpoints | Esquema Deep Save estruturado completo (≤1,200 tokens, redigido): arquivos alterados, último comando, diff não commitado, status dos testes, próxima etapa. |
| **Chunk & Send** | Pro → Bridge / chunker | Divide payloads acima do orçamento em pedaços `[CHUNK i/N]` rotulados — `manual` (etapa por etapa) ou `auto` (envios sequenciados com atraso + hook de cancelamento do kill-switch). |

## Cheat-sheet

### Diretivas de fio (sempre em inglês, qualquer idioma de UI)

| Diretiva | Propósito |
|---|---|
| `[!STEP_CONFIG]` | Configuração de etapa em 3 eixos: profundidade de contexto, orçamento de saída, acesso a ferramentas — com travas de eixo independentes e validação por enumeração fechada. |
| `[!CRITIQUE: stance=...]` | Crítico co-design: Supportive Hardening / Balanced Critic / Devil's Advocate anexado a todo handoff. |
| `[!ROADMAP]` | Prompt do Roadmap Architect — pede à IA para estender, não apenas corrigir. |
| `[!CADENCE:]` | Cartão de estilo de trabalho (≤90 tokens): ritmo, tamanho dos turnos, cadência dos check-ins. |
| `[!STATELESS]` | Força uma releitura do zero; sem dependência de conteúdos de arquivos memorizados. |
| `[!CONSTRAINTS]` | Limites duros: orçamento de tokens, teto de hardware, ações proibidas — mais `style=extract_not_golf` em todo handoff (código vertical limpo; sem one-liners golfados). |
| `[!AUTO_DECIDE]` | Delega a decisão de divisão à IA (com o chip `⚡ Pick Recommended`). |
| `[!THINKING]` | Seletor de esforço de raciocínio: `off / low / med / high / auto`. Enumeração fechada — níveis desconhecidos são rejeitados, nunca adivinhados. |
| `[!CHECKPOINT]` | Marca uma fronteira de estado retomável no stream. |

O prefixo de comando é configurável: `[!` canônico, `::` e `@trunc:` aceitos.

### Redação em níveis (`redactor.js`)

- Nível **local** (padrão): chaves OpenAI/GitHub/Google, tokens `Bearer`, blocos PEM, atribuições `api_key=`, caminhos home — mascarados antes de salvar ou exportar.
- Nível **cloud**: adiciona PII e identificadores de rede (emails, hosts `.internal` / `.lan` / `.corp`) para tudo que sai da máquina.

### Presets de hardware

| Preset | Orçamento | Caso de uso |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Workhorse local de 12GB + architect frontier na nuvem. |
| Pascal 6GB | 1,800 tokens | GPU mais antiga; força compactação agressiva. |
| 🎮 Game Dev | 4,096 tokens | Godot/Unity/Bevy — injeta GC `gamedev=strict` + regras de modularidade em `[!CONSTRAINTS]`. |
| Custom… | 256+ (passo 256) | Qualquer setup; alimenta o chunker diretamente. |

### Ferramentas de sessão

- **📸 Snap Tab** — captura a aba ativa em um único passo como rascunho de checkpoint.
- **Project Pills** — escopo de checkpoints por projeto com ordenação (Newest / Project A-Z / Pinned); até 500 checkpoints, todos redigidos.
- **🛑 Kill Switch** (`Alt+Shift+K`) — interrompe a entrega automática de chunks e alterna o `TRUNCADOR_KILL` do runner (SIGKILL para todo grupo de processos rastreado).
- **🤖 Auto-AI Orchestrator** — toggle de ponte no popup que faz snapshot do seu último Deep Save, inicia uma sessão presa ao cwd no runner, a dirige com comandos slash (`/new`, `/compact`, `/undo`, `/status`) e reconcilia o estado antes/depois quando você para ou aperta **Revert & Stop Now**.
- **Top Docked AI Override HUD** — banner persistente (nunca um modal) quando um handoff de IA sobrescreve os padrões salvos. Faz snapshot da sua baseline, protege eixos travados de serem sobrescritos, reverte automaticamente na conclusão ou reabertura após crash, e recupera estado de override órfão no próximo lançamento.

### Daemon local de orquestração

`runner/truncador-runner.mjs` vincula **somente a 127.0.0.1** (porta 4815):

- HMAC-SHA256 `X-Truncador-Sig` sobre `${ts}.${method}.${path}.${body}` com janela de replay ≤60s e comparação `timingSafeEqual`.
- `audit.jsonl` append-only (rotaciona em 5 MB; últimos 50 eventos na RAM).
- Mutex FIFO serializado, dispatch idempotente via `idempotencyKey`, watchdog de travamento de tokens de 20s, limpeza de grupos de processos em kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`): Verifier → Sentinel → Architect por etapa de QA. Falhas produzem um recibo FAIL cirúrgico ≤180 tokens, redigido via TruncadorRedactor. O mesmo `stepId+diffSignature` falhando duas vezes seguidas dispara a **Escalada de 2 Turnos**: a execução para com `ESCALATION_REQUIRED` em vez de queimar um terceiro turno.

### Cluster de nós (v0.3.0-dev)

`runner/node-registry.mjs` transforma uma máquina em uma visão de frota: os pares vêm de `TRUNCADOR_NODES` (array JSON ou URLs separadas por vírgula) ou de `~/.config/truncador/nodes.json`, e cada nó é sondado ao vivo (`GET /health` + `/props` do llama-server → modelo da GPU, VRAM MiB, slots livres/totais).

- **`GET /nodes` / `POST /nodes`** (registro · heartbeat · remoção) vivem no runner e são assinados com HMAC como todos os outros endpoints; mudanças são transmitidas via SSE (`event: nodes`).
- **Roteamento de papéis 🔒 Locked / 🔄 Dynamic**: `selectNodeForRole()` é determinístico — especialistas travados vencem repliques dinâmicos, empates são decididos por slots livres e depois por id. O painel **Node Cluster** do popup (`extension/popup-nodes.js`, Pro → Bridge) alterna um nó entre os dois modos com um clique.
- **Sandbox Saboteur** (`runner/sandbox-runner.mjs`): lotes de teste delimitados rodam em contêineres Podman rootless descartáveis (fallback Docker) — repositório montado somente leitura, staging em tmpfs, `--network=none --memory=512m --cpus=1`, teto ≤30s. Sem runtime → `sandbox_unavailable`; nunca há fallback para um host sem sandbox.
- **Sonda visual do Observer** (`runner/observer-probe.mjs`): uma captura de tela (≤4 MB) vira um veredito `{pass, summary, issues[]}` de ≤180 tokens, roteado para nós que declaram o papel `observer`.
- **`node scripts/doctor.mjs`** — checagem ✅/⚠️/❌ da stack em um passo (runner, slots livres do llama-server, GPU, sandbox pronta, timeouts dos provedores), ~1,5s; **`npm run bump -- <semver>`** avança os cinco arquivos de versão juntos, e o audit reverifica essa sincronia a cada release.

### Frota indie descentralizada

Sem servidor central, sem contas, sem intermediários na nuvem — um "estúdio" são apenas as máquinas dos seus amigos entrando no registro do host com um token de convite:

```mermaid
flowchart LR
  subgraph Host["<b>Você (rig anfitrião)</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>registro /nodes · auditoria em cadeia de hashes</i>"]
  end
  subgraph Peers["<b>Rigs pares (por convite)</b>"]
    P1["<b>Workhorse</b> <i>(LLM local de 12GB)</i><br/><b>Verifier · Observer · Scout</b> <i>(GPU reserva)</i>"]
  end
  Host <-->|"handshake ZK · POST /nodes assinado com HMAC<br/><i>eventos SSE · Ed25519 fixado TOFU · cadeia à prova de adulteração</i>"| Peers
```

Manual de hot-swap (trocar máquinas de amigos no meio da sessão sem perder overrides de papel): [RECIPES.md](RECIPES.pt-BR.md) § Hot-Swap Cluster.

### Hardening e evidência anti-adulteração (v0.4.0 Pass 2C)

- **Log de auditoria com cadeia HMAC** (`runner/audit-chain.mjs`) — cada linha de `audit.jsonl` carrega `{ chain: { prev, mac } }`; editar, apagar, copiar ou reordenar qualquer linha quebra a cadeia, e `npm run audit:logs` reporta o primeiro arquivo corrompido + número da linha. Assinado com uma chave dedicada estável 0600 (não a chave efêmera do runner); truncamentos de cauda são detectados contra o mac de cabeçalho registrado externamente. Semântica completa + limitações: [SECURITY.md](SECURITY.pt-BR.md).
- **Hardening do registro de nós** — corpos de resposta das sondas são lidos em streaming com teto rígido de 256 KB (`readCappedJson`); payloads de escape ANSI em id/url/label/gpu trazidos pelo par são removidos antes da normalização; a **fixação TOFU de chave Ed25519** recusa re-registros que trocam a chave pública de um nó já fixado (`POST /nodes` responde `400`).
- **CSP do manifest + gates 9–10 do audit** — páginas da extensão recebem uma CSP `'self'` padrão (sem `unsafe-inline`/`unsafe-eval`, `connect-src` loopback); host permissions obrigatórios devem ser sites exatos; curingas só são permitidos sob `optional_host_permissions`. Ambos são exigidos pelo `npm run audit` a cada release.
- **Suíte de fuzzing adversarial** (`tests/fuzz-hardening.test.js`) — 500 iterações determinísticas: payloads de eventos com poluição de protótipo, operações de adulteração da cadeia (flip de bits / remoção de linhas / cópia / reordenação / lixo inserido), estouros do corpo das sondas, injeção ANSI e sequências de troca de chaves TOFU.

### Game Dev e pooling comunitário de computação (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — lê o `nvidia-smi`, mapeia a VRAM para um tier (scout / workhorse / architect), imprime o comando exato do `llama-server` para sua placa, e com `--bench` mede tok/s de decodificação reais contra um servidor em execução. Amigável a slot único: planeja para `total_slots = 1`.
- **`node scripts/invite.mjs`** (`npm run invite`) — cunha um token de convite base64url (URL do host, id do nó, par ZK novo, chave do runner, expiração). Seu amigo executa a linha única impressa; o fluxo de entrada é zk-challenge → sign → verify → registro via `POST /nodes`. Tokens expirados ou adulterados resolvem para null.
- **`POST /project/init`** (`runner/project-init.mjs`) — inicia um diretório de projeto sem git: detecção automática da engine (godot/unity/unreal/bevy/web), `.gitignore` compatível com a engine, template de GDD e branch `truncador-ai` quando há git. Nunca sobrescreve arquivos existentes.
- **Gate de lint Game Dev** (`runner/gamedev-gate.mjs`, também via `POST /gamedev/check`) — checagens estáticas: modularidade (scripts >350 LOC), arquivos `.meta` órfãos, referências `res://` não resolvidas e jitter de GC em loops quentes (`new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate` dentro de `_process`, `Update(`, `tick()`…). Mesmas regras que o preset 🎮 injeta em `[!CONSTRAINTS]`.

## Velocidade vs. rigor — escolha seu seletor

| Seletor | Rigoroso (padrão) | Prototipagem rápida |
|---|---|---|
| Teto de arquivo | ≤350 LOC por arquivo, aplicado por `scripts/audit.mjs` | Relaxe o teto localmente para um spike; re-audite antes do merge |
| Caminho de QA | Sentinel gate em cada etapa: mais lento, mas os recibos ficam limpos e a escalada é automática | `[!THINKING: off]` + `node --test tests/` manual uma vez no final |
| Handoffs | Compact Send ≤180 tok, esquema Deep Save, redação nos dois níveis | Preview do payload bruto, cole e vá |

A regra de bolso: **o rigor se paga no momento em que uma sessão se estende por duas janelas de contexto.** Abaixo dessa barra, entregue rápido; acima dela, deixe o Sentinel gate e a disciplina de checkpoints fazerem a lembrança.

## Verificar & carregar (copiar-colar)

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

## Visão de escala (v0.2.3 → v0.6.0 entregues)

- **v0.2.3-dev** — Away Mode: adaptadores stdin presos ao cwd, Auto-KV Reset, Diff-Hash Loop Breaker, commits WIP atômicos, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, aprovações msmtp/webhook.
- **v0.3.0-dev** — Registro de cluster multi-nó com roteamento de papéis 🔒 Locked / 🔄 Dynamic e o painel Node Cluster do popup; sandbox Saboteur rootless `--network=none`; sonda visual do Observer; `doctor.mjs` + `bump-version.mjs`.
- **v0.3.1** — Rodapé de atribuição no popup (autor + links open source), toggle de pausa/retomada Alt+Shift+K como respaldo no content script e no popup, e comando de área de transferência ▶ Start Runner corrigido.
- **v0.4.0** — Afinador de hardware (`tune.mjs`), tokens de convite de computação entre amigos com handshake ZK de entrada (`invite.mjs`), inicializador de projetos sem git (`POST /project/init`), preset Game Dev + gate de lint Scene/Meta/GC (`gamedev-gate.mjs`), e hardening Pass 2C: log de auditoria com cadeia de hash, fixação TOFU de nós, limites de sondas, gates CSP do manifest.
- **v0.4.5** — Co-Director vocal Cross-Reality (`[!SAY]` / `[!ASK_VOICE]`), 👑 Grand Ledger checkpoint merger, memória imune Antibody auto-cicatrizante, roteador bandit UCB1, leases de propriedade de arquivos (`[!LEASE]`) e ledger Time-Lapse — todos os módulos implementados e testados.
- **v0.5.0** — Pass 1: PWA cockpit web (`/deck` com streams SSE ao vivo + Time-Lapse), pins TOFU persistentes, auto-ducking do Discord. Pass 2: gate de quórum 2-of-2, resgate cloud progressivo, modo de troca adaptativa de VRAM (`[!SHIFT_ROLE]`), Skill Cartridges assinadas, `npm run setup`. A seguir: squads — federação hierárquica de 4–6 nós, promoção/rebalanceamento de papéis, `[!RACE: n=2]` condicional, `DRAINING_NODE` ⏸ Finish & Leave com ETA de contagem regressiva ao vivo; o failover Shadow Architect e o signaling P2P $0 continuam no blueprint.
- **v0.6.0** *(atual)* — Monotonic Capability Envelopes, `[!STAGE_HANDOFF]` fence-free + Raw Handoff Vault, output guards + `[!API_LOCK]`, arquivo do Architect ilimitado com destilação contrastiva top-2 & exportação de cartridge assinada Ed25519, step journal crash-resume, roteamento cloud multi-aba, Selector Doctor, benchmarker `/arena`, `/project/scan` + `/doctor/repair`, `invite --stream`. A seguir: failover do Shadow Architect (convites assinados `#shadow=`), signaling P2P de $0, recibos ZK 2-of-2.

Design completo: [ARCHITECTURE.md](ARCHITECTURE.pt-BR.md) · Setups práticos:
[RECIPES.md](RECIPES.pt-BR.md)

## Restrições (inegociáveis)

- Todo arquivo ≤350 LOC — aplicado por `node scripts/audit.mjs`, incluindo esta doc. Formatação vertical limpa; sem one-liners golfados.
- Zero sinks de HTML dinâmico (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) em qualquer fonte JS. O DOM é construído com `createElement` + `textContent`.
- Zero dependências npm em runtime, tanto na extensão quanto no runner.
