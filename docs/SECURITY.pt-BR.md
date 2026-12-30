> 🌐 [English](../SECURITY.md) · [README](README.pt-BR.md)

# Truncador — Modelo de Segurança (v0.6.0)

Truncador é uma extensão de navegador local-first e zero-dependência para compressão de contexto de IA, mais um daemon runner local opcional e cluster multi-nó. Este documento é o resumo pronto para audit da sua postura de segurança.

## Mapa de defesa em 12 camadas (v0.6.0)

Quatro zonas de confiança, doze camadas — se uma camada individual for comprometida, as defesas seguintes sobrevivem:

| Zona de confiança | Camadas |
| --- | --- |
| 🟢 **Zona 1 — Navegador** (páginas da extensão & content scripts) | **L1** allowlist estrita de hosts de página + origens arbitrárias apenas por clique · **L2** zero sinks HTML dinâmicos + CSP `'self'`, sem inline/eval · **L3** redatores multicamada — segredos *removidos* antes de armazenamento, área de transferência & exportação |
| 🔵 **Zona 2 — Daemon loopback** (`127.0.0.1:4815`) | **L4** bind loopback + gate de cabeçalho Host (`403 HOST_REJECTED`) · **L5** assinaturas de requisição HMAC-SHA256, janela de replay ≤60 s, `timingSafeEqual` · **L6** log de auditoria append-only com cadeia de hash (manipulação *comprovável*) |
| 🟣 **Zona 3 — Mesh de frota** (pares LAN / Tailscale) | **L7** pins TOFU de chaves Ed25519, persistentes em `known-peers.json` 0600 · **L8** limite de corpo de sonda 256 KB + striping ANSI dos metadados de par · **L9** sandbox Saboteur rootless: `--network=none`, repo somente leitura, 512 MB / 1 CPU / 30 s |
| 🟠 **Zona 4 — Execution Gateway** (v0.5.0 → v0.6.0) | **L10** gate de quórum 2-of-2: caminhos destrutivos (`.truncador/`, segredos, auth) nunca auto-aprovados · **L11** Skill Cartridges assinadas: verificação Ed25519, `fence.js` neutraliza instruções não confiáveis, chaves executáveis rejeitadas a seco · **L12** diretório opt-in somente-metadados, heartbeats assinados Ed25519, endpoints https/loopback apenas |

Invariantes transversais: zero dependências npm em runtime (somente módulos nativos do Node), releases com hash determinístico (`SHA256SUMS.txt`), `shell: false` em cada spawn — as portas 1–10 são exigidas a cada release via `npm run audit`.

## Modelo de ameaça — extensão

| Ameaça | Mitigação |
| --- | --- |
| Extensão lê sites arbitrários | Allowlist estrita de sites de IA em `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) mais `activeTab`. Qualquer outra coisa requer uma concessão explícita por origem via `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) e o fluxo click-to-grant "Enable on Current Site". |
| Segredos vazam para armazenamento / área de transferência / exportações | `redactor.js` limpa chaves de API, tokens Bearer/JWT, blocos de chave privada SSH & PGP, atribuições genéricas de segredo e nomes de usuário do diretório home (`/home/<user>` → `/home/Guest`) **antes** de qualquer coisa ser persistida em `chrome.storage.local`, copiada para a área de transferência ou exportada. Toda redação retorna `{ redactedText, redactionCount, matchedRules }` para que o inspetor *Preview Raw Payload* mostre estatísticas exatas. |
| DOM XSS via HTML injetado | Política zero-`innerHTML`: toda UI dinâmica (popup e content script) é construída exclusivamente com `document.createElement` + `textContent`. Isso também mantém páginas com CSP de Trusted Types (ex.: Gemini) de bloquear a injeção. Nenhum `outerHTML`, nenhum `insertAdjacentHTML` em qualquer lugar de `extension/`. |
| Corrupção de prompt/checkpoint por cercas de código aninhadas | `protocol.js#wrapSafeMarkdownFence` computa a sequência de crases mais longa no payload e a envolve numa cerca um tick mais longa (`maxRun + 1`, mínimo 3), para que blocos ```` aninhados nunca quebrem as bolhas de cópia de checkpoint. |
| Supply-chain / release adulterado | Builds são scripts sem dependências; releases são empacotados deterministicamente e todo artefato é hasheado em `dist-releases/SHA256SUMS.txt` (SHA-256) para verificação. |
| Exfiltração de dados | A extensão não faz chamadas de rede próprias. Todo o estado vive em `chrome.storage.local` / `sessionStorage`; backups são apenas downloads de arquivo iniciados pelo usuário. |

## Modelo de ameaça — runner & cluster de nós (v0.3.0 → v0.4.0 Pass 2C)

O runner local opcional (`runner/truncador-runner.mjs`, padrão `127.0.0.1:4815`) expõe o log de audit, o registro de nós e as rotas de sessão. Ele é endurecido como se toda requisição fosse hostil:

| Ameaça | Mitigação |
| --- | --- |
| Acesso LAN / drive-by ao daemon | Vínculo em loopback por padrão mais um gate de allowlist do Host-header — qualquer outra coisa recebe `403 HOST_REJECTED` (auditado). Requisições travadas estilo Slowloris morrem num teto de timeout ocioso. |
| Requisições não assinadas ou repetidas (replay) | Toda rota não-GET requer `X-Truncador-Sig`: HMAC-SHA256 sobre timestamp + método + path + corpo, com chave de um segredo persistente 0600 (`~/.config/truncador/runner.secret`, renovado apenas via `--rotate-secret`) distribuído fora de banda (handshake de convite). Timestamps fora de uma janela ≤60 s são rejeitados; a comparação é `timingSafeEqual`. Falhas retornam `401 BAD_SIGNATURE` e são auditadas. |
| Respostas de sondagem de pares forjadas / acima do tamanho | `node-registry.mjs` transmite corpos de sondagem via `readCappedJson` com teto rígido de 256 KB (`MAX_PROBE_BODY_BYTES`) — um corpo JSON ilimitado ou hostil aborta a sondagem (o nó degrada graciosamente, permanecendo online) em vez de esgotar memória. |
| Injeção de escape de terminal via metadados do nó | Strings `id`, `url`, `label` e `gpu` fornecidas pelo par passam por `stripAnsi()` (remoção CSI/OSC/ESC-solto, ponto fixo) antes da normalização, para que payloads ANSI nunca ressurjam na saída de `/nodes` ou em logs de terminal. |
| Troca de identidade do nó (re-registro MITM) | **TOFU key pinning** Ed25519: o primeiro `publicKey` visto para um id (88 caracteres hex = SPKI DER) é fixado; um upsert posterior com chave diferente lança erro e aparece como `400` no `POST /nodes`. Desde v0.5.0 os pins são persistentes em `~/.config/truncador/known-peers.json` (0600, sobrescrevível via `TRUNCADOR_KNOWN_PEERS_PATH`), de modo que reinícios não lavam mais a troca de chaves; a remoção é uma operação de ops (`invite.mjs --unpin <nodeId>`, após verificação de fingerprint fora de banda) — **sem rota HTTP de unpin**, por design. |
| Adulteração do log de audit (editar / deletar / duplicar / reordenar) | Toda linha de audit é encadeada por hash HMAC: `{ chain: { prev, mac } }` onde `mac = HMAC-SHA256(auditKey, prev + "." + body)` (`runner/audit-chain.mjs`). A verificação segue uma geração de rotação e reporta a primeira linha quebrada. Veja as limitações abaixo — isto é *evidência* de adulteração, não prevenção. |
| Confusão de arquivo de chave | A chave da cadeia é um segredo estável dedicado (padrão `runner/audit/audit.key`, modo 0600, gitignored; a env `TRUNCADOR_AUDIT_KEY` vence) — deliberadamente **não** o segredo do runner, que pode ser rotacionado (`--rotate-secret`) e por isso não pode ancorar uma cadeia. Um arquivo de chave existente corrompido falha fechado em vez de iniciar silenciosamente uma nova cadeia. |

### Semântica da cadeia de audit (seja preciso sobre o que ela prova)

- **Estrito**: vinculação interna `prev`/`mac`. Editar, deletar, duplicar, reordenar ou inserir qualquer linha quebra a cadeia e a verificação reporta o arquivo + linha + motivo exatos. A cadeia avança somente após uma escrita durável, então um append falho nunca deixa lacuna.
- **Gênese suave**: a rotação sobrescreve `<name>.1.jsonl`, então após duas rotações a cabeça sobrevivente legitimamente continua uma história perdida. Isso é indistinguível de um arquivo arquivado deletado e reporta `fromGenesis:false` (WARN da CLI) em vez de falhar. Arquive `runner/audit/` para restaurar cobertura gênese completa.
- **Nota de upgrade**: um `audit.jsonl` legado sem cadeia (pré-v0.4.0) falha na verificação quando o encadeamento é ligado — delete-o ou rotacione-o uma vez no upgrade.

## Adendo v0.5.0 — quórum, modo shift, cartridges, diretório

- **Gate de quórum 2-of-2** (`runner/quorum-gate.mjs`): trabalho destrutivo exige consenso Architect + Sentinel (PASS/FAIL/TIMEOUT); padrões de caminho destrutivo (`.truncador/`, segredos, auth) são rejeitados a seco para auto-aprovação.
- **Resgate cloud progressivo**: passos locais com falha eskalam Tier 1 local → Tier 2 nuvem (apenas payloads redigidos) → Tier 3 humano; nunca retry silencioso.
- **Modo de shift VRAM adaptativo** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`): hot-swap Workhorse ↔ Architect entre nós sob pressão de VRAM; ledger de sessão 0600, teto de 2.400 tokens e circuit breaker incluídos.
- **Skill Cartridges assinadas** (`runner/cartridge-loader.mjs`): `truncador-pack.json` só carrega após verificação Ed25519; instruções não confiáveis neutralizadas pelo `fence.js`, chaves executáveis rejeitadas a seco.
- **Pins TOFU persistentes + auto-ducking do Discord + cockpit Web**: `known-peers.json` (0600) sobrevive a reinícios; volumes de mídia abaixam automaticamente durante a voz; o cockpit `/deck` somente leitura tem gate loopback e zero segredos.

## Adendo v0.4.5 — voz, leases & memória imune

- **Redação do Voice Co-Director**: utterances de `[!SAY:]` / `[!ASK_VOICE:]` passam pelo redator antes da síntese; segredos brutos nunca alcançam um altifalante ou a costura assinada `/audio/speak` (protegida por HMAC como toda rota não-GET).
- **Leases de posse de arquivo** (`runner/lease-manager.mjs`) transformam edições concorrentes num `409 LEASE_CONFLICT` explícito em vez de sobrescrita silenciosa; com TTL limitado (padrão 15m, máx 60m) para que um colega morto nunca trave um escopo para sempre.
- **A quarentena de anticorpos é fail-closed**: uma etapa que acumula ≥4 assinaturas de falha é colocada em quarentena antes de poder queimar mais tokens ou reexpor conteúdo redigido.

## Gates de manifest & empacotamento (`scripts/audit.mjs`, rodado via `npm run audit`)

Dez gates automatizados impõem as restrições duras; os relevantes para segurança:

- **Gate 2** — zero sinks de HTML dinâmico (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) em extension/, runner/ e scripts/.
- **Gate 8** — sem saídas de escape para shell: zero opções `shell: true` de spawn e zero sinks diretos de exec de child-process em qualquer lugar de runner/ ou scripts/.
- **Gate 9** — o CSP do manifest existe sob `content_security_policy.extension_pages` com padrões `'self'`, sem `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`, e um `connect-src` que mantém o runner loopback acessível (`127.0.0.1` + `localhost`).
- **Gate 10** — os `host_permissions` obrigatórios devem ser sites exatos; curingas de parte do host (`<all_urls>`, scheme://host-star) só são permitidos sob `optional_host_permissions`.

## Invariantes (impostos por revisão + testes)

1. **Nenhum sink de HTML dinâmico.** Um grep por `innerHTML`, `outerHTML`, `insertAdjacentHTML` dentro de `extension/` deve retornar nada.
2. **Redigir antes de persistir/exibir.** Toda escrita em armazenamento, escrita na área de transferência, exportação de backup e preview de payload passa por `TruncadorRedactor`.
3. **Segredos brutos nunca são logados.** Nenhum `console.log` de payloads do usuário; apenas contagens e nomes de regras podem ser logados.
4. **Empacotamento determinístico.** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` produzem conjuntos de arquivos idênticos e escrevem `SHA256SUMS.txt`.
5. **Zero dependências npm em runtime.** Somente built-ins do Node.js (`crypto`, `fs`, `path`, `http`) no repo inteiro.

## Fluxo de dados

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

- `popup` ↔ `background`: configurações, alarmes de snooze, requisições de checkpoint.
- `background` ↔ `content`: mensagens capture/checkpoint/insert-prompt; o content script só roda em origens da allowlist.
- `protocol.js` define as tags canônicas de fio (`[!FOCUS:]`, `[!CHECKPOINT]`, …) que são **sempre em inglês** independentemente do idioma da UI; `i18n.js` localiza apenas rótulos voltados ao usuário.

## Addendum v0.6.0 — memória do Architect & exportação de cartridge

- **Exportação contrastiva assinada de cartridge** (`POST /architect/cartridge/export`): apenas lições com `weight >= 0.65` são elegíveis, e todo padrão exportado passa pelo redator multicamada *antes* da assinatura — segredos nunca podem viajar num pack. A chave privada Ed25519 vem de `TRUNCADOR_CARTRIDGE_PRIVKEY` (PEM ou seed base64); se não estiver definida, a rota gera um par de chaves efêmero e retorna apenas a metade pública. A exportação é fail-closed: um arquivo sem lições verificadas responde `424 NO_VERIFIED_LESSONS` em vez de expedir um pack quase vazio.
- **Privacidade do arquivo do Architect**: o arquivo JSONL vive em `~/.config/truncador/architect-archive.jsonl` com modo `0600` e nunca sai da máquina exceto pela exportação verificada acima; capturas `[!POTENTIAL_PATTERN]` armazenam pares anti/padrão-de-correção redigidos, não transcrições brutas.
- **O step journal de crash-resume** é igualmente somente-local (daemon loopback), então um crash em meiado de sessão faz replay sem nenhum estado cruzar a rede.

## Limitações conhecidas (lista honesta)

1. **Truncamento de cauda é indetectável sem uma âncora externa.** Um atacante com acesso de escrita pode descartar as últimas linhas e não carimbar nada — a cadeia ainda verifica até a nova cauda. `npm run audit:logs` imprime o mac da cabeça; registre-o fora da máquina (ou publique `audit.jsonl` somente leitura / fora do host) para detectar truncamento.
2. **A chave da cadeia vive no mesmo host que o log.** Um atacante em nível de root pode ler ambos e re-assinar uma história forjada. A cadeia eleva a barra para adulteração casual e fornece evidência forense; não é um sistema de atestação remota.
3. **Pins TOFU compartilham o domínio de confiança do host.** Desde v0.5.0 os pins persistem entre reinícios, mas o arquivo de pins vive na mesma máquina: um atacante de nível root pode lê-lo e substituí-lo. Combine com verificações de fingerprint fora de banda para frotas de alta confiança.
4. **Logs legados falham uma vez.** Ao fazer upgrade de pré-v0.4.0: delete ou rotacione o `audit.jsonl` existente sem cadeia antes de confiar nos resultados da verificação.

## Reportar uma vulnerabilidade

Não abra **nenhuma** issue pública para problemas de segurança. Reporte por um destes canais:

- ✉️ E-mail para **marijuanjii@gmail.com** (preferido — PGP sob solicitação), ou
- 🐙 GitHub **Private Vulnerability Reporting** na aba Security do repositório.

Inclua passos de reprodução, versão afetada (rodapé do popup ou `package.json`) e uma avaliação de impacto. Confirmação esperada em até 72 h; correções chegam gateadas por auditoria com o próximo patch — com crédito, a menos que você prefira anonimato.
