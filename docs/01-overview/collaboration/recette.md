---
title: Plan de recette et critères de qualité
icon: 🧪
status: review
order: 8
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Feuille de route](feuille-de-route.md) · [Fiches de réalisation](tickets.md)

## Préparer une recette reproductible

Utiliser des données fictives et des dossiers jetables. Noter les versions de Desktop, du serveur, du navigateur et du schéma, la configuration matérielle et le mode réseau. Refaire les scénarios connectés sur l'hôte Desktop puis sur Docker avec un jeu de données réinitialisé.

- Deux postes A et B, un navigateur C à profil vierge et une seconde instance sans lien avec la première. Simuler une coupure de A seul, de B seul puis de l'hôte, avec redémarrage possible avant reprise.
- Équipe Studio, projet Aetherloom, projet restreint Orion et équipe homonyme sur l'autre instance. Reprendre [les quatre identités et leurs droits](permissions.md). Ajouter un mandat agent uniquement pour R22.
- Un dossier sans Git, deux clones avec des changements non publiés, un tableau privé et un tableau suivi dans Git. Ajouter un commentaire, une pièce jointe, un carnet personnel et une référence masquée.
- Avant chaque test, noter les identifiants, les révisions et le nombre d'objets visibles par compte. À la fin, comparer serveur, vues locales et résultats attendus, en excluant les différences de droits légitimes.

## Traçabilité des décisions produit

| Décision du [cahier des charges](index.md) | Tickets de référence | Contrôles de bout en bout |
| --- | --- | --- |
| D1 · Deux hébergements autonomes | COL-013 à COL-019, COL-036, COL-043, COL-048 | R05, R06, R07, R21, R23 |
| D2 · Espaces personnels et équipes | COL-004, COL-019, COL-020, COL-029, COL-033 | R01, R14, R15, R24 |
| D3 · Invitations et permissions | COL-021 à COL-024, COL-034, COL-050, COL-054 | R08, R09, R10, R16, R22 |
| D4 · Projet indépendant des dépôts | COL-001 à COL-006, COL-025, COL-050 à COL-053 | R01, R02, R03, R13, R22 |
| D5 · Travail hors ligne | COL-007 à COL-014, COL-024 à COL-036 | R04, R05, R09, R11 à R16, R21 |
| D6 · Discussions et messagerie | COL-037 à COL-042, COL-045 | R17, R18 |
| D7 · Accès Web | COL-043 à COL-049 | R07, R08, R18, R19, R20, R23 |

## Parcours de référence du premier pilote

Jessica et Thomas partent du ticket AET-142, révision 8, priorité normale et statut « En cours ». Couper le serveur. Jessica renomme le ticket et ajoute un commentaire. Thomas change la priorité et en ajoute un autre. Fermer puis rouvrir Desktop sur B pendant la coupure. Rallumer le serveur, faire arriver A puis B et perdre volontairement la réponse au premier envoi de B.

**Résultat attendu.** Après reprise automatique, le titre de Jessica, la priorité de Thomas et deux nouveaux commentaires figurent une seule fois sur A, B et le serveur. Les files sont vides et aucune commande Git n'a été exécutée. Refaire dans l'ordre B puis A, puis avec deux statuts incompatibles. Ce dernier essai nécessite un arbitrage visible. Le second ticket témoin continue à se synchroniser.

## Scénarios de validation

| ID | Manipulation | Résultat observable |
| --- | --- | --- |
| R01 | Créer hors ligne deux projets homonymes sans chemin. Relancer Desktop et demander un terminal. | Identités distinctes, données conservées, choix explicite du dossier, aucun compte ni réseau requis. |
| R02 | Migrer les anciens espaces, interrompre avant validation, rétablir et migrer deux fois. | Identifiants, groupes, liens et contenus préservés, aucune duplication ni modification des clones. |
| R03 | Passer de zéro à deux dépôts, utiliser deux fenêtres, déplacer un clone puis détacher les deux. | Cible correcte par fenêtre, aucune commande implicite sur l'autre dépôt, échec isolé et fichiers conservés. |
| R04 | Éditer sans réseau, tuer l'application après confirmation locale, simuler un disque plein puis reprendre. | Une seule intention par changement validé, erreur visible pour l'écriture impossible, autres objets traités. |
| R05 | Couper la réponse après validation serveur, rejouer, interrompre la pagination puis expirer le curseur. Essayer un protocole incompatible. | Effet unique, aucune lacune, brouillons préservés, refus de version avant envoi du contenu. |
| R06 | Démarrer chaque hôte, vérifier l'écoute, le port occupé, le certificat, la veille, la fermeture réelle et la persistance. | Accès distant uniquement après configuration, reprise sans perte et diagnostic compréhensible. |
| R07 | Initialiser le propriétaire, retirer une session, tenter une administration hors mandat et relire le diagnostic. | Initialisation unique, appareils isolés, refus côté serveur et absence de secret ou texte privé dans les traces. |
| R08 | Pour chaque rôle, consulter par navigation, URL, recherche, export et flux. Fermer un module puis modifier simultanément le profil. | Aucune fuite de titre, présence ou compteur. Les refus priment et une politique périmée ne remplace pas la courante. |
| R09 | Retirer un invité pendant son édition hors ligne. Rétablir la connexion, puis le réinviter. | Aucun envoi interdit ni nouvelle donnée révélée, index actualisé, brouillon isolé, reprise volontaire uniquement. |
| R10 | Prévisualiser une invitation, l'accepter simultanément sur deux appareils, puis essayer des liens expirés ou révoqués. | Un seul usage effectif, aucune adhésion supplémentaire et aucun accès à Orion. |
| R11 | Jouer le parcours de référence, créer deux tickets hors ligne avec commentaires et viser la dernière place d'une colonne. | Références uniques, liens corrects, une seule place attribuée, convergence après arbitrage. |
| R12 | Modifier un même champ, supprimer contre modifier, puis intervenir une troisième fois pendant l'arbitrage. | Comparaison mise à jour, pas de réapparition automatique, autre objet synchronisé et résolution historisée. |
| R13 | Annuler puis reprendre l'import du tableau choisi. Exporter sur une installation vierge lorsque le lot 6 est livré. | Aucun tableau privé publié, aucune double écriture, commentaires et références permis relisibles. |
| R14 | Copier une tâche personnelle dans le projet, l'attribuer, la cocher hors ligne et consulter le ticket lié. | Seule la copie sélectionnée est partagée. L'état confirmé est identique sur les deux postes. |
| R15 | Éditer deux paragraphes puis la même ligne, restaurer une version et suivre un lien privé. Au lot 9, publier une page Git. | Fusion indépendante, chevauchement signalé, historique intact, titre privé absent et copie Git en lecture seule. |
| R16 | Couper un transfert, reprendre, dépasser le quota puis retirer l'accès avant finalisation. | Aucune publication partielle, reprise à la dernière position valide et récupération de l'espace réservé. |
| R17 | Commenter sans messagerie, ouvrir puis fermer les salons, retirer un participant et convertir un message privé en tâche. | Fils contextuels actifs, messages suspendus, pas de transfert automatique du fil ni des notes internes. |
| R18 | Mentionner un membre, couper le réseau, rejouer l'événement, activer invisible puis rouvrir le Web. | Notification unique, lecture cohérente, présence expirée ou masquée, préférences respectées. |
| R19 | Ouvrir le lien depuis un navigateur sans Desktop, éditer les modules, couper l'hôte puis réessayer. | Seuls les modules accordés sont disponibles. Aucun pont natif, aucun faux succès pendant la panne. |
| R20 | En vue mobile, créer deux fois la même demande par double clic, demander une correction, valider une autre version. | Un ticket, réponses liées aux bonnes versions, aucun accès aux estimations ou commentaires internes. |
| R21 | Restaurer une copie incomplète puis une copie valide. Au lot 6, déplacer l'hôte avec un poste absent. | Première restauration refusée, seconde contrôlée, une seule instance active et reprise des écarts sans rejeu aveugle. |
| R22 | Relier plusieurs dépôts, contrôler la vue invitée puis lancer deux prises de ticket et révoquer un mandat. | Dépôt masqué invisible, une attribution confirmée et aucune publication après révocation. |
| R23 | Exécuter le profil de charge ci-dessous et interrompre un client lent pendant la mesure. | Mesures par hôte, aucun événement perdu après reprise, mémoire et files bornées. |
| R24 | Basculer entre deux comptes et des équipes homonymes, tenter de quitter comme dernier responsable, transférer la responsabilité puis archiver le projet. | Aucun mélange entre instances. Le départ exige un successeur. L'archive conserve la lecture et les clones, sans accepter d'écriture. |

## Objectifs mesurables proposés

Ces valeurs sont des hypothèses de dimensionnement à éprouver, sans engagement de performance. Sur réseau local, utiliser cinq sessions actives, deux projets, mille tickets et cent pages. Faire trois passages sur chaque hôte et noter machine, version et taille des contenus. Séparer transferts binaires et opérations de texte.

| Mesure | Cible initiale |
| --- | --- |
| Du clic à la confirmation locale durable sur Desktop, 100 éditions de texte | 95e percentile inférieur à 250 ms |
| De la confirmation serveur à l'apparition sur le second poste connecté, 100 éditions | 95e percentile inférieur à 2 s |
| Reprise de 100 modifications de texte indépendantes après retour du réseau | Moins de 30 s après rétablissement de la session |
| Rejeu de 100 opérations déjà acceptées | Aucun effet ni commentaire en double |
| Migration d'un jeu connu puis restauration dans un répertoire vierge | Tous les identifiants et contenus attendus retrouvés, temps et espace disque consignés |

## Avant de déclarer une livraison prête

- Rattacher à chaque fiche les tests de domaine, d'intégration ou d'interface adaptés et les résultats des cas de refus. Tester les mêmes contrats avec le client Desktop et le Web dès sa disponibilité.
- Rejouer les parcours Desktop sur Windows, macOS et Linux, le navigateur à largeur mobile et bureau, au clavier et avec agrandissement. Vérifier les messages de conflit sans dépendre de la couleur.
- Vérifier sur un jeu de test le mode personnel seul, les commandes Git existantes et l'absence de changement dans les chemins, l'index, les paramètres privés et les secrets.
- Bloquer la diffusion en cas de perte silencieuse, de fuite entre utilisateurs, de restauration impossible ou de mutation non autorisée. Pour les objectifs de performance, consigner les écarts et la décision de correction ou de révision.
- Joindre au rapport le scénario, la version, l'hébergement, les préconditions, le résultat observé, les anomalies et les preuves expurgées. Cette page spécifie des essais futurs. Elle ne constitue pas un rapport d'exécution.
