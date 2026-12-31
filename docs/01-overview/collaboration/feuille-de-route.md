---
title: Feuille de route et critères de livraison
icon: 🗓️
status: review
order: 6
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [54 tickets](tickets.md) · [Recette](recette.md) · [État du pilote](etat.md)

## Proposition de séquencement

Commencer par un projet qui fonctionne sans dépôt, puis éprouver la synchronisation sur un ticket. L'étape décisive consiste à fermer le serveur au milieu de deux éditions et à observer la reprise. Reporter la généralisation des échanges aux autres modules jusqu'à ce que le même exercice réussisse sur Desktop intégré et Docker.

| Lot et fiches | Résultat à démontrer | Condition de passage |
| --- | --- | --- |
| [Lot 1](tickets.md#lot-1) · COL-001 à COL-006 | Ouvrir un ancien projet, en créer un sans chemin et lui associer deux clones | Migration répétable et réversible, aucune modification Git induite |
| [Lot 2](tickets.md#lot-2) · COL-007 à COL-012 | Modifier hors ligne, redémarrer et inspecter la file avec un serveur simulé | Aucun acquittement prématuré, convergence des champs indépendants |
| [Lot 3](tickets.md#lot-3) · COL-013 à COL-018 | Démarrer les deux hôtes en environnement isolé et restaurer une sauvegarde | Même contrat réseau, même état restauré et arrêt propre |
| [Lot 4](tickets.md#lot-4) · COL-019 à COL-024 | Inviter un collègue sur un seul projet, déroger à un profil puis retirer les droits | Aucun contenu hors périmètre sur les canaux déjà livrés |
| [Lot 5](tickets.md#lot-5) · COL-025 à COL-030 | Déplacer des tickets et partager des tâches entre deux postes | Reprise après panne, arbitrage et import sans double publication |
| [Lot 6](tickets.md#lot-6) · COL-031 à COL-036 | Éditer des pages, partager un carnet et migrer l'hôte avec ses fichiers | Export relisible, reprise de transfert et bascule avec une seule instance en écriture |
| [Lot 7](tickets.md#lot-7) · COL-037 à COL-042 | Commenter sans messagerie puis ouvrir les salons et la présence | Aucun message interne transmis à un invité et aucune alerte en double |
| [Lot 8](tickets.md#lot-8) · COL-043 à COL-049 | Ouvrir une invitation Web, envoyer une demande, valider une version et administrer | Même visibilité sur Web et Desktop, parcours mobile utilisable, restauration et mesures consignées |
| [Lot 9](tickets.md#lot-9) · COL-050 à COL-054 | Lier plusieurs dépôts au même ticket et déléguer une intervention bornée | Aucun accès supplémentaire sur la forge, aucun agent hors mandat |

## Jalons et limites

**A — Projets locaux, lot 1.** Livraison autonome possible après R01 à R03. Permet de valider la migration avant d'introduire un serveur. Prévoir un retour à l'ancienne configuration pour les utilisateurs pilotes.

**B — Pilote Desktop, lots 1 à 5.** Les 30 tickets P0 portent sur le projet, les deux modes d'hébergement, la gestion d'accès, le Kanban et les tâches. Exécuter R01 à R14, R21 pour la restauration et R24. Utiliser uniquement des données de test avant le passage des contrôles d'accès. Le navigateur, la messagerie et le transfert assisté d'une instance ne sont pas requis à ce jalon.

**C — Collaboration avec accès Web, lots 6 à 8.** Les 19 tickets P1 complètent le pilote. Rejouer R01 à R21 et R23 à R24 sur les fonctions livrées. Vérifier la parité des deux hébergements. La publication de documentation issue de Git attend le lot 9. Le portail client simplifié et l'interface d'administration complète sont des propositions à confirmer avant de planifier COL-046 à COL-048.

**D — Extensions, lot 9.** Cinq tickets P2 à livrer séparément après les prérequis. Rejouer R03, R15 et R22 puis la suite complète. L'édition simultanée caractère par caractère, les connexions SSH partagées et la fédération demanderaient des décisions supplémentaires. Elles n'entrent pas dans ces 54 tickets.

## Par où commencer

1. **COL-001** fournit les exemples de projet Rust et TypeScript nécessaires à toutes les autres fiches.
2. **COL-002 et COL-003** sécurisent le retour arrière. En parallèle, **COL-004** rend observable le parcours sans dépôt et **COL-007** fixe les premiers échanges sur des données fictives.
3. **COL-005 et COL-006** terminent le premier jalon. Valider le choix du stockage et le format du journal avant de figer les migrations de COL-008 et COL-013.
4. Après le premier pilote, démarrer l'adaptateur Web COL-043 sans attendre tous les modules. Les lots indiquent l'ordre des démonstrations. Les prérequis de chaque fiche permettent de préparer certaines fonctions plus tôt.

## Risques à suivre

| Signal | Réponse prévue | Décision associée |
| --- | --- | --- |
| Des tickets locaux changent après la bascule | Comparer les sources, suspendre les nouveaux imports et présenter les écarts | Reporter le partage du tableau concerné |
| Une révocation laisse un résultat dans un index ou une notification | Bloquer la livraison du canal, corriger la vérification commune puis rejouer R08 et R09 | Aucune ouverture aux invités avant réussite |
| Des clients accumulent des opérations en conflit | Mesurer par type de donnée, rejouer les cas avec deux appareils puis simplifier le parcours | Évaluer l'édition simultanée seulement après mesure |
| Un hôte personnel reste inaccessible à distance | Tester depuis un second appareil, expliquer le réseau nécessaire et proposer une instance autonome joignable | Conserver l'absence de relais central |
| Le stockage dépasse les capacités de la machine | Mesurer pièces jointes, journal et sauvegardes séparément. Prévenir avant saturation | Ajuster quotas et rétention avant diffusion |

Chaque jalon donne lieu à une démonstration reproductible, un relevé des anomalies et une décision de poursuivre ou de corriger. Aucune date de sortie n'est engagée avant estimation avec l'équipe.
