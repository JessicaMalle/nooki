---
title: État et validation de Nooki Collaboration
icon: ✅
status: done
order: 9
tags:
  - collaboration
  - recette
---

[Guide d'utilisation](../../03-guides/collaboration.md) · [Feuille de route](feuille-de-route.md) · [Tickets](tickets.md) · [Recette](recette.md)

## Synthèse de la livraison

Créer ou ouvrir un projet (avec ou sans Git), ouvrir la vue scindable **Équipe** (`⌘7` ou `⌥+clic`), démarrer l'hôte intégré ou connecter une instance Docker/VPS HTTPS, activer le tableau partagé directement dans **Tickets** (`⌘3`) et inviter un client sur le portail Web dédié.

Les neuf lots fonctionnels et les cinq chantiers de finalisation (intégration native dans l'espace de travail, synchronisation temps réel sans scrutation rapide, stockage binaire sur disque `v2` avec sauvegardes `.tar` vérifiées par `SHA-256`, déploiement Docker + Caddy HTTPS avec commandes `doctor` / `healthcheck`, et durcissement du portail Web avec limitation de débit `HTTP 429`) sont implémentés et vérifiés par la suite automatisée.

## Couverture par lot

| Lot et premier commit | Comportement exercé ou disponible | Limites et contrôle restant |
| --- | --- | --- |
| 1 · COL-001 à 006 · `abb95b3` | Projet sans dépôt avec répertoire interne privé, dossier existant ou plusieurs racines. Sauvegarde v1, inventaire et retour à zéro dépôt pour un projet géré. Les tests couvrent les homonymes, un échec avant migration, deux lectures successives, un déplacement et les fichiers conservés. | Le dossier principal historique reste le point d'ancrage des projets existants. Seuls les dossiers supplémentaires se détachent. Le test `1fe9c4b` déplace et détache deux clones Git réels avec deux remotes chacun et préserve l’index et les modifications locales. Restent les essais multi-fenêtres sur les trois systèmes. |
| 2 · COL-007 à 012 · `335c6b9`, `50c13f4` | File SQLite par serveur, compte et projet, fusion des champs indépendants, arbitrage champ par champ et suspension après restauration. Les essais incluent la sortie immédiate du processus et un refus SQLite par limite de pages. | Refaire les interruptions sur un poste Desktop installé et sur un volume réellement saturé. |
| 3 · COL-013 à 018 · `21ce85d` | Même moteur pour Desktop et le binaire autonome. Le serveur refuse le second écrivain sur le même répertoire. Sauvegarde SQLite et restauration dans un répertoire distinct avec changement de génération. | Le proxy HTTPS local, un port occupé, le redémarrage du moteur et la restauration sont testés. La CI vérifie aussi la recréation du conteneur avec le même volume. Restent la veille et le proxy de déploiement. La restauration reste une commande locale. |
| 4 · COL-019 à 024 · `6ce6b02`, `939e833` | Aperçu des invitations, acceptation concurrente unique, profils de projet avec exceptions, appareils, récupération locale, transfert accepté par le destinataire et archivage. | Une révocation ne peut effacer une copie sur un appareil déconnecté. Tester le coffre système sur les trois plateformes. |
| 5 · COL-025 à 030 · `5b19488`, `8fde1ed` | Copie des tickets, commentaires et dépendances. Colonnes configurables avec limite, cycle des sprints, tâches et assignation. Bascule réversible vers le tableau partagé avec blocage des écritures locales dans Desktop, CLI et MCP. | Chaque poste choisit sa bascule. La recette à deux postes simulés contrôle la convergence après coupure. La validation sur deux installations reste ouverte. |
| 6 · COL-031 à 036 · `1a3b2c4`, `4a27c8c` | Historique, fusion, suivi Markdown sur demande, liens entre notes, fichiers reprenables et réimport atomique dans un projet privé. Vérification du refus d’une archive altérée et du maintien des liens vers un sprint fermé. | Le suivi dure le temps de l’ouverture de la vue. L’export exclut Git, discussions, portail, accès et historique. Vérifier les secrets saisis en texte libre. Les transferts nécessitent le serveur. |
| 7 · COL-037 à 042 · `0126671`, `e467524` | Fils indépendants, annuaire à inscription mutuelle entre invités, salons, messages privés, pièces jointes filtrées et copie du texte. Présence volontaire, mentions, lecture et sourdine par salon. Les brouillons de discussion sont suspendus après changement de politique. | La reprise de la vue et du compteur de notifications est simulée. Vérifier la présence et les notifications après une vraie veille. |
| 8 · COL-043 à 049 · `92df070`, `1125c74`, `4b76ed9`, `c4a68ce` | Portail intégré, double envoi, correction, validation par version, envoi et récupération d’un fichier, profils et accès Git. Chrome avec deux sessions isolées, clavier, largeur de 320 pixels et zoom de 125 %. | Le Web exige une connexion. Tester les autres navigateurs et un vrai appareil mobile derrière le proxy. |
| 9 · COL-050 à 054 · `96067e8` | Accès dépôt par dépôt, clonage choisi, récupération groupée, références sur un ticket, copie Markdown en lecture seule et mandat d'une heure pour CLI et MCP. Les tests couvrent le retrait de droits et le refus d'une deuxième prise. | La correspondance entre un clone et l'URL de forge est confirmée par l'utilisateur. Deux processus CLI concurrents obtiennent un seul mandat confirmé. Deux serveurs Git HTTP locaux permettent de simuler une panne partielle. Les API et l’authentification de forges distantes restent à tester. |

## Architecture technique stabilisée

- Le serveur ne publie aucun projet existant au démarrage. La collaboration reste strictement opt-in. Une copie envoyée dans un module est visible par les lecteurs de ce module ; pour isoler deux clients externes, créer un projet distinct par client.
- Desktop maintient un superviseur de notification temps réel (`/api/v1/wait` en arrière-plan côté Rust émettant `nooki:collab-changed`, complété par `/api/v1/watch` WebSocket avec authentification `Cookie` ou `Bearer`), éliminant l'ancienne scrutation HTTP à 1,5 seconde. La barre des tâches (Tray) affiche le nombre d'abonnés actifs et protège la fermeture de l'hôte intégré.
- Le schéma SQLite `v2` stocke 0 octet de Base64 en base : les pièces jointes sont assemblées dans `blobs/staging/` puis scellées de façon atomique sous `blobs/<projet>/<sha256>.bin` (migration automatique `v1 → v2` avec sauvegarde `server.v1.bak.sqlite`) et servies en flux binaire direct via `/api/v1/files/{project}/{id}` (`nosniff`, `CSP: sandbox`). Les plafonds sont configurables via `NOOKI_MAX_FILE_BYTES` (défaut 9 Mo, jusqu'à 100 Mo) et `NOOKI_PROJECT_QUOTA_BYTES` (défaut 128 Mo, 2 Go dans `crates/nooki-server/compose.prod.yaml`).
- Les sauvegardes `.tar` incluent `manifest.json`, `server.sqlite` et `blobs/`, vérifiés par `SHA-256` lors de `restore` et `nooki-server doctor`. Les reçus d'idempotence de plus de 90 jours sont compactés automatiquement. Un changement de génération du serveur suspend les opérations locales non acquittées afin que l'utilisateur contrôle ses brouillons avant renvoi.

## Vérifications locales

Lors de la première campagne sur Windows avec Rust stable GNU et Node 22, les 185 tests Rust et les 117 tests Vitest sont passés. Le test de transfert contrôle le gel, le refus d'une copie incomplète, l'invalidation de la session précédente et la récupération de l'identité de l'invité. La vérification du format Rust, Clippy sur l'espace de travail, ESLint et la compilation de production de l'interface ont réussi. Le contrôle Windows GNU passe sans avertissement de liaison après la correction `305a4aa`. Les ressources de l’exécutable Desktop et des trois binaires de test Desktop contiennent un seul manifeste d’application. Il conserve les contrôles communs de Tauri, le niveau `asInvoker` et le support des chemins longs de MinGW. Aucun installateur n'a été validé.

Pour reproduire les contrôles avec les dépendances du dépôt installées, exécuter depuis la racine du dépôt les commandes suivantes.

```sh
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
cargo test --locked -p nooki-server --test reconnect -- --nocapture
cargo test --locked -p nooki-server --test two_sites -- --include-ignored --nocapture
cargo test --locked -p nooki-desktop --test collaboration_git
npm run lint
npm test
npm run build
cargo build --locked -p nooki-server -p docnook-cli
node scripts/collaboration-https.mjs
node scripts/test-collaboration.mjs --browser --archive
node scripts/test-collaboration.mjs --load --measure-web
```

Le contrôle HTTPS utilise OpenSSL disponible dans le chemin de recherche ou désigné par la variable `OPENSSL`. Il crée une clé et un certificat éphémères pour la boucle locale. Il n’installe aucun certificat dans le système. Utiliser Node 22.18 ou ultérieur de la série 22 pour charger le module TypeScript d’export et Chrome pour les deux commandes de validation du portail.

### Scénarios complémentaires

| Recette | Vérification locale | Résultat observé |
| --- | --- | --- |
| R05 | Version incompatible, coupure après validation serveur et interruption entre deux pages | La CLI et le portail n’envoient aucun contenu au serveur incompatible. La reprise retrouve les changements survenus des deux côtés de la limite de page. |
| R06 et R07 | Serveur autonome derrière un proxy HTTPS local | Refus du certificat non approuvé, d’un domaine incorrect et d’une origine Web étrangère. Connexion WSS avec session sécurisée, diagnostic de port occupé et reprise après arrêt brutal. |
| R08 à R10 et R18 | Retrait suivi d’une réinvitation pendant la déconnexion, expiration des invitations et de la présence | Une nouvelle adhésion impose une confirmation des brouillons précédents. Une invitation annulée ou expirée échoue. La fermeture de la messagerie efface les anciens statuts de présence. |
| R11, R14, R15 et R24 | Deux répliques, tickets de même titre, tâche cochée hors ligne, fusion et restauration d’une page, archivage | Numéros et commentaires distincts, tâche liée identique sur les deux répliques, historique préservé et écriture refusée en archive. |
| R13 | Exécution du module d’export Desktop puis import par le binaire sur une base vierge | Le premier essai a trouvé la copie d’une demande client dans l’archive. Après `d36889d`, les six éléments attendus, les liens et la pièce jointe sont relus sans cette copie ni les données privées du jeu d’essai. |
| R19 et R20 | Chrome hors connexion puis perte de la réponse après enregistrement et retrait de l’invité | Saisie conservée dans l’onglet, même clé au renvoi, un seul ticket, vue vidée après révocation. |
| R22 | Deux dépôts Git locaux avec fichiers indexés et modifications non indexées | Les deux versions validées sont liées au ticket. L’invité voit un seul dépôt. Index et fichiers restent inchangés. |

### Charge du serveur autonome

Le script `test-collaboration.mjs` démarre le serveur autonome sur une adresse locale avec un répertoire temporaire, exécute le client Web sous jsdom, puis utilise la CLI et MCP. Le test de charge de `c4a68ce` ajoute trois passages. À chaque passage, cinq sessions du même compte alimentent deux projets avec 1 000 tickets et 100 pages. Chaque description ou corps de page contient 256 octets. Un lecteur suspend sa lecture pendant 100 modifications et reprend par curseur. L’émetteur rejoue aussi les 100 opérations.

| Passage sur AMD Ryzen 7 5800X, binaire de développement | Création des 1 100 objets | 100 éditions avec lecture et affichage | Lecture HTTP p95 | Présence du titre dans Chrome p95 | Doublons après rejeu |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 059 ms | 2 161 ms | 2 ms | 28 ms | 0 |
| 2 | 3 035 ms | 2 170 ms | 2 ms | 27 ms | 0 |
| 3 | 3 038 ms | 2 124 ms | 2 ms | 26 ms | 0 |

Le lecteur a récupéré les 100 changements à chaque passage. La première tentative, avec reconstruction de 500 formulaires par modification, a été interrompue lorsque le processus de rendu de Chrome a approché 3 Go de mémoire. Les trois mesures ci-dessus utilisent des pages de 25 éléments et une lecture différentielle. Le délai Chrome va de la confirmation HTTP à la détection du nouveau titre dans le DOM sur la même machine. Il ne mesure ni le rendu physique ni un réseau distant. Sur une deuxième série de trois passages, le pic observé pour un processus Chrome individuel a atteint 162,4 Mo et celui du serveur 17,2 Mo. Il s’agit du maximum des pics de mémoire résidente observés sous Windows, sans additionner les processus de Chrome. Sur cette série le p95 du délai Chrome allait de 26 à 29 ms.

Après l’ajout de la vérification de protocole et des contrôles d’accès, trois nouveaux passages sur `d36889d` ont donné des p95 Chrome de 36, 45 et 44 ms. Le lecteur a retrouvé les 100 changements à chaque passage, sans doublon. Les pics observés étaient de 165,5 Mo pour un processus Chrome individuel et de 18,2 Mo pour le serveur. Des compilations tournaient aussi sur le poste, ce qui limite la comparaison des temps. Sous Windows, terminer les parcours navigateur et charge avant de reconstruire le binaire du serveur.

### File locale et hébergement intégré

Le test `reconnect` utilise la file SQLite et le moteur embarqué avec un vrai port local, sans fenêtre Tauri. Il arrête le service, crée 100 tickets de 256 octets de description, ferme puis rouvre la file et le service, rejoue la première requête, sauvegarde puis restaure le projet dans un nouveau dossier. Une seconde réplique vide doit retrouver les 100 objets à l’identique, champs et révisions compris.

| Passage | Écriture dans la file p95 | Reprise des 100 tickets | Restauration de 385 024 octets |
| --- | ---: | ---: | ---: |
| 1 | 4,35 ms | 724 ms | 18,15 ms |
| 2 | 4,15 ms | 711 ms | 17,97 ms |
| 3 | 4,10 ms | 704 ms | 18,07 ms |

Ces mesures excluent le temps de saisie, le passage par l’interface et le démarrage du service. Le pilote reste réservé aux essais. La cible de délai entre deux postes et la stabilité de l’application installée restent à vérifier.

### Deux postes simulés et réseau distant

Sur le commit `9932794`, la suite Windows est passée avec 193 tests Rust et 118 tests Vitest. Le profil de charge à deux postes, exécuté séparément, a également réussi.

Le test `two_sites` exécute le même cycle de synchronisation que la commande Desktop. Deux comptes du même projet disposent chacun d’une file SQLite, d’une session et d’un relais HTTP sur la boucle locale. Le relais ajoute un délai fixe à chaque trajet, soit 8 ms aller-retour pour A et 70 ms pour B, en plus du temps de traitement. La base locale est rouverte à chaque cycle. Les arrêts du serveur intégré sont réels. Le coffre système, le redémarrage de l’interface et le réseau physique restent hors de ce test.

| Recette | Perturbation | Contrôle |
| --- | --- | --- |
| R05 et R11 | AET-142 en révision 8, arrêt du serveur, deux éditions et deux commentaires, reprise A puis B et B puis A | Le relais remplace la première réponse acceptée de B par une erreur HTTP 502. La même clé repart deux fois au total. Les deux postes et le serveur retrouvent la révision 10, deux commentaires distincts et des files vides sur les postes. |
| R09 | Retrait et réinvitation de B pendant sa déconnexion | Le relais ne reçoit aucune écriture du brouillon avant le renvoi volontaire. |
| R11 et R12 | Deux créations pour une place, deux statuts incompatibles, nouvelle modification pendant l’arbitrage, suppression contre édition | Les commentaires attendent leur parent. Le ticket témoin continue à se synchroniser. La comparaison suit la dernière révision et un ticket supprimé reste supprimé. |
| R18 | Saut d’horloge de huit heures dans la vue React, puis deux événements de reconnexion | Avec les réponses natives simulées, un seul appel forcé est émis. Le compteur reste à une notification et la fermeture de la vue rend la main au traitement en arrière-plan. |
| R22 | Deux origines Git HTTP, interruption de l’une pendant une récupération groupée, puis retour sur un autre port | L’autre référence distante avance. La branche locale, l’index et le fichier de travail restent intacts. |

Le profil R23 est lancé explicitement par la CI Linux. L’option `--include-ignored` ci-dessus l’ajoute aux six scénarios courants. Sur Windows, au premier passage sur le Ryzen 7 5800X en mode développement, A a vidé la file de 100 tickets en 3,71 s. Après reconnexion, B a rattrapé les deux pages en 389 ms. Sur les 100 éditions suivantes, le p95 du cycle de lecture immédiat de B était de 306 ms. La mesure commence à la fin du cycle de A et s’arrête au retour de la synchronisation de B. Elle exclut le délai de scrutation et l’affichage. La cible de deux secondes à l’écran reste à qualifier.

### Validation distante

Sur le commit `ccbde84`, la [CI GitHub Actions](https://github.com/JessicaMalle/nooki/actions/runs/53172419148) a validé ses six jobs. Sur Ubuntu, le [test Docker Compose](https://github.com/JessicaMalle/nooki/actions/runs/53172419148/job/164657354736) a construit l’image, vérifié le protocole et le portail puis recréé le conteneur avec le même volume. La réponse de `/api/v1/capabilities` est restée identique. Ce contrôle vérifie la persistance de l’identité de l’instance. Les données métier et les fichiers font l’objet de tests distincts.

Le [job Rust Linux](https://github.com/JessicaMalle/nooki/actions/runs/53172419148/job/164657354388) a exécuté Clippy, la suite Rust et les parcours HTTPS, Chrome, CLI, MCP et archive. Les jobs macOS et Windows de cette CI se limitent aux transferts natifs du module SSH. L’audit de dépendances et la préparation de la publication sont des workflows indépendants de ces six jobs.

La CI exécute maintenant les six scénarios de synchronisation sur Linux, Windows et macOS. Le contrôle HTTPS et celui de Docker partagent le même scénario de persistance. Après une première interruption, le ticket rejoué doit rester unique et le transfert reprend à l’offset confirmé. Après une seconde interruption, la page complète et les octets téléchargés sont comparés aux originaux. Le test Docker vérifie que chaque recréation change l’identifiant du conteneur et conserve l’identité de l’instance sur le même volume. Les essais de charge à cinq sessions font trois passages sur le serveur autonome et trois sur Docker. Seul le serveur autonome mesure l’apparition du titre dans le DOM de Chrome.

La veille et la reprise de l’application installée, le coffre système, un réseau distant réel, les forges authentifiées et deux postes Desktop physiques restent à tester avant une utilisation avec des données sensibles.
