> 🌐 [English](../RECIPES.md) · [README](README.pt-BR.md)

# Truncador — Receitas

Configurações práticas de uma mesa solo até um squad de computação de grupo de amigos — peças vivas marcadas como tal, caudas de roadmap apontando para [ARCHITECTURE.md](ARCHITECTURE.pt-BR.md).

---

## Parelamentos hardware → modelo (copiar e colar)

Três classes de VRAM comprovadas mapeadas para papéis da stack. Todo servidor vincula `127.0.0.1`; o gate do Sentinel limita os prompts ao preset de orçamento de cada papel.

| VRAM | Rig | Papel(is) da stack | Modelo | Orçamento |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` ou `Qwen3-4B` (Q4) | preset ≤1,800 tok |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B`; rec `Qwen4-35B-A3B` `UD-Q4_K_XL` | preset ≤4,096 tok |
| 24 GB | 2× RTX 3060 | Architect local + Workhorses paralelos | `Qwen4-35B-A3B` `UD-Q4_K_XL` dividido entre as duas placas; Workhorses `Qwen2.5-Coder-14B` ×2 | ctx 8,192 / ≤4,096 tok |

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

### Tiers Host / Sidecar & failover térmico (v0.3.0 Pass 4)

Três tiers de escala, uma visão de frota — 👑 **Host** é a máquina que roda o runner (127.0.0.1:4815); 🛰️ **Sidecars** são máquinas pares na sua mesh LAN/Tailscale que se registram por um handshake ZK Ed25519 (node:crypto nativo; `POST /nodes/zk-challenge` → assinar → `POST /nodes/zk-verify` → token de 5 min).

| Tier | Rig | O que roda lá |
|---|---|---|
| 👑 Host | Ryzen 7 5800X3D + RTX 4070 Ti 12GB desktop | Daemon runner + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | GTX 1080 8GB em caixa LAN/Tailscale | par `TRUNCADOR_NODES`; papéis Verifier / Scout |
| 🛰️ Fleet | 2+ sidecars | `selectNodeForRole()` faz fan-out; caixas de slot único ficam sequenciais |

- **Watchdog térmico**: qualquer nó reportando `gpuTempC` acima de 82 °C é desviado automaticamente (`fallbackReason: "thermal_throttle"`); doctor/popup sinalizam nós quentes ⚠️.

---

## Receita 1 — Solo: RTX 4070 Ti 12GB + Architect de nuvem Frontier

### v0.5.0 → v0.6.0 — um comando para um stack pronto

`npm run setup` executa o afinador de hardware e a checagem do stack de uma vez (tier GPU, plano llama-server, URL `/deck`); depois abra `http://127.0.0.1:4815/deck` para o cockpit web — streams SSE Sentinel/Antibody ao vivo, quadro de leases, barra Time-Lapse arrastável, visões Topology/Briefing.

- **Shift adaptativo** (`[!SHIFT_ROLE]`) hot-swap Workhorse ↔ Architect sob pressão de VRAM — ledger de sessão 0600, teto de 2.400 tokens, breaker.
- **Quórum & resgate cloud progressivo**: passos destrutivos exigem quórum 2-of-2; falhas eskalam local → nuvem (redigido) → humano, sem retries silenciosos.
- **v0.6.0**: step journal de crash-resume, benchmarker `/arena`, destilação contrastiva de lições Top-2 + exportação assinada de cartridge (`POST /architect/cartridge/export`).

---

**Vivo hoje.** A configuração de referência: um Workhorse local numa RTX 4070 Ti, um modelo frontier de nuvem como Architect, e o Truncador colando os dois.

### Hardware & papéis

| Papel | Modelo | Onde | Orçamento |
|---|---|---|---|
| Architect | Nuvem frontier (planejamento) | Cloud | n/a — só planeja |
| Workhorse | Modelo local 12GB | RTX 4070 Ti | preset de 4,096 tokens |

### Fluxo exato de teste & build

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

### Loop da sessão

1. Abra o popup (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`. Isso escreve o `[!CONSTRAINTS]` e arma o orçamento do chunker.
2. Cole o plano do Architect de nuvem na aba do Workhorse. Se exceder 4,096 tokens, o **Chunk & Send** o divide em `[CHUNK i/N]` (modo automático com atraso de 1,5s; 🛑 ou `Alt+Shift+K` cancela no meio do stream).
3. Todo passo QA passa pelo gate do Sentinel no runner: PASS é silencioso, FAIL gera um recibo redigido ≤180 tokens. Duas falhas consecutivas no mesmo `stepId+diffSignature` → `ESCALATION_REQUIRED` (a regra dos 3 Strikes).
4. Antes de fechar a sessão: **Deep Save** (schema estruturado ≤1,200 tokens) ou **Compact Send** (≤180 tokens). No dia seguinte, cole o handoff num contexto fresco — o `[!STATELESS]` faz o modelo reler em vez de confiar na memória.
5. Se um handoff de IA sobrescrever seus padrões salvos, o **AI Override HUD** ancorado no topo aparece; eixos travados são protegidos e tudo reverte automaticamente.

---

## Receita 2 — Rig multi-GPU heterogêneo (amigável a mining-riser)

**Núcleo vivo + cauda de blueprint.** O registro de nós, o roteamento de papéis 🔒 Locked / 🔄 Dynamic e o sandbox Saboteur `--network=none` estão vivos (ARCHITECTURE.md §10); a fixação de porta/papel via `CUDA_VISIBLE_DEVICES` (§11) é o blueprint restante — a cola da federação ainda não foi entregue.

**Rig:** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (riser x4) + GTX 1080 8GB (riser x1). Três classes diferentes de VRAM, três larguras de lane PCIe — o ponto é que o Truncador os trata como *três nós*, não uma GPU.

### Cluster de nós vivo

Os pares vêm de `TRUNCADOR_NODES` (array JSON ou URLs separadas por vírgula) ou `~/.config/truncador/nodes.json`, são sondados via fio (`GET /health` + `/props` do llama-server) e servidos pelo runner em `GET /nodes`:

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

O `selectNodeForRole()` então roteia deterministicamente: nós online que oferecem o papel com slots livres, especialistas locked antes de fallbacks dynamic, empates decididos por mais slots idle e depois id. Alterne qualquer nó entre 🔒 Locked e 🔄 Dynamic no painel **Node Cluster** do popup (Pro → Bridge), registre/remova pares via `POST /nodes` assinado com HMAC e faça um sanity-check da stack com `node scripts/doctor.mjs`.

### Fixação de papel via `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Regras que fazem hardware heterogêneo funcionar:

- **Sem divisão de tensores via PCIe.** O único payload entre nós são diffs JSON <10 KB (checkpoints, recibos, resultados de etapa). A latência de uma lane de riser nunca toca os pesos do modelo.
- **Orçamentos permanecem por papel.** O nó Turing mantém o preset de 1,800 tokens e chunka agressivamente; o fator HardwareFit do Dispatcher simplesmente roteia etapas grandes para a 4070 Ti.
- **Verifier na placa mais fraca funciona** — passos QA são execuções de comando, não geração. Mantenha o Saboteur (replays de caos `--network=none`) no 1080: ele só precisa provar a degradação offline, nada além disso.
- **Sem paralelismo de pipeline.** Um diff de checkpoint de 4,096 tokens custa kilobytes; um shard de KV-cache através de lanes x1 custa milissegundos por token, para sempre.

---

## Receita 3 — Away Mode noturno & Saboteur → Audit → Modularize

**Vivo (v0.2.3+).** Você sai; o Squad continua trabalhando dentro dos limites e só te chama quando precisa de uma decisão.

### Mecânica do Away Mode

- **Adaptadores stdin com cwd fixado**: toda sessão criada é fixada ao seu diretório de trabalho (`POST /session/launch`) e alimentada via comandos slash no stdin — nenhum passo pode vaguear para a árvore de outro projeto.
- **Auto-KV Reset**: quando o contexto de um nó cruza seu orçamento, ele reseta a seco a partir do último Deep Save em vez de degradar silenciosamente.
- **Diff-Hash Loop Breaker**: faz hash de cada diff proposto; um hash repetido dentro de uma etapa é reprovação automática (esta é a metade `diffSignature` do breaker vivo de Escalada de 2 Turnos — o Away Mode apenas o torna não supervisionado).
- **Commits WIP atômicos**: cada etapa aceita aterrissa como seu próprio commit, então um crash noturno custa no máximo uma etapa.
- **⏸ Pause & Shelve → ▶ Resume**: guarde a fila inteira em disco; retome do último checkpoint pela manhã.
- **VRAM Yield + Anti-Cheat Safe-Mode**: antes de ceder VRAM o nó faz checkpoint e verifica o hash do próprio estado; `yieldOnApps` (launchers de jogos, jobs de render) suspende automaticamente entrada sintética + captura — o anti-cheat vê um navegador ocioso.

### Fluxo de aprovação enquanto você está fora

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Nada executa até ser aprovado; a fila congela (Freeze Dispatch) em vez de adivinhar.

### O loop Saboteur → Audit → Modularize

1. **Saboteur** repete os checkpoints da noite anterior num sandbox `--network=none` e registra todo crash, travamento e degradação silenciosa.
2. **Audit**: triagem dos recibos — cada um já tem ≤180 tokens e está redigido, então o audit é um exercício de leitura, não uma escavação arqueológica.
3. **Modularize**: qualquer módulo que falhou duas vezes sob sabotagem é dividido até que cada pedaço caiba no teto de ≤350 LOC *e* sobreviva limpo a um replay de sabotagem. Arquivos pequenos são a cura; o teto a impõe.

### Sandboxes descartáveis para experimentos hostis

- **Replays do Saboteur** rodam num container `--network=none` *e* num `git worktree` descartável (`git worktree add --detach /tmp/sab-replay HEAD`): o replay ganha seu próprio checkout, e `git worktree remove --force` o destrói — uma árvore sabotada nunca toca sua cópia de trabalho.
- **Benchmarks PoC de `[!LANG_ADVISOR]`**: decisões de linguagem/biblioteca são resolvidas por provas-de-conceito descartáveis num diretório isolado `/tmp/truncador-poc-*`; só os números voltam para a fila, e o repo nunca é escrito.

---

## Receita 4 — Squad de computação de grupo de amigos & pooling de spot-rental

**Fluxo de convite vivo + gates da v0.6.0.** Quatro amigos, quatro rigs (mais GPUs spot alugadas ocasionalmente), um Squad com contabilidade justa.

### Vivo hoje: emita um convite, seu amigo entra com um comando

```sh
# Host: mints a base64url token (host URL, node id, ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Formação do Squad

- Squad hierárquico de 4–6 nós (ARCHITECTURE.md §12): um Architect (quem tiver a assinatura frontier), Workhorse/Distiller replicados entre os rigs, um Sentinel compartilhado. Promoção de papel quando um nó falha: um Distiller limpo é promovido a Workhorse para a sessão.
- Sinalização custa $0: P2P primeiro, fallback Tailscale, Worker como último recurso.

### Pooling de GPUs spot-rental — tornando hardware emprestado seguro

GPUs spot alugadas são não confiáveis por padrão. Dois mecanismos as contêm:

- **Blind Receipt**: o nó locatário executa uma etapa e retorna apenas um recibo redigido (≤180 tokens, tier de nuvem) mais um hash do diff — a redação remove chaves, PII e identificadores de rede antes de qualquer coisa cruzar o fio.
- **`idleShutdownMinutes`**: todo nó em pool se libera automaticamente após N minutos de silêncio na fila, então uma instância spot esquecida é cobrada por minutos, não por noites. A liberação é um `DRAINING_NODE` ⏳ Finish & Leave: a etapa em andamento conclui, o ETA de contagem regressiva é publicado, a fila é re-pontuada ao redor dele.

### Failover de crash do Shadow Architect (v0.5.0)

No meio da sessão, a máquina do Architect morre. O standby assume sem redigitar nada (ARCHITECTURE.md §13):

1. O standby mantém um convite `#shadow=` assinado, sincronizando deltas JSON criptografados <10 KB num lease de heartbeat de 30s.
2. O primário fica quieto além do seu lease → o standby se promove (**STANDBY_ARMED** auto-resume) a partir do último checkpoint sincronizado.
3. Quando o primário retorna, **PRIMARY_ONLINE_RECLAIM** devolve o controle com prioridade; o ex-primário drena como qualquer nó que sai.
4. Na v0.5.0 ambos os lados produzem **recibos ZK 2-of-2** por etapa despachada, para que o Squad possa provar o que rodou — e em qual hardware — sem confiar na palavra de nenhum membro único.

### Hot-Swap Cluster Playbook (v0.4.0 Pass 2C)

Troque um rig par no meio da sessão — falha de hardware, reclaim de spot, upgrade — sem perder cobertura de papel:

1. **Drene o que sai.** `POST /nodes` assinado com HMAC com `{"action":"remove","id":"rig-3060"}` (helper de assinatura: `scripts/invite.mjs`). O `selectNodeForRole()` re-pontua na hora — fallbacks dynamic cobrem o papel; etapas em andamento concluem ou são redirecionadas.
2. **Suba o substituto.** Inicie o runner dele e depois entre com um convite emitido: `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815` (handshake zk → register). O SSE `event: nodes` confirma em cada observador.
3. **Troca de identidade = rejeição TOFU.** Reutilizar um id conhecido com uma chave Ed25519 diferente falha no `POST /nodes` → `400 … Ed25519 key mismatch (TOFU pin)`. Verifique a nova fingerprint fora de banda e então `unpin(id)` via API do registro ou reinicie o runner para pins frescos — não existe rota HTTP de unpin por design.
4. **Verifique & prove.** `node scripts/doctor.mjs` + `GET /nodes?probe=0` assinado (papéis/slots, sem re-sondagem); `npm run audit:logs` verifica a trilha encadeada de todo register/remove/reject — registre o mac da cabeça fora da máquina (SECURITY.md).

---

## Receita 5 — Game Dev com IA + Worker de Áudio/SFX local & Servidor Co-op `$5`

**Ferramental vivo (v0.4.0) + blueprint v0.3.0.** Entregue um pequeno jogo co-op com o Squad: o código permanece modular, todo asset passa por um gate determinístico, e o único hardware alugado é um VPS de $5/mês hospedando partidas autoritativas.

### Vivo hoje: tune, bootstrap e o lint gate de Game Dev

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

O preset 🎮 **Game Dev** do popup (Pro → Hardware Auto-Configure) injeta as mesmas regras em `[!CONSTRAINTS]`: `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Scripts de entidades modulares (≤350 LOC cada)

A lógica do jogo vive um arquivo por entidade/sistema — `player.gd`, `enemy_spawner.gd`, `net_sync.gd` — cada um sob o teto global do repo de 350 LOC, então o Cartographer nunca sinaliza um monólito e todo replay do Saboteur permanece barato. Arquivos `.gd` do Godot são escaneados como tudo o mais.

### QA de frames pelo Observer + fuzzing pelo Saboteur

- **Observer** (`[!VISUAL_ASSERT]`): após cada etapa aceita ele captura frames e assevera invariantes — jogador no chão, sem clipping de parede, HUD desenhado, sem frames pretos. Uma asserção falha é um recibo redigido ≤180 tokens, igual a qualquer outro passo QA.
- **Saboteur** repete caos de input/física num sandbox `--network=none`: spam de teclas durante o load, picos de dt 10×, injeção de perda de pacotes na simulação de netcode. A degradação offline precisa ser *provada*, não suposta (o loop da Receita 3).

### Worker de Áudio/Asset + gate determinístico do Sentinel

Um nó dedicado de Audio/Asset renderiza SFX e faz o bake dos assets; o gate do Sentinel rejeita saída não determinística antes que ela entre no repo. As verificações são matemática pura — sem chamadas de modelo, entradas byte-estáveis:

- RMS dentro de −24…−6 dBFS por classe de clip (SFX mais alto que ambiente).
- LUFS-I dentro de ±1 LU do alvo do gênero; true-peak ≤ −1 dBTP.
- Duração dentro da spec ±5%; container + codec `.wav`/`.ogg` verificados.

Um re-render que desloque o RMS em 0,1 dB reprova no gate — o *gerador* é não determinístico. Corrija a seed, não o asset.

### Servidor co-op: VPS de $5/mês ou efêmero por partida

A única peça alugada é um servidor autoritativo **determinístico** leve (tick fixado, estado verificado por seed) num VPS classe droplet de $5/mês. Amigos entram via Tailscale ou porta direta; o servidor nunca guarda segredos — a semântica de Blind Receipt se aplica a todo nó em pool. Para jogo baseado em partidas, crie-o de forma efêmera e o desmonte quando o último jogador sair (estilo `idleShutdownMinutes`): cobra por hora, não por mês.
