---
title: Nooki Collaboration — Cahier des charges
icon: 🤝
status: done
order: 3
tags:
  - collaboration
  - specification
---

> [!NOTE]
> Les neuf lots du cahier des charges ainsi que la finalisation de production (Kanban unifié, flux temps réel, stockage binaire sur disque `v2`, archives `.tar` et déploiement HTTPS Caddy) sont livrés. Consultez [l'état de validation et les résultats des tests](etat.md) et le [guide d'utilisation et d'auto-hébergement](../../03-guides/collaboration.md).

## Résultat attendu

Une équipe peut gérer un projet sans dépendre d'un hébergeur Nooki. Une personne démarre un serveur depuis Desktop ou sur une machine dédiée. Elle donne à ses collègues accès aux modules de leur choix et invite un client sur un seul projet depuis son navigateur. Quand l'hôte éteint son ordinateur, les collègues continuent à travailler sur leurs données locales. Au retour du serveur, Desktop synchronise les changements et signale les décisions qui requièrent une intervention.

**Premier résultat à démontrer.** Sur deux ordinateurs et un serveur auto-hébergé, créer un projet sans Git, inviter une personne, modifier le même ticket hors ligne, reconnecter les deux postes et retrouver une version commune sans perdre de commentaire. Refaire le test avec l'autre mode d'hébergement. La [recette](recette.md) décrit les cas contradictoires et les refus d'accès.

## Lire le dossier

| Besoin | Document |
| --- | --- |
| Définir les parcours, les modules et la portée du Web | [Spécification fonctionnelle](fonctionnalites.md) |
| Déterminer ce qu'un invité, un membre ou un agent peut faire | [Rôles, permissions et exemples](permissions.md) |
| Faire évoluer le code actuel, les données et les interfaces | [Architecture et migration](architecture.md) |
| Traiter les modifications concurrentes, les coupures et les refus | [Protocole de synchronisation](synchronisation.md) |
| Déployer, protéger, sauvegarder et déplacer un serveur | [Hébergement et exploitation](exploitation.md) |
| Choisir le prochain incrément | [Feuille de route](feuille-de-route.md) et [tickets de réalisation](tickets.md) |
| Vérifier une livraison sur Desktop, Web et serveur | [Plan de recette](recette.md) |

## Décisions produit retenues

| Réf. | Engagement | Conséquence vérifiable |
| --- | --- | --- |
| D1 | Auto-hébergement exclusif, intégré à Desktop ou autonome avec Docker | Même protocole et même interface web dans les deux modes. Aucun compte, relais ou abonnement central obligatoire. |
| D2 | Espaces personnels et équipes indépendantes | L'utilisateur peut rester entièrement local ou rejoindre plusieurs équipes sur différents serveurs. |
| D3 | Invitations restreintes et droits individuels | L'équipe contrôle l'accès aux projets. Chaque projet sélectionne ses modules et les actions de chaque collaborateur. |
| D4 | Projet indépendant de Git | Zéro, un ou plusieurs dépôts peuvent se succéder sans changer l'identité, les tickets ou les membres du projet. |
| D5 | Architecture hybride et Desktop utilisable hors ligne | Les contenus téléchargés restent utilisables. Les modifications autorisées localement attendent une synchronisation automatique avec contrôle des conflits. |
| D6 | Deux formes de discussion | La messagerie d'équipe est facultative. Les fils liés à un objet restent disponibles selon les droits sur cet objet. |
| D7 | Interface web pour clients et collaborateurs | Un invité peut contribuer depuis un navigateur sans installer Desktop ni cloner de dépôt. |

## Limites du périmètre

- L'auto-hébergeur fournit la machine, la connectivité et les sauvegardes. Une invitation ne traverse pas à elle seule une box ou un pare-feu. Le Web et la présence dépendent de la disponibilité de l'hôte.
- Le mode personnel reste accessible sans connexion, sans compte et sans serveur lancé. L'activation de la collaboration ne publie aucun dossier, carnet ou historique privé par défaut.
- Les dépôts restent chez l'hébergeur Git choisi. Le serveur de collaboration ne prend en charge ni l'hébergement du code ni les droits de la forge. Le terminal, les identifiants, les sessions SSH et les paramètres de l'ordinateur restent locaux.
- Le fonctionnement hors ligne concerne les données déjà disponibles sur Desktop. Les changements de droits, l'acceptation d'invitations, les connexions distantes et la diffusion en direct attendent le serveur.
- Sont hors du premier cycle la fédération entre serveurs, le relais réseau exploité par Nooki, la visioconférence, l'édition simultanée caractère par caractère et l'exécution distante de commandes.

## Choix proposés à valider

Les décisions D1 à D7 fixent le cadre. Les détails d'implémentation, la répartition des lots et les profils ci-dessous sont des propositions. Les tests de la feuille de route permettent de les réviser avant de stabiliser les formats.

| Arbitrage | Proposition de départ | Moment de décision |
| --- | --- | --- |
| Stockage et transport | SQLite par instance, fichiers joints hors base, HTTP versionné et WebSocket pour signaler les changements | Avant le premier échange entre deux postes |
| Données de tickets déjà dans Git | Garder le fonctionnement local, proposer un import explicite lors du partage, éviter deux sources modifiables | Avant la migration d'un vrai tableau |
| Comptes et invités | Comptes locaux au serveur, invitation à usage unique, sans SMTP obligatoire | Avant l'ouverture du réseau |
| Visibilité client | Portail simplifié facultatif, demandes et livrables explicitement publiés, notes internes séparées | Avant la première recette client |
| Exploitation | Quotas, conservation, taille des fichiers et fréquence des sauvegardes à fixer après mesure sur une petite machine | Avant une diffusion à des équipes pilotes |
| Extensions | Profils réutilisables, actions groupées Git, métadonnées SSH partageables et coordination d'agents à évaluer séparément | Après validation des droits par module |
