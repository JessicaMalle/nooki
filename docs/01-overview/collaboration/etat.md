---
title: État du pilote Nooki Collaboration
icon: 🧪
status: review
order: 9
tags:
  - collaboration
  - recette
---

[Prise en main](../../03-guides/collaboration.md) · [Feuille de route](feuille-de-route.md) · [Tickets](tickets.md) · [Recette](recette.md)

## Ce que l'on peut essayer

Créer un projet sans Git, y rattacher plusieurs dossiers, puis ouvrir **Équipe** depuis la fenêtre principale. Pour un premier essai, créer une équipe sur le serveur intégré avec des données fictives. Ouvrir le portail dans un navigateur avec une invitation limitée au projet. Éditer un ticket sur Desktop en coupant le serveur, relancer le service et observer la file.

Les neuf lots ont une implémentation dans le dépôt. La qualification de la livraison reste ouverte. Les tests de domaine vérifient des comportements isolés et les tests d'intégration utilisent un serveur temporaire. Ils ne valident pas à eux seuls les 24 parcours de bout en bout.

## Couverture par lot

| Lot et premier commit | Comportement exercé ou disponible | Limites et contrôle restant |
| --- | --- | --- |
| 1 · COL-001 à 006 · `abb95b3` | Projet sans dépôt avec répertoire interne privé, dossier existant ou plusieurs racines. Sauvegarde v1, inventaire et retour à zéro dépôt pour un projet géré. Les tests couvrent les homonymes, un échec avant migration, deux lectures successives, un déplacement et les fichiers conservés. | Le dossier principal historique reste le point d'ancrage des projets existants. Seuls les dossiers supplémentaires se détachent. Rejouer R01 à R03 avec deux fenêtres et de vrais clones sur les trois systèmes. |
| 2 · COL-007 à 012 · `335c6b9` | File SQLite par serveur, compte et projet, dépendances, reprise, comparaison à trois versions et suspension après restauration. Les tests rouvrent la base après interruption et vérifient le retour arrière transactionnel. | Simuler un disque plein et une extinction réelle. Le choix de résolution porte sur une version entière après fusion des champs indépendants. |
| 3 · COL-013 à 018 · `21ce85d` | Même moteur pour Desktop et le binaire autonome. Le serveur refuse le second écrivain sur le même répertoire. Sauvegarde SQLite et restauration dans un répertoire distinct avec changement de génération. | Vérifier le conteneur, le certificat du proxy, la veille, le redémarrage de l'hôte intégré et les temps de restauration. La restauration reste une commande locale. |
| 4 · COL-019 à 024 · `ceaf1e0` | Invitations à usage unique, droits par module, association et retrait d'un appareil, récupération locale de compte, ajout d'un deuxième projet au même compte, transfert de responsabilité et archivage. | Les niveaux se règlent directement. Les profils personnalisés et la prévisualisation d'invitation restent à compléter. Une révocation ne peut effacer une copie sur un appareil déconnecté. |
| 5 · COL-025 à 030 · `e3fb5a8` | Sélection de tickets, de commentaires et de dépendances dans une transaction locale. Tableau partagé, limite de trois tickets en cours, tâches copiées, assignation et lien au ticket. | Le tableau partagé reçoit une copie. Le tableau local reste modifiable par Desktop, CLI et MCP. Les colonnes sont fixes et les sprints sont des libellés. La bascule exclusive et la gestion complète des sprints restent à réaliser. |
| 6 · COL-031 à 036 · `a00ec79` | Pages et notes Markdown, recherche locale, historique, fusion de paragraphes, transfert reprenable, contrôle d'empreinte, export JSON avec manifeste et fichiers. Gel des écritures, restauration isolée et récupération du même compte. | Pas de réimport complet de cet export ni de réécriture automatique des liens dans le texte. La bascule entre hôtes se pilote en ligne de commande. Les fichiers à télécharger nécessitent le serveur. |
| 7 · COL-037 à 042 · `b833de5` | Fils indépendants de la messagerie, salons de projet, destinataires privés, texte copié vers le tableau ou les tâches, présence volontaire, mentions et lecture synchronisée. | Le silence est défini par projet. Les pièces jointes dans les messages, les restrictions fines d'annuaire et les préférences par salon restent à compléter. |
| 8 · COL-043 à 049 · `6f1d66f` | Interface intégrée au serveur, portail par projet, demandes, décisions sur une version, historique, administration des droits, quota et journal filtré. Le test Web ouvre une invitation limitée et soumet deux clics pour une seule demande. | Le Web exige une connexion. Certaines opérations restent propres à Desktop, dont les transferts sortants vers le serveur et l'administration des accès Git. La recette mobile, clavier et zoom reste à effectuer dans des navigateurs réels. |
| 9 · COL-050 à 054 · `96067e8` | Accès dépôt par dépôt, clonage choisi, récupération groupée, références sur un ticket, copie Markdown en lecture seule et mandat d'une heure pour CLI et MCP. Les tests couvrent le retrait de droits et le refus d'une deuxième prise. | La correspondance entre un clone et l'URL de forge est confirmée par l'utilisateur. Vérifier les opérations avec plusieurs forges et deux processus agents réellement concurrents. |

## Choix techniques du pilote

- Le serveur ne publie aucun projet existant au démarrage. La collaboration reste facultative. Une copie envoyée dans un module est visible par les lecteurs de ce module. Pour séparer des clients, utiliser des projets distincts.
- Desktop interroge le serveur en HTTP toutes les 1,5 seconde pour la vue partagée ouverte, et toutes les 15 secondes pour les projets déjà consultés en arrière-plan. Le Web vérifie les changements toutes les 10 secondes quand la consultation est inactive. Le signal WebSocket proposé dans le cahier des charges reste à étudier.
- Les fichiers sont stockés en base64 dans SQLite. Le plafond est de 9 000 000 octets par fichier et de 128 000 000 octets encodés par projet. Ce choix facilite la sauvegarde du pilote et augmente l'espace utilisé. Reprendre un transfert en sélectionnant le même fichier.
- Un changement de génération du serveur suspend les opérations locales non acquittées. Après une restauration, rétablir les accès et contrôler les brouillons avant renvoi. La sauvegarde du serveur ne contient pas les brouillons des appareils.

## Vérifications locales

Sur Windows avec Rust stable GNU et Node 22, les 169 tests Rust et les 113 tests Vitest sont passés. Le test de transfert contrôle le gel, le refus d'une copie incomplète, l'invalidation de la session précédente et la récupération de l'identité de l'invité. La vérification du format Rust, Clippy sur l'espace de travail, ESLint et la compilation de production de l'interface ont réussi. L'éditeur de liens Windows a émis un avertissement de fusion de manifestes pour le binaire de test Desktop. Aucun installateur n'a été validé.

Pour reproduire les contrôles avec les dépendances du dépôt installées, exécuter depuis la racine du dépôt les commandes suivantes.

```sh
cargo fmt --all -- --check
cargo clippy --locked --workspace --all-targets -- -D warnings
cargo test --locked --workspace
npm run lint
npm test
npm run build
cargo build --locked -p nooki-server -p docnook-cli
node scripts/test-collaboration.mjs --load
```

Le dernier script démarre le binaire autonome sur une adresse locale avec un répertoire temporaire, exécute le client Web sous jsdom, puis utilise la CLI et MCP. L'option `--load` ajoute trois passages, mesurés ici sur le serveur du commit `d56de68`. À chaque passage, cinq sessions du même compte alimentent deux projets avec 1 000 tickets et 100 pages. Chaque description ou corps de page contient 256 octets. Un lecteur suspend sa lecture pendant 100 modifications et reprend par curseur. L'émetteur rejoue aussi les 100 opérations.

| Passage sur AMD Ryzen 7 5800X, binaire de développement | Création des 1 100 objets | 100 éditions et lectures immédiates | Lecture HTTP après confirmation, p95 | Doublons après rejeu |
| --- | ---: | ---: | ---: | ---: |
| 1 | 4 402 ms | 545 ms | 2 ms | 0 |
| 2 | 4 061 ms | 485 ms | 2 ms | 0 |
| 3 | 3 814 ms | 474 ms | 2 ms | 0 |

Le lecteur a récupéré les 100 changements à chaque passage. La mesure de lecture immédiate exclut l'attente entre deux interrogations, le rendu et le réseau distant. Elle ne permet pas de conclure sur le délai d'affichage visé dans R23. Mesurer aussi la mémoire, les fichiers binaires et la latence locale de Desktop sur plusieurs appareils avant diffusion.

Docker et Podman n'étaient pas disponibles sur la machine de test. La CI prévoit un démarrage et une recréation du conteneur avec le même volume. Son exécution reste à confirmer. Les essais sur macOS, Linux, un réseau distant et deux installations réelles de Desktop restent nécessaires avant de proposer cette version à des équipes utilisant des données sensibles.
