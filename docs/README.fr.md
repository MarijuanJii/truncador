> 🌐 [English](../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Español](README.es.md) · [Русский](README.ru.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português (Brasil)](README.pt-BR.md)

<p align="center">
  <img src="../extension/icons/triad.svg" width="120" alt="Truncador triad icon" />
</p>

# Truncador — Orchestrateur de workflow IA autonome & compresseur de contexte

**v0.2.3-dev** — compression de contexte local-first, redaction des secrets et gating QA pour les longues sessions de codage IA. Zéro dépendance npm à l'exécution : les modules intégrés de Node dans le runner, les Web APIs du navigateur dans l'extension, rien d'autre.

Truncador survit à la mort des fenêtres de contexte. Il compresse l'état projet roulant en checkpoints redigés, produit des handoffs en un clic entre un **Cloud Architect** (l'IA qui planifie votre travail) et un **Local Workhorse** (le modèle qui l'exécute), et fait passer chaque étape QA par un arbitre Sentinel local avant que quiconque ne puisse brûler un tour de plus avec un reçu d'échec.

Tout reste dans `chrome.storage.local` et sur `127.0.0.1`. Pas de serveurs, pas de télémétrie, pas de dépendances — même pas à la compilation.

## Pourquoi la plupart des outils IA échouent sur les GPU grand public 8GB–16GB

Vous n'avez pas besoin d'une facture cloud ni d'une carte 24GB pour un workflow IA sérieux. Cette config est un **laptop gaming + un GPU de rechange poussiéreux (une GTX 1060 6GB)** plus un **tier Cloud Architect gratuit** — et Truncador est ce qui fait fonctionner ce mélange : l'anonymisation stricte garde les secrets à la maison, les checkpoints redigés maintiennent les fenêtres de contexte en vie, et l'arbitre Sentinel local garde les petits modèles honnêtes. Le GPU de rechange pilote le Workhorse ; le tier cloud gratuit pilote l'Architect ; tout le reste ne quitte jamais `127.0.0.1`.

## La stack autonome à 6 rôles

Six contrats de rôle forment le cœur opérationnel — un *contrat de rôle* est un paquet de directives plus une obligation de vérification, pas un processus séparé. Un modèle physique peut porter plusieurs chapeaux au fil des tours ; le Sentinel jamais (c'est du code, pas un prompt). Appariements de modèles par classe de VRAM : [RECIPES.md](../RECIPES.md).

| # | Rôle | Travail | Config minimale | Recommandé |
|---|---|---|---|---|
| 1 | **Architect** | Directeur / Planificateur — décompose le travail, possède l'ordre de la file | Local `12GB` `Qwen4-35B-A3B` + SearXNG ou chat cloud gratuit | Frontier cloud `Gemini 2.5 Pro` / `Claude` / `GPT-5`, ou open-weight `70B–235B+` |
| 2 | **Scout** | Mappeur de repo & yeux AST/logs — cartographie le terrain avant toute édition | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `8GB–12GB` `Qwen2.5-Coder-7B` ou `Qwen4-35B-A3B` (`≤4,096` tok) |
| 3 | **Workhorse** | Exécuteur de code — une étape à la fois dans son budget | `8GB–12GB` `Qwen2.5-Coder-7B/14B` | `12GB+` `Qwen4-35B-A3B` `UD-Q4_K_XL` (`≤4,096` tok) |
| 4 | **Verifier** | Critique sécurité diff & deux axes `Severity × Intent` | `6GB` `Qwen2.5-Coder-3B` / `Qwen3-4B` (`≤1,800` tok) | `12GB+` `Qwen4-35B-A3B`, ou quorum 2-of-2 |
| 5 | **Observer** | Nettoyage DOM navigateur & yeux visuels `📸 Snap Tab` | `0` VRAM — compteur heuristique dans `content.js` | `content.js` + classifieur local `1.5B–3B` / `Qwen-VL` |
| 6 | **Sentinel** | Gate déterministe & horloge autoritaire `ISO-8601` | `0` VRAM, `0` tokens LLM — pur code Node.js/extension | Pareil — le déterminisme est la fonctionnalité |

Chaque session s'ouvre avec le **handshake de préparation en 3 étapes** : auto-sonde projet/runtime par Scout → correspondance du pilote configuré automatiquement dans `truncador.qa.json` (Extension / Web / Desktop / CLI) → carte de consentement ciblé en un clic avec le 🛑 Kill Switch (`Alt+Shift+K`) armé. Spécification complète : [ARCHITECTURE.md](../ARCHITECTURE.md) §2.

### Carte d'interaction des 6 rôles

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

## Aide-mémoire v0.2.3-dev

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

Le préfixe de commande est configurable : `[!` canonique, `::` et `@trunc:` acceptés.

### Redaction par niveaux (`redactor.js`)

- Niveau **local** (défaut) : clés OpenAI/GitHub/Google, tokens `Bearer`, blocs PEM, assignations `api_key=`, chemins home — masqués avant sauvegarde ou export.
- Niveau **cloud** : ajoute les PII et identifiants réseau (emails, hôtes `.internal` / `.lan` / `.corp`) pour tout ce qui quitte la machine.

### Presets matériels

| Preset | Budget | Cas d'usage |
|---|---|---|
| RTX 4070 Ti | 4,096 tokens | Workhorse local 12GB + architecte cloud frontier. |
| Pascal 6GB | 1,800 tokens | Vieux GPU ; force une compaction agressive. |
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

# Load unpacked
#   Brave / Chrome: brave://extensions → Developer mode → "Load unpacked" → dist-chromium/
#   Firefox:        about:debugging#/runtime/this-firefox → "Load Temporary Add-on" → dist-firefox/manifest.json
```

## Vision d'évolution (v0.2.3-dev → v0.5.0)

- **v0.2.3-dev** — Away Mode : adaptateurs stdin verrouillés au cwd, Auto-KV Reset, Diff-Hash Loop Breaker, commits WIP atomiques, ⏸ Pause & Shelve → ▶ Resume, VRAM Yield + Anti-Cheat Safe-Mode, approbations msmtp/webhook.
- **v0.3.0** — Configs multi-GPU hétérogènes : épinglage port/rôle via `CUDA_VISIBLE_DEVICES`, diffs JSON <10 KB, zéro découpage de tenseurs PCIe.
- **v0.4.0** — Squads : fédération hiérarchique de 4–6 nœuds, promotion/rééquilibrage des rôles, `[!RACE: n=2]` conditionnel, `DRAINING_NODE` ⏸ Finish & Leave avec ETA de compte à rebours en direct.
- **v0.5.0** — Failover Shadow Architect (invitations `#shadow=` signées, baux heartbeat 30s, sync delta chiffrée, reprise auto STANDBY_ARMED), signaling P2P $0 et reçus ZK 2-of-2. PWA unifiée `/deck` + `/arena` avec politiques de salle, modération et classements par rôle.

Design complet : [ARCHITECTURE.md](../ARCHITECTURE.md) · Configurations pratiques :
[RECIPES.md](../RECIPES.md)

## Contraintes (non négociables)

- Chaque fichier ≤350 LOC — appliqué par `node scripts/audit.mjs`, y compris cette doc. Formatage vertical propre ; pas de one-liners golfés.
- Zéro sink HTML dynamique (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) dans les sources JS. Le DOM est construit avec `createElement` + `textContent`.
- Zéro dépendance npm à l'exécution, extension comme runner.
