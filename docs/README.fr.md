> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

[![Installer depuis le Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install%20v0.7.0-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/truncador/eelhghpociefkobcclgiaphbeopeaino)
[![Installer sur Firefox Add-ons](https://img.shields.io/badge/Firefox%20Add--ons-Install%20v0.7.0-FF7139?logo=firefoxbrowser&logoColor=white)](https://addons.mozilla.org/firefox/addon/truncador/)

<p align="center">
  <img src="../extension/icons/bracket-slice.svg" width="120" alt="Truncador slashed-T logo" />
</p>

# Truncador — Harnais d'agents IA déterministe & compresseur de contexte

**v0.6.2 :** cockpit `/deck` entièrement i18n en 10 langues, Notification Bay et pastilles Bridge & Runner — sur la base du noyau v0.6.0.

**v0.6.0** — compression de contexte local-first, redaction des secrets et gating QA pour les longues sessions de codage IA — désormais avec la **mémoire contrastive top-2**, l'export de cartridge signé Ed25519, un journal d'étapes crash-resume, le routage cloud multi-onglets, le Selector Doctor et le benchmarker `/arena`. Zéro dépendance npm à l'exécution : les modules intégrés de Node dans le runner, les Web APIs du navigateur dans l'extension, rien d'autre.

Truncador survit à la mort des fenêtres de contexte. Il compresse l'état projet roulant en checkpoints redigés, produit des handoffs en un clic entre un **Cloud Architect** (l'IA qui planifie votre travail) et un **Local Workhorse** (le modèle qui l'exécute), et fait passer chaque étape QA par un arbitre Sentinel local avant que quiconque ne puisse brûler un tour de plus avec un reçu d'échec.

Tout reste dans `chrome.storage.local` et sur `127.0.0.1`. Pas de serveurs, pas de télémétrie, pas de dépendances — même pas à la compilation. Disponible sur le **Chrome Web Store**, ou chargez le build du dépôt décompressé (voir *Vérifier & charger* ci-dessous).

## Le système nerveux en un coup d'œil

| Organe | Composant | Ce qu'il fait |
|---|---|---|
| 👀 **Yeux & Mains** | Observer (`content.js` + 📸 Snap Tab) · drivers du runner | Voit le DOM, recharge/clique/tape — auto-teste l'UI sans humain dans la boucle. |
| 👄 **Bouche & Oreilles** | Voice Co-Director (`[!SAY]` / `[!ASK_VOICE]`) | Le TTS local prononce à voix haute un texte redacté ; le STT écoute une réponse parlée. |
| 🧠 **Mémoire de travail** | Checkpoints, Deep Save, journal d'étapes crash-resume | État ≤180/≤1 200 tokens qui survit à la mort de la fenêtre de contexte *et* aux crashes de processus. |
| 📚 **Mémoire à long terme** | Archive Architect (leçons + `[!POTENTIAL_PATTERN]`), 👑 Grand Ledger | Leçons pondérées et ruptures contrastives, exportables en cartridges signés. |
| 🛡️ **Système immunitaire** | Antibodies auto-réparantes + gate Sentinel | Apprend de chaque reçu FAIL ; l'arbitre déterministe ne brûle jamais un troisième tour. |
| 🦴 **Colonne vertébrale & arc réflexe** | Colonne de budget de contexte (`context-budget.mjs`) + schémas de grammaire | `[!ENV_BUDGET]` dynamique, invariants pré-mortem, ancres d'objectif en U et passation de contexte frais gardent les longues exécutions sur les rails sans nounou humaine. |

## Nouveautés de la v0.6.0

- 📈 **Monotonic Capability Envelopes** — les budgets de rôle ne font que s'accroître en cours d'exécution ; une rétrogradation exige un `[!LESSON_OVERRIDE]` explicite, jamais une remise à zéro silencieuse.
- 🔁 **Stage Handoff sans fence** — `[!STAGE_HANDOFF]...[/STAGE_HANDOFF]` déplace du travail brut entre les étapes sans aucun échappement de fence ; `/deck` conserve un Raw Handoff Vault.
- 🛡️ **Output Guards + Contract Lock** — les guards Smart-Quote & Completeness stoppent les réponses tronquées ; `[!API_LOCK]` gèle un contrat d'API pour toute la session.
- 🧬 **Mémoire contrastive** — l'archive Architect est illimitée et distille des ruptures `{ antiPattern, fixPattern }` (recall top-2 sur FAIL du Sentinel), exportant les leçons vérifiées (`weight ≥ 0.65`) en packs de cartridge signés Ed25519.
- 📓 **Journal d'étapes crash-resume** — chaque étape est journalisée ; un runner mort reprend exactement là où il s'est arrêté, `[!LEASE]` intacts.
- 🗂️ **Routage cloud multi-onglets** — les slots cloud routent entre onglets avec rollover DOM automatique au plafond d'onglets ; le **Selector Doctor** répare en un clic les sélecteurs de harness cassés.
- 🏟️ **Benchmarker `/arena` + APIs Project & Doctor** — leaderboard nourri par UCB1 pour les runs en face-à-face ; `POST /project/scan` apparie les cartridges à votre stack, `POST /doctor/repair` applique des correctifs sûrs et `npm run invite --stream` ajoute un lien de salle StreamSync validé à chaque invitation.

*(Tout ce qui vient de v0.5.0 — PWA `/deck`, épingles TOFU, Quorum Gate, Cloud Rescue, `[!SHIFT_ROLE]`, chargement de cartridges, `npm run setup` — reste d'actualité ; voir le changelog ci-dessous.)*

## Nouveautés en v0.5.0

**Pass 2 — exécution déterministe et mise à l'échelle de la flotte :**

- 🧭 **Gate de quorum 2-of-2** (`runner/quorum-gate.mjs`) — le travail destructif exige le consensus Architect + Sentinel (PASS/FAIL/TIMEOUT) ; les motifs de chemins destructifs (`.truncador/`, secrets, auth) sont rejetés à sec pour auto-approbation.
- ☁️ **Rescue cloud progressif** — les étapes locales en échec eskalivent Tier 1 local → Tier 2 cloud (payloads redigés uniquement) → Tier 3 humain ; aucun retry silencieux.
- 🔀 **Mode de changement de rapports VRAM adaptatif** (`[!SHIFT_ROLE]`, `runner/shift-scheduler.mjs`) — hot-swap Workhorse ↔ Architect entre nœuds sous pression VRAM, avec ledger de session 0600, plafond de 2 400 tokens et circuit-breaker.
- 📦 **Skill Cartridge signée** (`runner/cartridge-loader.mjs`) — `truncador-pack.json` ne se charge qu'après vérification Ed25519 ; instructions non fiables neutralisées par `fence.js`, clés exécutables rejetées à sec.
- 🗺️ **Aucune fédération publique** — les nœuds ne sont découverts qu'entre pairs explicitement appairés (`npm run invite`, épingles TOFU dans `known-peers.json`) ; aucun registre public, aucun relais, aucun point d'exposition internet.
- 🛠️ **`npm run setup`** (`scripts/setup.mjs`) — tuneur matériel + check du stack en une commande : détection du tier GPU, plan llama-server, URL `/deck`.

**Pass 1 — cockpit et voix :**

- 🖥️ **PWA Cockpit Web** — workbench `GET /deck` installable : streams SSE en direct Sentinel PASS/FAIL + Antibody, tableau de propriété `[!LEASE]`, barre Time-Lapse glissable et tiroir StreamSync sandboxé (gate loopback, zéro secret).
- 🔐 **Épingles TOFU persistantes** — les clés Ed25519 des pairs survivent aux redémarrages via `~/.config/truncador/known-peers.json` (0600) ; rotation avec `invite.mjs --unpin`. Aucune route HTTP d'unpin, par conception.
- 🎙️ **Auto-ducking Discord** — le ducking opt-in baisse les sink-inputs média de 35 % pendant la voix Discord, avec remontée douce ; no-op sur Win/macOS.

## Nouveautés de v0.4.5

- 🎙️ **Co-Director vocal Cross-Reality** — les directives `[!SAY:]` / `[!ASK_VOICE:]` sont analysées dans les réponses de l'IA, redactées d'abord, puis prononcées via les Web Speech APIs du navigateur ; le runner expose des coutures signées `/audio/speak` + `/voice/note`.
- 👑 **Grand Ledger** — fusionneur hiérarchique de checkpoints : replie chaque checkpoint dans un arbre projet → épinglés-en-premier avec des roll-ups dédupliqués par projet.
- 🧬 **Mémoire immunitaire Antibody auto-réparante** — les signatures d'échec du Sentinel survivent aux redémarrages : ≥2 échecs suggèrent une réparation, ≥4 mettent l'étape en quarantaine avant qu'elle ne brûle plus de tokens.
- 🎰 **Routeur bandit UCB1** — routage de modèles autocaliibré sur un journal de télémétrie borné à 500 entrées.
- 🤝 **Baux de propriété de fichiers** (`[!LEASE]`) — baux d'équipe à portée limitée avec TTL de 15m ; une édition en conflit reçoit `409 LEASE_CONFLICT` au lieu d'un fichier écrasé.
- ⏱️ **Ledger Time-Lapse** — une relecture visuelle bornée de 200 images des verdicts PASS du Sentinel, pour regarder la file se réparer toute seule.

## Pourquoi la plupart des outils IA échouent sur les GPU grand public 8GB–16GB

Vous n'avez pas besoin d'une facture cloud ni d'une carte 24GB pour un workflow IA sérieux. Cette config est un **PC de bureau — AMD Ryzen 7 5800X3D + RTX 4070 Ti 12GB — avec un sidecar GTX 1080 8GB sur le maillage LAN/Tailscale** plus un **tier Cloud Architect gratuit** — et Truncador est ce qui fait fonctionner ce mélange : l'anonymisation stricte garde les secrets à la maison, les checkpoints redigés maintiennent les fenêtres de contexte en vie, et l'arbitre Sentinel local garde les petits modèles honnêtes. La 4070 Ti pilote le Workhorse, le sidecar 1080 prend le rôle de Verifier ; tout le reste ne quitte jamais votre propre réseau.

## La stack autonome à 6 rôles

Six contrats de rôle forment le cœur opérationnel — un *contrat de rôle* est un paquet de directives plus une obligation de vérification, pas un processus séparé. Un modèle physique peut porter plusieurs chapeaux au fil des tours ; le Sentinel jamais (c'est du code, pas un prompt). Appariements de modèles par classe de VRAM : [RECIPES.md](RECIPES.fr.md).

| # | Rôle | Travail | Config minimale | Recommandé |
|---|---|---|---|---|
| 1 | **Architect** | Directeur / Planificateur — décompose le travail, possède l'ordre de la file | Local `12GB` `Qwen4-35B-A3B` + SearXNG ou chat cloud gratuit | Frontier cloud `Gemini 2.5 Pro` / `Claude` / `GPT-5`, ou open-weight `70B–235B+` |
| 2 | **Scout** | Mappeur de repo & yeux AST/logs — cartographie le terrain avant toute édition | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` ou `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Exécuteur de code — une étape à la fois dans son budget | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Critique sécurité diff & deux axes `Severity × Intent` | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, ou quorum 2-of-2 |
| 5 | **Observer** | Nettoyage DOM navigateur & yeux visuels `📸 Snap Tab` | `0` VRAM — compteur heuristique dans `content.js` | `content.js` + classifieur local `1.5B–3B` / `Qwen-VL` |
| 6 | **Sentinel** | Gate déterministe & horloge autoritaire `ISO-8601` | `0` VRAM, `0` tokens LLM — pur code Node.js/extension | Pareil — le déterminisme est la fonctionnalité |

Chaque session s'ouvre avec le **handshake de préparation en 3 étapes** : auto-sonde projet/runtime par Scout → correspondance du pilote configuré automatiquement dans `truncador.qa.json` (Extension / Web / Desktop / CLI) → carte de consentement ciblé en un clic avec le 🛑 Kill Switch (`Alt+Shift+K`) armé. Spécification complète : [ARCHITECTURE.md](ARCHITECTURE.fr.md) §2.

### Carte d'interaction des 6 rôles

```mermaid
flowchart LR
  A["<b>Architect</b><br/><i>planification</i>"] -->|"[!STEP_CONFIG]"| S["<b>Scout</b><br/><i>yeux du code</i>"]
  S -->|"carte repo/AST"| W["<b>Workhorse</b><br/><i>exécution</i>"]
  W -->|"diff"| V["<b>Verifier</b><br/><i>QA deux axes</i>"]
  V -->|"verdicts"| G["<b>Sentinel</b><br/><i>gate déterministe · barrière DAG X/X</i>"]
  G -->|"reçus PASS / FAIL ≤180 tok"| A
  O["<b>Observer</b><br/><i>carte DOM + 📸 Snap Tab</i>"] -->|"UI diff"| G
  H["<b>Hands</b><br/><i>pilotes branchables reload / click / type</i>"] -->|"état DOM"| O
  W -.->|"étapes UI"| H
  H -.->|"Gate Soft-Skip → [!TEST_WALKTHROUGH]"| G
```

### Mains + yeux : auto-test UI automatique

L'**Observer** est les yeux (carte DOM dans `content.js` + capture visuelle `📸 Snap Tab` — zéro VRAM au minimum) ; **truncador-runner** est les mains (pilotes reload/click/type enfichables). Ensemble, ils permettent à l'Architect et au Workhorse de vérifier les builds UI sans humain dans la boucle :

1. **Boucle d'auto-test** — le Workhorse patche un panneau ; l'Observer nettoie le DOM avant/après pendant que le runner recharge, parcourt le flux aux clics et capture les erreurs console. Sentinel compare les deux cartes DOM + snapshots ; les deux axes propres → PASS, la file avance automatiquement.
2. **Soft-Skip Gate** — un refactoring fait apparaître une modale inattendue qui bloque le sélecteur du harness : une erreur UI *imprévue* du harness, pas une panne produit. L'étape est marquée SKIPPED (aucun tour brûlé, aucune escalade) et ajoutée à une checklist finale `[!TEST_WALKTHROUGH]` pour les yeux humains au moment du walkthrough.

## Les quatre actions clés (Simple mode)

Le Simple mode est un seul écran : **Target AI**, **Checkpoint Depth**, **Project Scratchpad** et les boutons de handoff. Les quatre workflows qui comptent vivent dans Pro mode à un onglet de distance, mais sont toujours à un clic du Simple :

| Action | Où elle vit | Ce qu'elle fait |
|---|---|---|
| **Auto-Configure** | Pro → Presets → Hardware Auto-Configure | Choisit un budget GPU (RTX 4070 Ti = 4,096 tok / Pascal 6GB = 1,800 tok / Custom), écrit `[!CONSTRAINTS]` et arme le budget du chunker. `[!AUTO_DECIDE]` laisse l'IA choisir la découpe à la place. |
| **Compact Send** | Pro → Checkpoints | Copie un checkpoint redigé ≤180 tokens — le handoff chirurgical quand la fenêtre est presque pleine. |
| **Deep Save** | Pro → Checkpoints | Schéma Deep Save structuré complet (≤1,200 tokens, redigé) : fichiers modifiés, dernière commande, diff non commité, statut des tests, étape suivante. |
| **Chunk & Send** | Pro → Bridge / chunker | Découpe les payloads hors budget en morceaux `[CHUNK i/N]` étiquetés — `manual` (étape par étape) ou `auto` (envois séquencés avec délai + hook d'annulation kill-switch). |

## Aide-mémoire

### Directives de fil (toujours en anglais, quelle que soit la langue de l'UI)

| Directive | But |
|---|---|
| `[!STEP_CONFIG]` | Config d'étape à 3 axes : profondeur de contexte, budget de sortie, accès outils — avec verrous d'axe indépendants et validation par énumération fermée. |
| `[!CRITIQUE: stance=...]` | Critique co-design : Supportive Hardening / Balanced Critic / Devil's Advocate attaché à chaque handoff. |
| `[!ROADMAP]` | Prompt Roadmap Architect — demande à l'IA d'étendre, pas seulement de réparer. |
| `[!CADENCE:]` | Carte de style de travail (≤90 tokens) : rythme, longueur des tours, cadence des check-ins. |
| `[!STATELESS]` | Force une relecture depuis zéro ; aucune dépendance au contenu de fichiers mémorisé. |
| `[!CONSTRAINTS]` | Bornes dures : budget de tokens, plafond matériel, actions interdites — plus `style=extract_not_golf` à chaque handoff (code vertical propre ; pas de one-liners golfés). |
| `[!AUTO_DECIDE]` | Délègue la décision de découpe à l'IA (avec la puce `⚡ Pick Recommended`). |
| `[!THINKING]` | Curseur d'effort de raisonnement : `off / low / med / high / auto`. Énumération fermée — les niveaux inconnus sont rejetés, jamais devinés. |
| `[!CHECKPOINT]` | Marque une frontière d'état reprenable dans le flux. |
| `[!SAY:]` | Co-Director vocal : prononce à voix haute le texte inclus via TTS local — redacté avant d'atteindre tout haut-parleur. |
| `[!ASK_VOICE:]` | Pose une question et écoute une réponse parlée via STT local (one-shot). |
| `[!LEASE: files="src/*"]` | Bail multiplayer de propriété de fichiers — deux coéquipiers ne peuvent jamais éditer la même portée à la fois (`409 LEASE_CONFLICT`). |

Le préfixe de commande est configurable : `[!` canonique, `::` et `@trunc:` acceptés.

### Redaction par niveaux (`redactor.js`)

- Niveau **local** (défaut) : clés OpenAI/GitHub/Google, tokens `Bearer`, blocs PEM, assignations `api_key=`, chemins home — masqués avant sauvegarde ou export.
- Niveau **cloud** : ajoute les PII et identifiants réseau (emails, hôtes `.internal` / `.lan` / `.corp`) pour tout ce qui quitte la machine.

### Presets matériels

| Preset | Budget | Cas d'usage |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Workhorse local 12GB + architecte cloud frontier. |
| Pascal 6GB | 1,800 tokens | Vieux GPU ; force une compaction agressive. |
| 🎮 Game Dev | 4,096 tokens | Godot/Unity/Bevy — injecte GC `gamedev=strict` + règles de modularité dans `[!CONSTRAINTS]`. |
| Custom… | 256+ (pas de 256) | N'importe quelle config ; alimente le chunker directement. |

### Outils de session

- **📸 Snap Tab** — capture l'onglet actif en un seul étape sous forme de brouillon de checkpoint.
- **Project Pills** — ciblage des checkpoints par projet avec tri (Newest / Project A-Z / Pinned) ; jusqu'à 500 checkpoints, tous redigés.
- **🛑 Kill Switch** (`Alt+Shift+K`) — arrête la livraison auto des chunks et bascule le `TRUNCADOR_KILL` du runner (SIGKILL à chaque groupe de processus suivi).
- **🤖 Auto-AI Orchestrator** — toggle de pont popup qui capture votre dernier Deep Save, lance une session épinglée au cwd sur le runner, la pilote avec des commandes slash (`/new`, `/compact`, `/undo`, `/status`), et réconcilie l'état avant/après quand vous arrêtez ou appuyez sur **Revert & Stop Now**.
- **Top Docked AI Override HUD** — bannière persistante (jamais une modale) lorsqu'un handoff IA écrase les valeurs par défaut enregistrées. Capture votre référence, protège les axes verrouillés de l'écrasement, revient automatiquement en arrière à la fin ou après un crash-reopen, et récupère l'état de override orphelin au prochain lancement.

### Démon d'orchestration local

`runner/truncador-runner.mjs` se lie **uniquement à 127.0.0.1** (port 4815) :

- HMAC-SHA256 `X-Truncador-Sig` sur `${ts}.${method}.${path}.${body}` avec une fenêtre de replay ≤60s et comparaison `timingSafeEqual`.
- `audit.jsonl` en append-only (rotation à 5 MB ; 50 derniers événements en RAM).
- Mutex FIFO sérialisé, dispatch idempotent via `idempotencyKey`, watchdog de blocage de tokens 20s, nettoyage des groupes de processus sur kill/shutdown.
- **Sentinel gate** (`sentinel-gate.mjs`) : Verifier → Sentinel → Architect par étape QA. Les échecs produisent un reçu FAIL chirurgical ≤180 tokens, redigé via TruncadorRedactor. Le même `stepId+diffSignature` échouant deux fois de suite déclenche l'**Escalade 2-Turn** : le run s'arrête avec `ESCALATION_REQUIRED` au lieu de brûler un troisième tour.

### Cluster de nœuds (v0.3.0-dev)

`runner/node-registry.mjs` transforme une machine en vue de flotte : les pairs viennent de `TRUNCADOR_NODES` (tableau JSON ou URLs séparées par des virgules) ou de `~/.config/truncador/nodes.json`, et chaque nœud est sondé en direct (`GET /health` + `/props` de llama-server → modèle GPU, VRAM MiB, slots libres/totaux).

- **`GET /nodes` / `POST /nodes`** (enregistrement · heartbeat · suppression) vivent sur le runner et sont signés HMAC comme tous les autres endpoints ; les changements sont diffusés en SSE (`event: nodes`).
- **Routage des rôles 🔒 Locked / 🔄 Dynamic** : `selectNodeForRole()` est déterministe — les experts verrouillés priment sur les replis dynamiques, les égalités se tranchent par slots libres puis par id. Le panneau **Node Cluster** du popup (`extension/popup-nodes.js`, Pro → Bridge) bascule un nœud entre les deux modes en un clic.
- **Sandbox Saboteur** (`runner/sandbox-runner.mjs`) : des lots de tests bornés s'exécutent dans des conteneurs Podman rootless jetables (repli Docker) — dépôt monté en lecture seule, staging tmpfs, `--network=none --memory=512m --cpus=1`, plafond ≤30s. Pas de runtime → `sandbox_unavailable` ; jamais de repli vers un hôte sans sandbox.
- **Sonde visuelle de l'Observer** (`runner/observer-probe.mjs`) : une capture (≤4 MB) devient un verdict `{pass, summary, issues[]}` de ≤180 tokens, routé vers les nœuds déclarant le rôle `observer`.
- **`node scripts/doctor.mjs`** — vérification ✅/⚠️/❌ de la pile en un geste (runner, slots libres de llama-server, GPU, sandbox prête, timeouts des fournisseurs), ~1,5s ; **`npm run bump -- <semver>`** fait avancer les cinq fichiers de version d'un coup, et l'audit revérifie cette synchronie à chaque release.

### Flotte indie décentralisée

Pas de serveur central, pas de comptes, pas d'intermédiaire cloud — un « studio » n'est que les machines de vos amis rejoignant le registre de l'hôte avec un token d'invitation :

```mermaid
flowchart LR
  subgraph Host["<b>Vous (rig hôte)</b>"]
    H1["<b>Architect + Sentinel</b><br/><i>registre /nodes · audit chaîné par hashes</i>"]
  end
  subgraph Peers["<b>Rigs pairs (sur invitation)</b>"]
    P1["<b>Workhorse</b> <i>(LLM local 12 Go)</i><br/><b>Verifier · Observer · Scout</b> <i>(GPU de réserve)</i>"]
  end
  Host <-->|"handshake ZK · POST /nodes signé HMAC<br/><i>événements SSE · Ed25519 épinglé TOFU · chaîne infalsifiable</i>"| Peers
```

Manuel de hot-swap (échanger les machines d'amis en milieu de session sans perdre les overrides de rôle) : [RECIPES.md](RECIPES.fr.md) § Hot-Swap Cluster.

### Durcissement et preuves anti-altération (v0.4.0 Pass 2C)

- **Journal d'audit à chaîne HMAC** (`runner/audit-chain.mjs`) — chaque ligne de `audit.jsonl` porte `{ chain: { prev, mac } }` ; éditer, supprimer, copier ou réordonner une ligne casse la chaîne, et `npm run audit:logs` signale le premier fichier corrompu + numéro de ligne. Signé avec une clé dédiée stable 0600 (pas la clé éphémère du runner) ; les troncatures de queue sont détectées par comparaison au mac d'en-tête enregistré externement. Sémantique complète + limites : [SECURITY.md](SECURITY.fr.md).
- **Durcissement du registre de nœuds** — les corps de réponse des sondes sont lus en streaming avec un plafond dur de 256 KB (`readCappedJson`) ; les payloads d'échappement ANSI dans id/url/label/gpu fournis par le pair sont supprimés avant normalisation ; l'**épinglage TOFU de clé Ed25519** refuse les ré-enregistrements qui échangent la clé publique d'un nœud déjà épinglé (`POST /nodes` répond `400`).
- **CSP du manifeste + gates 9–10 de l'audit** — les pages de l'extension reçoivent une CSP `'self'` par défaut (pas d'`unsafe-inline`/`unsafe-eval`, `connect-src` en boucle locale) ; les host permissions requises doivent être des sites exacts ; les jokers ne sont autorisés que sous `optional_host_permissions`. Les deux sont imposés par `npm run audit` à chaque release.
- **Suite de fuzzing adversarial** (`tests/fuzz-hardening.test.js`) — 500 itérations déterministes : payloads d'événements à pollution de prototype, opérations de falsification de chaîne (inversion de bits / suppression / copie / réordonnancement / ordures insérées), débordements du corps des sondes, injection ANSI et séquences d'échange de clés TOFU.

### Game Dev et pooling de calcul communautaire (v0.4.0)

- **`node scripts/tune.mjs`** (`npm run tune`) — lit `nvidia-smi`, mappe la VRAM vers un tier (scout / workhorse / architect), imprime la commande `llama-server` exacte pour votre carte, et avec `--bench` mesure de vrais tok/s de décodage contre un serveur en marche. Convivial au slot unique : planifie pour `total_slots = 1`.
- **`node scripts/invite.mjs`** (`npm run invite`) — frappe un token d'invitation base64url (URL de l'hôte, id du nœud, paire ZK neuve, clé du runner, expiration). Votre ami exécute la ligne unique imprimée ; le flux de join est zk-challenge → sign → verify → enregistrement via `POST /nodes`. Les tokens expirés ou altérés résolvent vers null.
- **`POST /project/init`** (`runner/project-init.mjs`) — amorce un répertoire de projet sans git : détection automatique du moteur (godot/unity/unreal/bevy/web), `.gitignore` adapté au moteur, gabarit GDD et branche `truncador-ai` quand git existe. N'écrase jamais les fichiers existants.
- **Gate de lint Game Dev** (`runner/gamedev-gate.mjs`, aussi via `POST /gamedev/check`) — vérifications statiques : modularité (scripts >350 LOC), fichiers `.meta` orphelins, références `res://` non résolues et jitter GC dans les boucles chaudes (`new`/`GetComponent`/`GameObject.Find`/`load(`/`Instantiate` à l'intérieur de `_process`, `Update(`, `tick()`…). Mêmes règles que le preset 🎮 injecte dans `[!CONSTRAINTS]`.

## Vitesse vs rigueur — choisissez votre curseur

| Curseur | Rigoureux (défaut) | Prototypage rapide |
|---|---|---|
| Plafond fichier | ≤350 LOC par fichier, appliqué par `scripts/audit.mjs` | Relâchez le plafond localement pour un spike ; ré-auditez avant la fusion |
| Chemin QA | Sentinel gate à chaque étape : plus lent, mais les reçus restent propres et l'escalade est automatique | `[!THINKING: off]` + `node --test tests/` manuel une fois à la fin |
| Handoffs | Compact Send ≤180 tok, schéma Deep Save, redaction des deux niveaux | Aperçu du payload brut, collez-y allez |

La règle empirique : **la rigueur se paie dès qu'une session s'étale sur deux fenêtres de contexte.** En dessous de ce seuil, livrez vite ; au-dessus, laissez le Sentinel gate et la discipline des checkpoints se souvenir à votre place.

## Vérifier & charger (copier-coller)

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
npm run setup                     # v0.5.0: tuner + doctor combo — one command to a ready stack

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Vision d'évolution (feuille de route évolutive)

- **v0.2.3-dev** — Away Mode : adaptateurs stdin verrouillés au cwd, Auto-KV Reset, Diff-Hash Loop Breaker, commits WIP atomiques, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, approbations msmtp/webhook.
- **v0.3.0-dev** — Registre de cluster multi-nœuds avec routage des rôles 🔒 Locked / 🔄 Dynamic et le panneau Node Cluster du popup ; sandbox Saboteur rootless `--network=none` ; sonde visuelle de l'Observer ; `doctor.mjs` + `bump-version.mjs`.
- **v0.3.1** — Pied d'attribution dans le popup (auteur + liens open source), bascule pause/reprise Alt+Shift+K en secours dans le content script et le popup, et commande presse-papiers ▶ Start Runner corrigée.
- **v0.4.0** — Tuneur matériel (`tune.mjs`), tokens d'invitation de calcul entre amis avec handshake ZK de join (`invite.mjs`), initialiseur de projet sans git (`POST /project/init`), preset Game Dev + gate de lint Scene/Meta/GC (`gamedev-gate.mjs`), et durcissement Pass 2C : journal d'audit à chaîne de hash, épinglage TOFU des nœuds, limites de sondes, gates CSP du manifeste.
- **v0.4.5** — Co-Director vocal Cross-Reality (`[!SAY:]` / `[!ASK_VOICE:]`), 👑 Grand Ledger, mémoire immunitaire Antibody auto-réparante, routeur bandit UCB1, baux de propriété de fichiers (`[!LEASE]`) et ledger Time-Lapse — tous les modules implémentés et testés.
- **v0.5.0** — Pass 1 : PWA cockpit web (`/deck` avec streams SSE en direct + Time-Lapse), épingles TOFU persistantes, auto-ducking Discord. Pass 2 : gate de quorum 2-of-2, rescue cloud progressif, mode de shift VRAM adaptatif (`[!SHIFT_ROLE]`), Skill Cartridges signées, `npm run setup`. Ensuite : squads — fédération hiérarchique de 4–6 nœuds, promotion/rééquilibrage des rôles, `[!RACE: n=2]` conditionnel, `DRAINING_NODE` ⏸ Finish & Leave avec ETA de compte à rebours en direct.
- **v0.6.0** *(actuelle)* — Monotonic Capability Envelopes, `[!STAGE_HANDOFF]` sans fence + Raw Handoff Vault, output guards + `[!API_LOCK]`, archive Architect illimitée avec distillation contrastive top-2 & export de cartridge signé Ed25519, journal d'étapes crash-resume, routage cloud multi-onglets, Selector Doctor, benchmarker `/arena`, `/project/scan` + `/doctor/repair`, `invite --stream`. Ensuite : failover Shadow Architect (invitations signées `#shadow=`), signaling P2P $0, reçus ZK 2-of-2.

Design complet : [ARCHITECTURE.md](ARCHITECTURE.fr.md) · Configurations pratiques :
[RECIPES.md](RECIPES.fr.md)

## Contraintes (non négociables)

- Chaque fichier ≤350 LOC — appliqué par `node scripts/audit.mjs`, y compris cette doc. Formatage vertical propre ; pas de one-liners golfés.
- Zéro sink HTML dynamique (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) dans les sources JS. Le DOM est construit avec `createElement` + `textContent`.
- Zéro dépendance npm à l'exécution, extension comme runner.
