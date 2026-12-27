> 🌐 [English](../SECURITY.md) · [README](README.fr.md)

# Truncador — Modèle de sécurité (v0.4.5)

Truncador est une extension navigateur local-first et sans dépendance pour la compression de contexte IA, plus un démon runner local optionnel et un cluster multi-nœuds. Ce document est le résumé prêt pour audit de sa posture de sécurité.

## Modèle de menaces — extension

| Menace | Atténuation |
| --- | --- |
| L'extension lit des sites arbitraires | Liste d'autorisation stricte des sites IA dans `host_permissions` (`chatgpt.com`, `claude.ai`, `gemini.google.com`, `chat.deepseek.com`) plus `activeTab`. Tout le reste exige une concession explicite par origine via `optional_host_permissions` (`https://*/*`, `http://localhost/*`, `http://127.0.0.1/*`) et le flux click-to-grant « Enable on Current Site ». |
| Fuite de secrets vers stockage / presse-papiers / exports | `redactor.js` nettoie les clés API, tokens Bearer/JWT, blocs de clés privées SSH & PGP, assignations génériques de secrets et noms d'utilisateur du répertoire home (`/home/<user>` → `/home/Guest`) **avant** que quoi que ce soit ne soit persisté dans `chrome.storage.local`, copié vers le presse-papiers ou exporté. Chaque redaction renvoie `{ redactedText, redactionCount, matchedRules }` pour que l'inspecteur *Preview Raw Payload* affiche des stats exactes. |
| XSS DOM via HTML injecté | Politique zéro-`innerHTML` : toute l'UI dynamique (popup et content script) est construite exclusivement avec `document.createElement` + `textContent`. Cela évite aussi que les pages à CSP Trusted Types (par ex. Gemini) ne bloquent l'injection. Pas de `outerHTML`, pas d'`insertAdjacentHTML` nulle part dans `extension/`. |
| Corruption de prompt/checkpoint par des clôtures de code imbriquées | `protocol.js#wrapSafeMarkdownFence` calcule la plus longue suite de backticks du payload et l'enveloppe dans une clôture un tick plus longue (`maxRun + 1`, minimum 3), pour que les blocs ```` imbriqués ne cassent jamais les bulles de copie de checkpoint. |
| Chaîne d'approvisionnement / release altérée | Les builds sont des scripts sans dépendance ; les releases sont packagées de façon déterministe et chaque artefact est hashé dans `dist-releases/SHA256SUMS.txt` (SHA-256) pour vérification. |
| Exfiltration de données | L'extension ne fait aucun appel réseau de son propre chef. Tout l'état vit dans `chrome.storage.local` / `sessionStorage` ; les sauvegardes ne sont que des téléchargements de fichiers initiés par l'utilisateur. |

## Modèle de menaces — runner & cluster de nœuds (v0.3.0 → v0.4.0 Pass 2C)

Le runner local optionnel (`runner/truncador-runner.mjs`, par défaut `127.0.0.1:4815`) expose le journal d'audit, le registre de nœuds et les routes de session. Il est durci comme si chaque requête était hostile :

| Menace | Atténuation |
| --- | --- |
| Accès LAN / drive-by au démon | Liaison en boucle locale par défaut plus un gate de liste d'autorisation d'en-tête Host — tout le reste reçoit `403 HOST_REJECTED` (audité). Les requêtes bloquées de style Slowloris meurent sur un plafond de timeout inactif. |
| Requêtes non signées ou rejouées | Chaque route non-GET exige `X-Truncador-Sig` : HMAC-SHA256 sur horodatage + méthode + chemin + corps, sous clé par un secret éphémère **par boot** distribué hors bande (handshake d'invitation). Les horodatages hors d'une fenêtre ≤60 s sont rejetés ; la comparaison est `timingSafeEqual`. Les échecs renvoient `401 BAD_SIGNATURE` et sont audités. |
| Réponses de sonde de pair forgées / surdimensionnées | `node-registry.mjs` lit les corps de sonde en streaming via `readCappedJson` avec un plafond dur de 256 KB (`MAX_PROBE_BODY_BYTES`) — un corps JSON non borné ou hostile avorte la sonde (le nœud se dégrade gracieusement, reste en ligne) au lieu d'épuiser la mémoire. |
| Injection d'échappement terminal via les métadonnées de nœud | Les chaînes `id`, `url`, `label` et `gpu` fournies par le pair passent par `stripAnsi()` (suppression CSI/OSC/ESC isolé, point fixe) avant normalisation, pour que les payloads ANSI ne puissent jamais réapparaître dans la sortie `/nodes` ni dans les logs terminal. |
| Échange d'identité de nœud (ré-enregistrement MITM) | **Épinglage TOFU de clé Ed25519** : le premier `publicKey` vu pour un id (88 caractères hex = SPKI DER) est épinglé ; un upsert ultérieur avec une clé différente lève une erreur et remonte en `400` sur `POST /nodes`. Les épingles sont uniquement en mémoire — effacées au redémarrage du runner, et retirables via l'API du registre (`unpin`) après vérification d'empreinte hors bande. |
| Altération du journal d'audit (édition / suppression / duplication / réordonnancement) | Chaque ligne d'audit est chaînée par hash HMAC : `{ chain: { prev, mac } }` où `mac = HMAC-SHA256(auditKey, prev + "." + body)` (`runner/audit-chain.mjs`). La vérification suit une génération de rotation et rapporte la première ligne cassée. Voir les limites ci-dessous — c'est une *preuve* d'altération, pas une prévention. |
| Confusion de fichier de clé | La clé de chaîne est un secret stable dédié (par défaut `runner/audit/audit.key`, mode 0600, gitignoré ; l'env `TRUNCADOR_AUDIT_KEY` prime) — délibérément **pas** le secret éphémère par boot du runner, qui tourne et ne peut pas ancrer une chaîne. Un fichier de clé existant corrompu échoue en mode fermé au lieu de démarrer silencieusement une nouvelle chaîne. |

### Sémantique de la chaîne d'audit (soyez précis sur ce qu'elle prouve)

- **Strict** : la liaison interne `prev`/`mac`. Éditer, supprimer, dupliquer, réordonner ou insérer une ligne casse la chaîne et la vérification rapporte le fichier + la ligne + la raison exacts. La chaîne n'avance qu'après une écriture durable, donc un append en échec ne laisse jamais de trou.
- **Genèse souple** : la rotation écrase `<name>.1.jsonl`, donc après deux rotations la tête survivante continue légitimement une histoire perdue. C'est indissociable d'une archive supprimée et rapporte `fromGenesis:false` (WARN CLI) au lieu d'échouer. Archivez `runner/audit/` pour restaurer une couverture de genèse complète.
- **Note de migration** : un `audit.jsonl` legacy non chaîné (pré-v0.4.0) échoue la vérification une fois le chaînage activé — supprimez-le ou faites-le tourner une fois lors de la mise à niveau.

## Addendum v0.4.5 — voix, baux & mémoire immunitaire

- **Redaction du Voice Co-Director** : les énoncés `[!SAY:]` / `[!ASK_VOICE:]` passent par le redactor avant synthèse ; aucun secret brut ne peut atteindre un haut-parleur ou la couture signée `/audio/speak` (gate HMAC comme toute route non-GET).
- **Baux de propriété de fichiers** (`runner/lease-manager.mjs`) transforment les éditions concurrentes en un `409 LEASE_CONFLICT` explicite au lieu d'un écrasement silencieux ; bornés par TTL (15m par défaut, 60m max) pour qu'un coéquipier mort ne verrouille jamais une portée à perpétuité.
- **La quarantaine Antibody est fail-closed** : une étape qui déclenche ≥4 signatures d'échec est mise en quarantaine avant de pouvoir brûler plus de tokens ou re-exposer du contenu redigé.

## Gates de manifeste & packaging (`scripts/audit.mjs`, lancé via `npm run audit`)

Dix gates automatisés imposent les contraintes dures ; les plus pertinents pour la sécurité :

- **Gate 2** — zéro sink HTML dynamique (`innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`) dans extension/, runner/ et scripts/.
- **Gate 8** — pas de porte de sortie shell : zéro option spawn `shell: true` et zéro sink d'exécution directe de processus enfant nulle part dans runner/ ou scripts/.
- **Gate 9** — une CSP de manifeste existe sous `content_security_policy.extension_pages` avec des défauts `'self'`, pas de `'unsafe-inline'` / `'unsafe-eval'` / `'unsafe-hashes'`, et un `connect-src` qui garde le runner en boucle locale accessible (`127.0.0.1` + `localhost`).
- **Gate 10** — les `host_permissions` requises doivent être des sites exacts ; les jokers de partie hôte (`<all_urls>`, scheme://host-star) ne sont autorisés que sous `optional_host_permissions`.

## Invariants (imposés par revue + tests)

1. **Aucun sink HTML dynamique.** Un grep de `innerHTML`, `outerHTML`, `insertAdjacentHTML` dans `extension/` doit ne rien renvoyer.
2. **Rediger avant persister/afficher.** Chaque écriture de stockage, écriture presse-papiers, export de sauvegarde et aperçu de payload passe par `TruncadorRedactor`.
3. **Les secrets bruts ne sont jamais loggés.** Pas de `console.log` de payloads utilisateur ; seuls les compteurs et noms de règles peuvent être loggés.
4. **Packaging déterministe.** `scripts/build-chromium.mjs` / `scripts/build-firefox.mjs` produisent des ensembles de fichiers identiques et écrivent `SHA256SUMS.txt`.
5. **Zéro dépendance npm à l'exécution.** Uniquement les modules intégrés de Node.js (`crypto`, `fs`, `path`, `http`) dans tout le repo.

## Flux de données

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

- `popup` ↔ `background` : réglages, alarmes de snooze, requêtes de checkpoint.
- `background` ↔ `content` : messages capture/checkpoint/insert-prompt ; le content script ne tourne que sur des origines autorisées.
- `protocol.js` définit les tags de fil canoniques (`[!FOCUS:]`, `[!CHECKPOINT]`, …) qui sont **toujours en anglais** quelle que soit la langue de l'UI ; `i18n.js` ne localise que les libellés humains.

## Limites connues (liste honnête)

1. **La troncature de queue est indétectable sans ancre externe.** Un attaquant avec accès en écriture peut supprimer les dernières lignes sans rien re-stamper — la chaîne se vérifie quand même jusqu'à la nouvelle queue. `npm run audit:logs` imprime le mac d'en-tête ; enregistrez-le hors machine (ou livrez `audit.jsonl` en lecture seule / hors de la machine) pour détecter les troncatures.
2. **La clé de chaîne vit sur la même hôte que le journal.** Un attaquant de niveau root peut lire les deux et re-signer une histoire forgée. La chaîne relève le seuil des altérations occasionnelles et fournit des preuves forensiques ; ce n'est pas un système d'attestation à distance.
3. **Les épingles TOFU sont volatiles.** Elles s'effacent au redémarrage du runner, donc un échange de clé qui se produit entièrement dans une seule fenêtre d'uptime après un redémarrage est accepté comme vu pour la première fois. Associez des vérifications d'empreinte hors bande pour les flottes à haute assurance.
4. **Les logs legacy échouent une fois.** Mise à niveau depuis le pré-v0.4.0 : supprimez ou faites tourner l'`audit.jsonl` non chaîné existant avant de faire confiance aux résultats de vérification.
