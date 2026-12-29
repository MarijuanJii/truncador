> 🌐 [English](../RECIPES.md) · [README](README.fr.md)

# Truncador — Recettes

Configs pratiques, du bureau solo au squad de calcul entre amis — les pièces en vie sont marquées comme telles, les queues de feuille de route pointent vers [ARCHITECTURE.md](ARCHITECTURE.fr.md).

---

## Appariements matériel → modèle (copier-coller)

Trois classes de VRAM éprouvées mappées sur les rôles de la pile. Chaque serveur se lie à `127.0.0.1` ; le Sentinel gate plafonne les prompts au budget du preset de chaque rôle.

| VRAM | Rig | Rôle(s) de pile | Modèle | Budget |
|---|---|---|---|---|
| 8 GB | Turing GTX 1080 | Verifier / Scout | `Qwen2.5-Coder-3B` ou `Qwen3-4B` (Q4) | preset ≤1,800 tok |
| 12 GB | RTX 4070 Ti / RTX 3060 | Workhorse | `Qwen2.5-Coder-7B/14B` ; rec `Qwen4-35B-A3B` `UD-Q4_K_XL` | preset ≤4,096 tok |
| 24 GB | 2× RTX 3060 | Architect local + Workhorses parallèles | `Qwen4-35B-A3B` `UD-Q4_K_XL` réparti sur les deux cartes ; Workhorses `Qwen2.5-Coder-14B` ×2 | ctx 8,192 / ≤4,096 tok |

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

### Tiers Host / Sidecar & basculement thermique (v0.3.0 Pass 4)

Trois tiers de mise à l'échelle, une vue de flotte — 👑 **Host** est la machine qui fait tourner le runner (127.0.0.1:4815) ; 🛰️ **Sidecars** sont des machines pairs de votre maillage LAN/Tailscale qui s'enregistrent via un handshake ZK Ed25519 (node:crypto natif ; `POST /nodes/zk-challenge` → signature → `POST /nodes/zk-verify` → token de 5 min).

| Tier | Rig | Ce qui y tourne |
|---|---|---|
| 👑 Host | Bureau Ryzen 7 5800X3D + RTX 4070 Ti 12GB | Démon runner + llama-server (Architect / Workhorse) |
| 🛰️ Sidecar | Machine GTX 1080 8GB sur LAN/Tailscale | Pair `TRUNCADOR_NODES` ; rôles Verifier / Scout |
| 🛰️ Fleet | 2+ sidecars | `selectNodeForRole()` démultiplication; les machines à slot unique restent séquentielles |

- **Watchdog thermique** : tout nœud rapportant un `gpuTempC` au-dessus de 82 °C est contourné automatiquement (`fallbackReason: "thermal_throttle"`) ; doctor/popup signalent les nœuds chauds ⚠️.

---

## Recette 1 — Solo : RTX 4070 Ti 12GB + Architect cloud Frontier

### v0.5.0 → v0.6.0 — une commande pour une pile prête

`npm run setup` exécute le tuneur matériel et le check du stack d'un coup (tier GPU, plan llama-server, URL `/deck`) ; puis ouvrez `http://127.0.0.1:4815/deck` pour le cockpit web — streams SSE Sentinel/Antibody en direct, tableau des baux, barre Time-Lapse glissable, vues Topology/Briefing.

- **Shift adaptatif** (`[!SHIFT_ROLE]`) hot-swap Workhorse ↔ Architect sous pression VRAM — ledger de session 0600, plafond de 2 400 tokens, breaker.
- **Quorum & rescue cloud progressif** : les étapes destructives exigent un quorum 2-of-2 ; les échecs eskalivent local → cloud (redigé) → humain, sans retries silencieux.
- **v0.6.0** : journal d'étapes crash-resume, benchmarker `/arena`, distillation contrastive des leçons Top-2 + export de cartridge signé (`POST /architect/cartridge/export`).

---

**En vie aujourd'hui.** La config de référence : un Workhorse local sur une RTX 4070 Ti, un modèle cloud frontier en Architect, Truncador qui les colle ensemble.

### Matériel & rôles

| Rôle | Modèle | Où | Budget |
|---|---|---|---|
| Architect | Cloud Frontier (planification) | Cloud | n/a — planifie seulement |
| Workhorse | Modèle local 12GB | RTX 4070 Ti | preset 4,096 tokens |

### Workflow de test & build exact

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

### Boucle de session

1. Ouvrez le popup (`Alt+T`). Pro → Presets → **Hardware Auto-Configure** → `RTX 4070 Ti — 4,096 tokens`. Cela écrit `[!CONSTRAINTS]` et arme le budget du chunker.
2. Collez le plan de l'Architect cloud dans l'onglet Workhorse. S'il dépasse 4,096 tokens, **Chunk & Send** le découpe en `[CHUNK i/N]` (mode auto avec délai de 1,5s ; 🛑 ou `Alt+Shift+K` annule en milieu de flux).
3. Chaque étape QA passe par le Sentinel gate sur le runner : PASS est silencieux, FAIL produit un reçu redigé ≤180 tokens. Deux échecs consécutifs sur le même `stepId+diffSignature` → `ESCALATION_REQUIRED` (la règle des 3 strikes).
4. Avant de fermer la session : **Deep Save** (schéma structuré ≤1,200 tokens) ou **Compact Send** (≤180 tokens). Le lendemain, collez le handoff dans un contexte frais — `[!STATELESS]` force le modèle à relire au lieu de faire confiance à sa mémoire.
5. Si un handoff IA écrase vos valeurs par défaut enregistrées, le **AI Override HUD** amarré en haut apparaît ; les axes verrouillés sont protégés et tout revient automatiquement en arrière.

---

## Recette 2 — Rig multi-GPU hétérogène (compatible risers miniers)

**Cœur en vie + queue de blueprint.** Le registre de nœuds, le routage des rôles 🔒 Locked / 🔄 Dynamic et la sandbox Saboteur `--network=none` sont en vie (ARCHITECTURE.md §10) ; l'épinglage port/rôle via `CUDA_VISIBLE_DEVICES` (§11) reste le blueprint — la glue de fédération n'est pas encore livrée.

**Rig :** RTX 4070 Ti 12GB (x16) + RTX 3060 12GB (riser x4) + GTX 1080 8GB (riser x1). Trois classes de VRAM différentes, trois largeurs de lanes PCIe — le fait que Truncador les traite comme *trois nœuds*, pas comme un GPU, est tout l'intérêt.

### Cluster de nœuds en vie

Les pairs viennent de `TRUNCADOR_NODES` (tableau JSON ou URLs séparées par des virgules) ou de `~/.config/truncador/nodes.json`, sont sondés sur le fil (`GET /health` + `/props` de llama-server) et servis par le runner sur `GET /nodes` :

```json
[
  { "id": "rig-main", "url": "http://127.0.0.1:4815", "roles": ["workhorse"], "roleMode": "locked" },
  { "id": "rig-3060", "url": "http://192.168.1.40:4815", "roles": ["verifier", "observer"],
    "roleMode": "dynamic", "sandbox": "podman" }
]
```

`selectNodeForRole()` route ensuite de façon déterministe : nœuds en ligne offrant le rôle avec des slots libres, spécialistes verrouillés avant les replis dynamiques, égalités tranchées par plus de slots libres puis par id. Basculez n'importe quel nœud entre 🔒 Locked et 🔄 Dynamic dans le panneau **Node Cluster** du popup (Pro → Bridge), enregistrez/supprimez des pairs via `POST /nodes` signé HMAC, et vérifiez la santé de la pile avec `node scripts/doctor.mjs`.

### Épinglage des rôles via `CUDA_VISIBLE_DEVICES`

```sh
# One process per role, each pinned to a physical device index.
CUDA_VISIBLE_DEVICES=0 node runner/truncador-runner.mjs   # Workhorse  → 4070 Ti, 4,096 tok preset
CUDA_VISIBLE_DEVICES=1 node runner/truncador-runner.mjs   # Distiller  → 3060,    compact-send compressor
CUDA_VISIBLE_DEVICES=2 node runner/truncador-runner.mjs   # Verifier   → 1080 8GB, 1,800 tok preset (Turing)
```

Les règles qui font fonctionner le matériel hétérogène :

- **Pas de splitting de tenseurs sur PCIe.** Le seul payload inter-nœuds est des diffs JSON <10 KB (checkpoints, reçus, résultats d'étapes). La latence d'une lane de riser ne touche jamais les poids du modèle.
- **Les budgets restent par rôle.** Le nœud Turing garde le preset 1,800 tokens et découpe agressivement ; le facteur HardwareFit du Dispatcher route simplement les grosses étapes vers la 4070 Ti.
- **Un Verifier sur la carte la plus faible convient très bien** — les étapes QA sont des exécutions de commandes, pas de la génération. Gardez le Saboteur (rejeux de chaos `--network=none`) sur la 1080 : il doit juste prouver la dégradation offline, rien de plus.
- **Pas de parallélisme de pipeline.** Un diff de checkpoint de 4,096 tokens coûte des kilo-octets ; un shard de KV-cache à travers des lanes x1 coûte des millisecondes par token, pour toujours.

---

## Recette 3 — Away Mode nocturne & Saboteur → Audit → Modularize

**En vie (v0.2.3+).** Vous partez ; le Squad continue de travailler dans les bornes et ne vous appelle que lorsqu'il a besoin d'une décision.

### Mécanique de l'Away Mode

- **Adaptateurs stdin verrouillés au cwd** : chaque session lancée est épinglée à son répertoire de travail (`POST /session/launch`) et alimentée via des commandes slash sur stdin — aucune étape ne peut dériver dans l'arbre d'un autre projet.
- **Auto-KV Reset** : quand le contexte d'un nœud franchit son budget, il se réinitialise brutalement depuis le dernier Deep Save au lieu de se dégrader en silence.
- **Diff-Hash Loop Breaker** : hashe chaque diff proposé ; un hash répété dans une étape est un échec automatique (c'est la moitié `diffSignature` du disjoncteur 2-Turn Escalation en vie — l'Away Mode le rend juste sans surveillance).
- **Commits WIP atomiques** : chaque étape acceptée atterrit comme son propre commit, donc un crash nocturne coûte au plus une étape.
- **⏸ Pause & Shelve → ▶ Resume** : met toute la file de côté sur le disque ; reprenez depuis le dernier checkpoint le matin.
- **VRAM Yield + Anti-Cheat Safe-Mode** : avant de céder de la VRAM, le nœud checkpointe et vérifie son propre hash d'état ; `yieldOnApps` (lanceurs de jeux, jobs de rendu) suspend automatiquement l'entrée synthétique + la capture — l'anti-cheat voit un navigateur inactif.

### Flux d'approbation pendant votre absence

```sh
# Decisions that would normally need you arrive as notifications:
msmtp -t <<< "$APPROVAL_REQUEST"        # email via local msmtp relay
curl -X POST "$WEBHOOK_URL" -d "$APPROVAL_JSON"   # or any webhook (phone, matrix, etc.)
```

Rien ne s'exécute tant que ce n'est pas approuvé ; la file gèle (Freeze Dispatch) plutôt que de deviner.

### La boucle Saboteur → Audit → Modularize

1. **Saboteur** rejoue les checkpoints de la nuit dans une sandbox `--network=none` et enregistre chaque crash, blocage et dégradation silencieuse.
2. **Audit** : triez les reçus — chacun fait déjà ≤180 tokens et est redigé, donc l'audit est un exercice de lecture, pas une fouille archéologique.
3. **Modularize** : tout module qui échoue deux fois sous sabotage est découpé jusqu'à ce que chaque morceau tienne dans le plafond ≤350 LOC *et* survive proprement à un rejeu de sabotage. Les petits fichiers sont la solution ; le plafond l'impose.

### Sandboxes jetables pour les expériences hostiles

- **Les rejeux Saboteur** tournent dans un conteneur `--network=none` *et* un `git worktree` jetable (`git worktree add --detach /tmp/sab-replay HEAD`) : le rejeu a son propre checkout, et `git worktree remove --force` le détruit — un arbre saboté ne touche jamais votre copie de travail.
- **Benchmarks PoC `[!LANG_ADVISOR]`** : les décisions de langage/bibliothèque se règlent par des proofs-of-concept jetables dans un répertoire isolé `/tmp/truncador-poc-*` ; seuls les chiffres reviennent dans la file, et le dépôt n'est jamais écrit.

---

## Recette 4 — Squad de calcul entre amis & pooling de spot-rental

**Flux d'invitation en vie + gates v0.6.0.** Quatre amis, quatre rigs (plus occasionnellement des GPU spot loués), un Squad avec une comptabilité équitable.

### En vie aujourd'hui : frapper une invitation, l'ami rejoint en une commande

```sh
# Host: mints a base64url token (host URL, node id, ZK keypair, runner secret,
# expiry) + prints the join line; --stream=<room> adds live step commentary.
npm run invite -- --host=https://your-tailnet:4815 --roles=verifier,observer
# Friend: runs the printed one-liner — zk-challenge → signChallenge → zk-verify
# (timestamped) → POST /nodes register. Expired/tampered tokens parse to null.
node scripts/invite.mjs --join=<TOKEN> --self-url=http://friend-box:4815
```

### Formation du Squad

- Squad hiérarchique de 4–6 nœuds (ARCHITECTURE.md §12) : un Architect (celui qui a l'abonnement frontier), Workhorse/Distiller répliqués à travers les rigs, un Sentinel partagé. Promotion des rôles quand un nœud échoue : un Distiller propre est promu Workhorse pour la session.
- La signalation coûte 0 $ : P2P d'abord, repli Tailscale, Worker en dernier recours.

### Pooling de GPU spot-rental — rendre le matériel emprunté sûr

Les GPU spot loués sont non fiables par défaut. Deux mécanismes les contiennent :

- **Blind Receipt** : le nœud locataire exécute une étape et ne renvoie qu'un reçu redigé (≤180 tokens, tier cloud) plus un hash de diff — la redaction retire clés, PII et identifiants réseau avant que quoi que ce soit ne traverse le fil.
- **`idleShutdownMinutes`** : chaque nœud poolé se relâche automatiquement après N minutes de silence de la file, donc une instance spot oubliée facture des minutes, pas des nuits. Le relâchement est un `DRAINING_NODE` ⏳ Finish & Leave : l'étape en cours se termine, l'ETA de compte à rebours est publiée, la file se re-score autour.

### Basculement après crash du Shadow Architect (v0.5.0)

En milieu de session, la machine de l'Architect meurt. Le standby reprend sans aucune saisie (ARCHITECTURE.md §13) :

1. Le standby détient une invitation `#shadow=` signée, synchronisant des deltas JSON chiffrés <10 KB sur un bail heartbeat de 30s.
2. Le primaire se tait au-delà de son bail → le standby se promeut lui-même (**reprise auto STANDBY_ARMED**) depuis le dernier checkpoint synchronisé.
3. Quand le primaire revient, **PRIMARY_ONLINE_RECLAIM** lui rend la priorité ; l'ex-primaire drainne comme n'importe quel nœud qui part.
4. À v0.5.0, les deux côtés produisent des **reçus ZK 2-of-2** par étape dispatchée, pour que le Squad puisse prouver ce qui a tourné — et sur quel matériel — sans faire confiance à la parole d'un membre unique.

### Playbook Hot-Swap Cluster (v0.4.0 Pass 2C)

Échangez un rig pair en milieu de session — panne matérielle, reprise spot, upgrade — sans perdre la couverture des rôles :

1. **Drainez le partant.** `POST /nodes` signé HMAC avec `{"action":"remove","id":"rig-3060"}` (aide à la signature : `scripts/invite.mjs`). `selectNodeForRole()` re-score aussitôt — les replis dynamiques couvrent le rôle ; les étapes en cours finissent ou se reroutent.
2. **Montez le remplaçant.** Démarrez son runner, puis rejoignez avec une invitation frappée : `node scripts/invite.mjs --join=<TOKEN> --self-url=http://new-box:4815` (handshake zk → register). Le SSE `event: nodes` confirme chez chaque observateur.
3. **Échange d'identité = rejet TOFU.** Réutiliser un id connu avec une clé Ed25519 différente fait échouer `POST /nodes` → `400 … Ed25519 key mismatch (TOFU pin)`. Vérifiez la nouvelle empreinte hors bande, puis faites `unpin(id)` via l'API du registre ou redémarrez le runner pour des épingles neuves — il n'existe pas de route HTTP d'unpin par conception.
4. **Vérifiez & prouvez.** `node scripts/doctor.mjs` + `GET /nodes?probe=0` signé (rôles/slots, sans re-sonde) ; `npm run audit:logs` vérifie la piste chaînée de chaque register/remove/reject — enregistrez le mac d'en-tête hors machine (SECURITY.md).

---

## Recette 5 — Game Dev IA + Worker Audio/SFX local & serveur Co-op à `$5`

**Outillage en vie (v0.4.0) + blueprint v0.3.0.** Livrez un petit jeu co-op avec le Squad : le code reste modulaire, chaque asset passe un gate déterministe, et le seul matériel loué est un VPS à 5 $/mois hébergeant les matchs autoritatifs.

### En vie aujourd'hui : tune, bootstrap et le gate de lint Game Dev

```sh
npm run tune --json        # nvidia-smi → VRAM tier → exact llama-server command (--bench measures tok/s)
curl -X POST localhost:4815/project/init -d '{"dir":"~/my-game","engine":"auto"}'   # .gitignore + GDD template + truncador-ai branch
node runner/gamedev-gate.mjs ~/my-game   # modularity / orphan-meta / res-refs / hot-loop GC — also POST /gamedev/check
```

Le preset popup 🎮 **Game Dev** (Pro → Hardware Auto-Configure) injecte les mêmes règles dans `[!CONSTRAINTS]` : `gamedev=strict no_per_frame_alloc one_system_per_file`.

### Scripts d'entités modulaires (≤350 LOC chacun)

La logique de jeu vit un fichier par entité/système — `player.gd`, `enemy_spawner.gd`, `net_sync.gd` — chacun sous le plafond global de 350 LOC du repo, pour que le Cartographer ne signale jamais un monolithe et que chaque rejeu Saboteur reste bon marché. Les fichiers Godot `.gd` sont scannés comme tout le reste.

### QA d'images Observer + fuzzing Saboteur

- **Observer** (`[!VISUAL_ASSERT]`) : après chaque étape acceptée il capture des images et affirme des invariants — joueur au sol, pas de clipping dans les murs, HUD dessiné, pas d'images noires. Une assertion en échec produit un reçu redigé ≤180 tokens, comme n'importe quelle autre étape QA.
- **Saboteur** rejoue le chaos entrées/physique dans une sandbox `--network=none` : spam de touches pendant le chargement, pointes de dt ×10, injection de perte de paquets dans la simulation réseau. La dégradation offline doit être *prouvée*, pas supposée (la boucle de la Recette 3).

### Worker Audio/Asset + gate Sentinel déterministe

Un nœud Audio/Asset dédié rend les SFX et cuit les assets ; le gate Sentinel rejette toute sortie non déterministe avant qu'elle n'entre dans le repo. Les vérifications sont des mathématiques pures — aucun appel de modèle, des entrées byte-stables :

- RMS dans −24…−6 dBFS par classe de clip (SFX plus fort que l'ambiance).
- LUFS-I dans ±1 LU de la cible du genre ; true-peak ≤ −1 dBTP.
- Durée dans la spec ±5 % ; conteneur + codec `.wav`/`.ogg` vérifiés.

Un re-render qui décale le RMS de 0,1 dB fait échouer le gate — ce qui signifie que le *générateur* est non déterministe. Corrigez la graine, pas l'asset.

### Serveur co-op : VPS à 5 $/mois ou éphémère par match

Le seul morceau loué est un serveur autoritatif **déterministe** léger (état verrouillé au tick, graine vérifiée) sur un VPS de classe droplet à 5 $/mois. Les amis rejoignent via Tailscale ou un port direct ; le serveur ne détient jamais de secrets — la sémantique Blind Receipt s'applique à chaque nœud poolé. Pour le jeu par matchs, lancez-le de façon éphémère et démontez-le quand le dernier joueur part (façon `idleShutdownMinutes`) : facturation à l'heure, pas au mois.
