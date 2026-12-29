> 🌐 [English](../ARCHITECTURE.md) · [README](README.fr.md)

# Truncador — Architecture

Référence de conception **v0.6.0**. Chaque composant ci-dessous respecte les deux contraintes dures de cette base de code : **≤350 LOC par fichier** (appliqué par `scripts/audit.mjs`) et **zéro dépendance npm à l'exécution** (modules intégrés de Node + Web APIs du navigateur uniquement). Les sections de feuille de route sont des plans prospectifs ; le cœur v0.6.0 (passes 1–2) est entièrement implémenté et testé dans `tests/`.

## 1. La pile autonome à 6 rôles

Six contrats de rôle forment le cœur opérationnel — un *contrat de rôle* est un paquet de directives plus une obligation de vérification, pas un processus séparé. Les rôles se composent : un modèle physique peut porter plusieurs chapeaux au fil des tours, mais jamais dans un même tour. Les modèles minimums et recommandés par classe de VRAM sont dans [RECIPES.md](RECIPES.fr.md).

| # | Rôle | Contrat |
|---|---|---|
| 1 | **Architect** | Directeur / planificateur. Planifie, décompose, émet `[!STEP_CONFIG]` / `[!ROADMAP]`. Ne modifie jamais le code directement ; possède l'ordre de la file. |
| 2 | **Scout** | Mappeur de repo & yeux AST/logs. Cartographie la structure du projet, les lanceurs de tests et le runtime avant toute édition ; exécute la sonde pré-vol en lecture seule (§2). |
| 3 | **Workhorse** | Exécute une étape à la fois dans son budget matériel. Rapporte `+ Added / ~ Changed / ! Gotchas`, ne divague jamais. |
| 4 | **Verifier** | Critique sécurité diff & deux axes `Severity × Intent`. Exécute la commande de l'étape et rien d'autre — pas de DOM, pas d'opinions. Émet `{ code, stdout, stderr }` via une couture `exec` injectée pour que les tests restent hermétiques (`runner/sentinel-gate.mjs`). |
| 5 | **Observer** | Nettoyage DOM navigateur & yeux visuels `📸 Snap Tab`. Affirme l'état visuel avec `[!VISUAL_ASSERT]` au lieu de faire confiance aux affirmations textuelles sur le rendu. S'associe aux « mains » reload/click enfichables du runner pour l'auto-test UI (§7). |
| 6 | **Sentinel** | L'arbitre canonique — du code déterministe, jamais un prompt. Résume un PASS ou un reçu FAIL chirurgical ≤180 tokens, redigé via TruncadorRedactor pour que aucun secret ne quitte la machine. Possède l'horloge `ISO-8601` autoritaire, la barrière X/X du DAG, les débats de quarantaine et l'Escalade 2-Turn (§7). |

Des personas auxiliaires se superposent aux six rôles principaux avec le même style de contrat : **Distiller** (compresse n'importe quel payload en ≤180 tokens sans perdre les faits utiles à la décision — le compresseur derrière Compact Send), **Saboteur** (testeur de chaos : rejoue des checkpoints dans une sandbox `--network=none` pour prouver une dégradation offline gracieuse), **Meta-Observer** (se branche sur le flux `⟨think⟩` du modèle ; les détecteurs FACT_PIN et THRASHING signalent au Dispatcher, jamais en milieu de tour) et **Scribe** (garde README/ARCHITECTURE/RECIPES et les paquets de locale cohérents avec le comportement livré ; la parité est imposée par l'audit).

## 2. Le handshake de préparation en 3 étapes (`truncador.qa.json`)

Rien ne s'exécute sur un rig inconnu. Avant la première étape QA d'une session, Truncador exécute un handshake en trois étapes :

1. **Auto-sonde Scout** — scan en lecture seule du projet + runtime : gestionnaire de paquets, lanceur de tests, version de Node, classe GPU/VRAM, cibles navigateur et quelles surfaces QA existent (Extension / Web / Desktop / CLI). Aucune écriture, aucune installation.
2. **Auto-Configure `truncador.qa.json`** — les résultats de la sonde se compilent en une correspondance de pilote : chaque surface reçoit son pilote (Extension → injection `content.js` ; Web → nettoyage DOM sur hôtes autorisés ; Desktop → harness lancé par le runner ; CLI → `node --test` + audit), plus des budgets de tokens par rôle et des flags sandbox. Le fichier est la source de vérité unique que le Sentinel gate lit à chaque dispatch.
3. **Carte de consentement ciblé en un clic** — l'utilisateur voit exactement ce qui a été sondé et ce qui va s'exécuter, avec les portées listées ; un clic l'arme. Le 🛑 Kill Switch (`Alt+Shift+K`) est armé *avant* que la première étape ne s'exécute — l'arrêt reste toujours à un keystroke.

Relancer le handshake après un changement matériel ou de pile est bon marché et idempotent ; les diffs de `truncador.qa.json` font <10 KB en JSON comme tous les autres payloads.

## 3. Dispatcher : ticks non préemptifs + file pondérée

Le Dispatcher n'interrompt jamais une étape en cours. Il avance par **ticks** — des occasions d'ordonnancement bornées entre les étapes — et réordonne la file en attente selon un score pondéré à 4 facteurs :

| Facteur | Signification | Direction du poids |
|---|---|---|
| **Unblocks** | Combien d'étapes en attente cette étape débloque (démultiplication des dépendances). | Plus d'étapes débloquées → priorité plus haute. |
| **Retry** | Nombre d'échecs consécutifs pour le même `stepId+diffSignature`. | Une seule relance autorisée ; un second échec déclenche l'Escalade 2-Turn (`ESCALATION_REQUIRED`) et l'étape quitte la file. |
| **HardwareFit** | Tokens estimés vs. le budget du nœud (RTX 4070 Ti = 4,096 / Pascal 6GB = 1,800 / personnalisé). | Les étapes qui tiennent entières l'emportent sur celles qui exigent un découpage. |
| **Aging** | Temps écoulé depuis le dernier dispatch. | Empêche la famine des étapes à faible score. |

Sémantique du tick : à chaque tick, le Dispatcher (a) drainne les résultats d'étapes terminées, (b) recalcule les scores, (c) admet au plus une nouvelle étape par nœud et (d) honore les kill switches immédiatement — `TRUNCADOR_KILL` envoie un SIGKILL aux groupes de processus suivis quelle que soit la phase du tick. La non-premption est délibérée : c'est la préemption en milieu d'étape qui produit des diffs à moitié appliqués, que le Sentinel aurait de toute façon tranchés.

## 4. Protocole de fil (`extension/protocol.js`)

- Préfixe de commande configurable — `[!` canonique ; `::` et `@trunc:` acceptés.
- Tags canoniques : interrupteurs nus (`[!ROADMAP]`) et formes à deux-points (`[!CADENCE:]`).
- `[!STEP_CONFIG]` analyse 3 axes (profondeur de contexte, budget de sortie, accès outils) avec **verrous d'axe indépendants** — un axe verrouillé survint intact à chaque handoff ultérieur — et validation des valeurs par énumération fermée.
- Les tags de fil sont TOUJOURS en anglais quelle que soit la langue de l'UI ; l'i18n ne touche que les libellés humains (`data-i18n` + paquets de locale).
- Un sanitizeur dynamique de clôtures backtick normalise la sortie du modèle avant stockage ou transmission, pour que des clôtures de code imbriquées ne corrompent pas le schéma de checkpoint.
- `[!THINKING: off|low|med|high|auto]` — curseur d'effort de raisonnement avec validation par énumération fermée (`formatThinking` / `parseThinkingLevel`) ; les niveaux inconnus lèvent une erreur.
- Chaque payload `[!CONSTRAINTS]` se termine par `style=extract_not_golf` : le contrepartie de fil de la règle anti-golf de l'audit — aucune ligne ne peut packer 3+ instructions de premier niveau hors des en-têtes `for (`.

## 5. Niveaux de redaction (`extension/redactor.js`)

| Niveau | Règles | Appliqué quand |
|---|---|---|
| **local** (défaut) | Clés API (`sk-`, `ghp_`, `AIza…`), tokens `Bearer`, blocs PEM/OpenSSH/PGP, assignations `api_key=`, chemins home. | Chaque sauvegarde et chaque export — rien de non redigé ne touche jamais le stockage. |
| **cloud** | Ajoute PII + identifiants réseau : emails, hôtes `.internal` / `.local` / `.lan` / `.corp` / `home.arpa`. | Tout ce qui quitte la machine (copie de handoff, dispatch du runner). |

Le Sentinel gate réutilise le même redactor sur les reçus FAIL (`redactString`), avec un second plafond dur après redaction car les marqueurs `[REDACTED]` allongent le texte. Les estimations de tokens sont délibérément bon marché et cohérentes : `ceil(chars/4)` dans le runner, `ceil(chars/3.6)` dans le chemin budget du chunker/popup.

## 6. Démon d'orchestration local (`runner/truncador-runner.mjs`)

- Serveur HTTP + SSE lié **uniquement à 127.0.0.1**, port par défaut **4815** (`TRUNCADOR_PORT` fait office de remplacement ; les tests utilisent le port éphémère 0).
- Auth : HMAC-SHA256 `X-Truncador-Sig` sur `${ts}.${method}.${path}.${body}` avec `X-Truncador-Timestamp`, fenêtre de replay ≤60s, `timingSafeEqual`.
- Audit : `audit.jsonl` en append-only, rotation à 5 MB → `audit.1.jsonl`, les 50 derniers événements conservés en RAM pour le HUD.
- Concurrence : mutex FIFO sérialisé autour des exécutions du Sentinel gate ; dispatch idempotent via `idempotencyKey` ; watchdog de blocage de tokens 20s (AbortController) ; spawn détaché + nettoyage du groupe de processus `process.kill(-pid)` sur `TRUNCADOR_KILL` / arrêt.
- **Pipeline du Sentinel gate** (`sentinel-gate.mjs`) : le Verifier exécute l'étape → le Sentinel émet `[PASS]` ou un reçu FAIL chirurgical (lignes en échec uniquement, ≤12 lignes, ≤180 tokens, redigé) → l'Architect décide `CONTINUE`, `RETRY_ALLOWED` ou `ESCALATION_REQUIRED`. La clé du disjoncteur est `${stepId}|${diffSignature}` : un diff inchangé qui échoue deux fois arrête le run.

## 7. Sentinel : le cœur déterministe

Le Sentinel est du code Node.js/extension pur — `0` VRAM, `0` tokens LLM. Quatre garanties dont il a l'entière charge :

- **Horloge `ISO-8601` autoritaire.** Chaque reçu, événement d'audit et tampon de checkpoint utilise l'horloge du Sentinel ; les modèles ne se datent jamais eux-mêmes. L'ordre des horodatages dans `audit.jsonl` est donc digne de confiance même quand un modèle en hallucine un.
- **Barrière X/X du DAG.** Les étapes vivent dans un DAG de dépendances ; les étapes aval ne se déverrouillent que lorsque les X prérequis sur X rapportent. Pas de déverrouillage partiel, pas de dépendances en course — la barrière est revérifiée à chaque tick.
- **Débat de quarantaine à deux axes.** Quand le Verifier ou le Meta-Observer signale un diff/sortie suspect, le Sentinel convoque un débat sur deux axes indépendants — **Severity** (rayon d'explosion si c'est réel) × **Malicious Intent** (injection adversariale vs. erreur honnête) — pendant que l'artefact suspect est mis en quarantaine dans une sandbox `--network=none --read-only --cap-drop=ALL`. Les deux axes doivent être propres pour replacer l'étape en file ; l'un des deux à chaud déclenche l'Escalade 2-Turn.
- **Report UI QA en Soft-Skip.** Les étapes UI dont les erreurs de harness sont *imprévisibles* (dérive de sélecteur, modale inattendue, re-render en pleine assertion) sont reportées par le Soft-Skip Gate : marquées SKIPPED — aucun tour brûlé, aucune escalade — et ajoutées à une checklist finale `[!TEST_WALKTHROUGH]` pour les yeux humains. Les échecs déterministes (codes de sortie de test, console rouge) ne soft-skip jamais.

La boucle **mains + yeux** s'appuie sur ces garanties : l'Observer (carte DOM `content.js` + `📸 Snap Tab`) fournit les yeux ; `truncador-runner` fournit les mains reload/click/type enfichables ; le Sentinel arbitre les snapshots via le gate ci-dessus.

## 8. HUD AI Override (`extension/popup-override-hud.js`)

Une bannière persistante **amarrée en haut — jamais une modale** — affichée quand un handoff IA écrase les valeurs par défaut enregistrées (`[!STATELESS]`, `[!CONSTRAINTS]`, `[!AUTO_DECIDE]`, `[!STEP_CONFIG]`, `[!NEXT_TURN_CONFIG]`).

- **Snapshot de référence** : capturé depuis les réglages avant que quiconque override ne s'applique.
- **Protection des axes verrouillés** : les axes verrouillés dans la référence ne sont jamais écrasés par un handoff entrant.
- **Retour automatique en arrière** : à la fin de la tâche ou après un crash-reopen, les valeurs par défaut enregistrées reviennent.
- **Récupération d'orphelins** : l'état persisté sous `truncador_ai_override_state` est réconcilié à l'init du popup, pour qu'une session crashée ne puisse pas laisser le HUD en dérive.

## 9. Pont Auto-AI Orchestrator & deck de session (v0.2.3-dev)

La carte 🤖 **Auto-AI Orchestrator** du popup (`extension/popup-bridge.js`) transforme l'extension en console de dispatch bornée. Activer le toggle capture votre dernier Deep Save comme `preAutoDeepSnapshot`, arme l'Override HUD (§8) avec `{ autoDecide: true }` et affiche une pastille d'état du pont en direct. Le désactiver — ou appuyer sur **Revert & Stop Now** — appelle `reconcileAutoRunCheckpoint()` (`extension/popup-deepsave.js`), qui fusionne le but pré-run épinglé avec l'état vérifié post-run dans un nouveau checkpoint `ds-*-merge` ; si le snapshot a disparu, il revient en arrière proprement sans rien écrire.

Côté runner, `runner/session-deck.mjs` possède les sessions :

- **`POST /session/launch`** lance `opencode` avec `{ cwd }` épinglé (validé comme existant et répertoire), un id + PID déterministe `sess-NNN`, un groupe de processus détaché, et un avertissement en cas de collision de cwd partagé.
- **`POST /session/cmd`** écrit `/new`, `/compact`, `/undo` ou `/status` — strictement dans le stdin de la session cible, rien d'autre. Les sessions inconnues, les ids dupliqués et les commandes non supportées sont rejetés avec un 400.
- Le popup signe chaque appel (y compris `GET /health`) avec le même schéma HMAC-SHA256 que §6 via `extension/runner-client.js` (Web Crypto dans le navigateur).

La barre de commandes slash est liée au `sessionId` actif ; la santé du pont est sondée toutes les 5 s. Tests : `tests/bridge-session.test.js`.

## 10. Cluster de nœuds & routage des rôles (v0.3.0-dev)

Cœur en vie dans `runner/node-registry.mjs` : un rig devient une vue de flotte sans prétendre être un gros GPU.

- **Découverte des pairs** : env `TRUNCADOR_NODES` (tableau JSON ou URLs séparées par des virgules) fusionné avec `~/.config/truncador/nodes.json` ; `probeNode()` tape le `GET /health` de chaque pair plus `/props` de llama-server → statut (`online`/`offline`), modèle GPU, VRAM MiB, `slotsTotal`/`slotsIdle`.
- **Endpoints** : `GET /nodes` et `POST /nodes` (enregistrement · heartbeat · suppression) sur le runner — même schéma HMAC que §6 ; chaque mutation est diffusée en SSE (`event: nodes`).
- **Routeur de rôles déterministe** `selectNodeForRole(role)` : les nœuds en ligne qui offrent le rôle avec des slots libres ; les spécialistes `roleMode: "locked"` priment sur les replis `"dynamic"`, les égalités se tranchent par plus de `slotsIdle` puis par id — la même flotte route toujours pareil. `{ acquire: true }` réserve un slot (`max_subagents = total_slots`, compatible llama-server à slot unique).
- **Contrôle popup** : `extension/popup-nodes.js` (Pro → Bridge) affiche les pastilles de santé en direct, les badges de tier 👑/🛰️ et une pastille thermique, et bascule un nœud entre 🔒 Locked et 🔄 Dynamic en un clic — construit strictement avec `createElement` + `textContent`.
- **Tiers Host/Sidecar & basculement thermique (Pass 4)** : les nœuds portent `tier: "host"|"sidecar"` (l'enregistrement du runner lui-même est l'hôte ; le tier explicite prime, un tier invalide lève une erreur) et `gpuTempC` sondé depuis le `/health` de chaque pair (machine locale via un lecteur nvidia-smi en cache, non bloquant). `selectNodeForRole()` préfère les nœuds frais ; si chaque candidat dépasse 82 °C il renvoie quand même le meilleur nœud chaud avec `fallbackReason: "thermal_throttle"` — la disponibilité d'abord, jamais une famine silencieuse. L'enregistrement des pairs est conditionné par un handshake ZK Ed25519 (`runner/zk-peer-auth.mjs`, node:crypto natif) : `POST /nodes/zk-challenge` → le client signe le message de défi avec sa clé privée → `POST /nodes/zk-verify` vérifie la signature et délivre un token de 5 min ; les nonces sont à usage unique (garde anti-replay), les défis expirent après 60 s.

### Sandbox Saboteur & sonde Observer

- **`runner/sandbox-runner.mjs`** : des lots de tests bornés s'exécutent dans un conteneur Podman rootless jetable (repli Docker) — dépôt monté en lecture seule, staging tmpfs, `--network=none --memory=512m --cpus=1`, plafond ≤30s. Pas de runtime présent → `sandbox_unavailable` ; il n'y a jamais de repli vers l'hôte sans sandbox.
- **`runner/observer-probe.mjs`** : une capture d'écran (≤4 MB) devient un verdict `{pass, summary, issues[]}` ≤180 tokens, routé vers le nœud qui déclare le rôle `observer` via `selectNodeForRole()`.
- **Outillage** : `scripts/doctor.mjs` imprime une checklist de pile ✅/⚠️/❌ (runner, marge de slots llama-server, GPU, sandbox prête) en ~1,5s ; `scripts/bump-version.mjs` fait avancer les cinq fichiers versionnés en lockstep et l'audit revérifie ce lockstep à chaque exécution.

## 11. Mise à l'échelle matérielle (v0.3.0) — rigs multi-GPU hétérogènes

L'objectif de conception : des GPU hétérogènes (par ex. RTX 4070 Ti + RTX 3060 + GTX 1080 8GB sur des lanes x1/x4 de risers miniers) rejoignent un Squad **sans** prétendre former un gros GPU.

- **Épinglage port/rôle via `CUDA_VISIBLE_DEVICES`** : chaque rôle est épinglé à un index de device physique ; le Workhorse ne migre jamais en milieu d'étape.
- Les **diffs JSON <10 KB** sont le seul payload inter-nœuds. Pas de splitting de tenseurs sur PCIe — zéro parallélisme de pipeline à travers les lanes de riser, car envoyer un diff de checkpoint de 4,096 tokens coûte moins cher qu'un shard de KV-cache.
- Les budgets restent par rôle : chaque nœud garde son propre plafond de tokens `[!CONSTRAINTS]` et son comportement de chunker ; le facteur HardwareFit du Dispatcher route les étapes vers les nœuds qui les tiennent entières.

## 12. Squads & fédération (v0.4.0)

- **Squads hiérarchiques de 4–6 nœuds** : un Architect par Squad, rôles Workhorse/Distiller répliqués, Sentinel partagé. Promotion des rôles en cas d'échec et rééquilibrage quand des nœuds rejoignent ou quittent.
- **`[!RACE: n=2]` conditionnel** : pour les étapes ambiguës, dispatche la même étape vers deux nœuds ; le Sentinel arbitre et seul le diff gagnant entre dans la file — la course est conditionnelle, pas par défaut, donc le coût reste borné.
- **`DRAINING_NODE` ⏳ Finish & Leave** : un nœud qu'on prie de partir termine son étape en cours, puis publie une ETA de compte à rebours en direct pendant que le Dispatcher ré-score la file autour de lui. Pas de préemption, pas d'étapes orphelines.

## 13. Shadow Architect (v0.4.0–v0.5.0) — basculement après crash

Un nœud en veille peut reprendre une session d'Architect sans perdre le contexte : un token d'invitation `#shadow=` signé (pas de token, pas de shadow) ; un bail heartbeat de 30s (re-signer sinon l'état est repris) ; sync incrémentale chiffrée par deltas (<10 KB JSON uniquement, de bout en bout — le shadow ne voit jamais les secrets bruts) ; reprise auto **STANDBY_ARMED** quand le primaire se tait au-delà de son bail ; et restitution prioritaire **PRIMARY_ONLINE_RECLAIM** quand l'Architect d'origine revient (le shadow drainne comme n'importe quel `DRAINING_NODE`).

## 14. Signalation & reçus (v0.5.0)

- **Signalation $0** : P2P d'abord, repli Tailscale, Cloudflare Worker en dernier recours — la coordination n'exige jamais d'infrastructure payante.
- **Reçus ZK 2-of-2** : le nœud émetteur et le nœud récepteur produisent tous deux des reçus vérifiables pour chaque étape dispatchée ; un Squad peut prouver qu'une étape a tourné sans faire confiance à la parole d'un nœud unique.

## 15. Sécurité, modération & PWA unifiée (`/deck` + `/arena`)

Une PWA, deux surfaces : **/deck** (Fleet Command Deck — opérer vos Squads) et **/arena** (classements par rôle et vue des matchs).

### Manifeste de politique de salle

Chaque salle déclare ses règles à l'avance : `minContextTokens` (les rejoingnants sous le seuil sont rétrogradés automatiquement en spectateur), `localOnly` (aucun egress de tier cloud depuis cette salle) et comportement de `auto-downgrade` quand le budget d'un nœud chute en milieu de session.

### Échelle de modération

- **Rookie Probation** : les nouveaux membres évoluent dans une période en lecture seule / dispatch limité.
- **Freeze Dispatch** : un admin peut geler la file d'une salle instantanément (réponse à incident sans expulser personne).
- Mode **Spectator**, **Manual Kick** et **Auto-Kick** à seuil (par ex. signalements THRASHING répétés du Meta-Observer).
- **Bans Ed25519 + empreintes** : liés aux empreintes d'appareil, pas seulement aux comptes — un nouveau compte sur le même matériel ne blanchit pas le ban.

### Contrôle distant INPUT_LEASE opt-in

Un hôte de salle peut accorder un contrôle temporaire d'une surface d'entrée :

- **PID focus lock** — le bail est lié à un identifiant de processus ; la perte du focus le met fin.
- **Ghost cursor** — l'entrée distante se rend avec un curseur distinct, n'usurpant jamais l'utilisateur local.
- **HUMAN_PRIORITY_PAUSE** — toute frappe/mouvement local met instantanément en pause le bail distant ; les invites `[!REQUEST_ACCESS]` groupées + un **Grants Manager** avec TTL de 7 jours signifient qu'il n'y a jamais d'accès distant permanent.

### Classements /arena

Classements par rôle (Architect / Scout / Workhorse / Verifier / Observer) avec **plafonds de badge Apex à 250 / 500 / 2,500** victoires par rôle, plus un **ticker MVP & Clutch Save**. Les Sentinels sont exclus du score MVP par conception : l'arbitre ne compete pas.

## 16. Cœur v0.4.5 → v0.6.0 — directeur, ledger, baux, cockpit, quorum, cartridges, mémoire contrastive

Tous les modules ci-dessous sont implémentés et testés (`tests/v045-*`, `tests/v050-*`) :

- **Voice Co-Director** (`extension/voice-director.js`) — analyse `[!SAY:]` / `[!ASK_VOICE:]` dans les réponses IA ; redige chaque énoncé avant de le prononcer ; le runner expose les coutures signées `/audio/speak` + `/voice/note`.
- **Grand Ledger** (`extension/grand-ledger.js`) — fusionne les checkpoints partagés en un arbre projet → épinglés-en-premier avec des roll-ups dédupliqués par projet.
- **Antibody Store** (`extension/antibody-store.js`) — les signatures d'échec du Sentinel survivent aux redémarrages ; ≥2 échecs suggèrent une réparation, ≥4 mettent l'étape en quarantaine.
- **Bandit Router** (`extension/bandit-router.js`) — sélection de modèles UCB1 sur un journal de télémétrie borné.
- **Lease Manager** (`runner/lease-manager.mjs`) — baux multiplayer à portée fichier ; les conflits répondent `409 LEASE_CONFLICT` ; TTL par défaut 15m.
- **Time-Lapse Ledger** (`extension/timelapse-ledger.js`) — relecture visuelle bornée des verdicts PASS du Sentinel.
- **Nouveautés v0.5.0** : épingles TOFU persistantes (`tofu-pins.mjs` → `known-peers.json`, 0600, `--unpin` uniquement en CLI), auto-ducking Discord (`audio-bridge.mjs`), cockpit web PWA avec gate loopback (`/deck`), Quorum Gate, mode shift adaptatif (`shift-scheduler.mjs`, `[!SHIFT_ROLE]`), Skill Cartridges signées (`cartridge-loader.mjs` + `fence.js`), annuaire et `npm run setup`.
- **Nouveautés v0.6.0** (`tests/v060-*`, tout au vert) : Monotonic Capability Envelopes ; `[!STAGE_HANDOFF]` sans fence + Raw Handoff Vault `/deck` ; output guards Smart-Quote & Completeness ; contract guard `[!API_LOCK]` ; archive Architect illimitée (`architect-memory.mjs`) avec distillation contrastive top-2 `{antiPattern, fixPattern}` et export de cartridge signé Ed25519 (`POST /architect/cartridge/export`) ; journal d'étapes crash-resume (`step-journal.mjs`) ; routage des slots cloud multi-onglets + rollover DOM (`tab-orchestrator.js`, `v060-routes.mjs`, `v060-pass2-routes.mjs`) ; Selector Doctor ; benchmarker `/arena` ; `POST /project/scan` ; `POST /doctor/repair` ; `npm run invite --stream`.

## 17. Carte des fichiers (v0.6.0)

```
extension/            MV3 extension (popup, bridge, protocol, redactor, voice-director,
                      grand-ledger, antibody-store, bandit-router, timelapse-ledger,
                      popup-deck, selectors, tab-orchestrator…)
  icons/              bracket-slice.svg (+ generated 16/32/48/128 PNGs), triad.svg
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
