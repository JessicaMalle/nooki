---
title: Backlog de réalisation — 54 tickets
icon: 🎫
status: review
order: 7
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Feuille de route](feuille-de-route.md) · [Scénarios R01 à R24](recette.md)

Ces fiches sont prêtes à planifier. Les références COL sont propres à ce document et stables si l'ordre change. Conserver cette référence dans le titre ou la description lors de la création d'une carte dans Nooki. Toutes les fiches sont initialement au backlog. Les dépendances désignent les prérequis techniques directs. Les jalons de publication relèvent de la feuille de route.

**Priorité proposée.** P0 pour le premier pilote Desktop, P1 pour l'offre collaborative avec Web, P2 pour les extensions. La taille relative M désigne un parcours ou composant délimité. L indique une intégration à décomposer en sous-tâches avant réalisation. Aucune durée ou affectation n'est présumée.

Pour terminer un ticket, exécuter son critère sur le livrable concerné et joindre la preuve à la carte. Si le scénario complet nécessite des lots ultérieurs, utiliser un test ciblé puis rejouer l'ensemble au jalon. Les contrôles transversaux figurent dans le [plan de recette](recette.md).

## Lot 1

**Projets indépendants de Git**

### COL-001 — Définir l'identité du projet

P0 · Taille M · Sans prérequis · Recette R01

Séparer projet, emplacement et dépôt dans les types Rust et TypeScript.

**Acceptation** — Un projet sans chemin passe l'aller-retour de sérialisation. Deux projets homonymes gardent des identifiants distincts.

### COL-002 — Inventorier les anciennes configurations

P0 · Taille M · Après COL-001 · Recette R02

Préparer un diagnostic local et une sauvegarde avant conversion.

**Acceptation** — Le rapport distingue espace privé, dépôt, dossier absent et carnet lié. L'aperçu ne modifie aucun fichier.

### COL-003 — Migrer sans déplacer les données

P0 · Taille L · Après COL-002 · Recette R02

Convertir les espaces existants et fournir un retour arrière.

**Acceptation** — Deux démarrages ne créent aucun doublon. Une panne simulée avant bascule permet de retrouver la configuration initiale.

### COL-004 — Créer un projet sans dépôt

P0 · Taille M · Après COL-001 · Recette R01

Adapter la création et les états vides des modules.

**Acceptation** — Un projet sans dossier se rouvre hors ligne. Le terminal demande un emplacement et aucun dépôt n'est initialisé.

### COL-005 — Associer plusieurs dépôts au projet

P0 · Taille M · Après COL-003, COL-004 · Recette R03

Ajouter, rattacher, déplacer et détacher les clones locaux.

**Acceptation** — Le passage de zéro à deux dépôts puis à zéro conserve les tickets et les fichiers. Deux remotes du même clone ne comptent que pour un dépôt.

### COL-006 — Sélectionner la cible des outils locaux

P0 · Taille M · Après COL-005 · Recette R03

Adapter Git, documentation versionnée et terminal à la sélection du dépôt.

**Acceptation** — Deux fenêtres visant des dépôts différents restent isolées. Une sélection obsolète bloque la commande et propose un rattachement.

## Lot 2

**Stockage local et protocole**

### COL-007 — Versionner les échanges

P0 · Taille M · Après COL-001 · Recette R05

Définir capacités, portées, mutations, réponses et erreurs dans des exemples communs.

**Acceptation** — Les deux langages lisent les mêmes exemples. Un protocole incompatible est détecté avant l'envoi des contenus.

### COL-008 — Installer le stockage local transactionnel

P0 · Taille L · Après COL-007 · Recette R04

Séparer base confirmée, modifications et file par instance et compte.

**Acceptation** — Après fermeture forcée, une édition validée et son intention existent ensemble. Un disque plein ne déclenche aucun faux succès.

### COL-009 — Ordonnancer les opérations locales

P0 · Taille M · Après COL-008 · Recette R04

Gérer dépendances, reprise, délais et annulation ciblée.

**Acceptation** — Un commentaire attend sa création parente. Un autre ticket part malgré une erreur sur le premier.

### COL-010 — Reconstituer une vue depuis le journal

P0 · Taille L · Après COL-007, COL-008 · Recette R05

Implémenter instantané paginé, curseur et application atomique avec un serveur simulé.

**Acceptation** — Un événement produit pendant la pagination apparaît une seule fois. Un curseur périmé conserve les brouillons.

### COL-011 — Comparer trois versions structurées

P0 · Taille M · Après COL-007 · Recette R12

Isoler la fusion par champ et les conflits de suppression.

**Acceptation** — Des champs indépendants fusionnent dans les deux ordres. Deux statuts incompatibles génèrent un conflit explicite.

### COL-012 — Afficher la file et les conflits

P0 · Taille M · Après COL-009, COL-010, COL-011 · Recette R04

Ajouter les états du projet et le panneau de diagnostic sur Desktop. Ouvrir la comparaison des versions depuis le détail.

**Acceptation** — Hors ligne, en attente, refus et conflit sont lisibles au clavier. Une tentative manuelle garde l'identifiant initial.

## Lot 3

**Deux modes d’hébergement**

### COL-013 — Créer le moteur d'instance

P0 · Taille L · Après COL-007 · Recette R05

Ouvrir la base serveur, migrer son schéma, exposer capacités et état local.

**Acceptation** — Deux lanceurs ne peuvent pas écrire sur la même base. Un schéma plus récent est refusé avant mutation.

### COL-014 — Acquitter une opération une seule fois

P0 · Taille L · Après COL-013 · Recette R05

Rendre atomiques mutation, événement, résultat et référence éventuelle. Signaler les changements et permettre la relecture depuis le curseur.

**Acceptation** — Après perte de réponse et redémarrage, la même requête produit un seul événement. Une clé réutilisée avec un autre contenu est refusée.

### COL-015 — Embarquer le service dans Desktop

P0 · Taille M · Après COL-013 · Recette R06

Intégrer démarrage explicite, état, fermeture et arrêt au cycle Tauri.

**Acceptation** — Aucun service au premier lancement. Fermer en arrière-plan conserve l'instance. Quitter prévient avant l'arrêt.

### COL-016 — Distribuer le service autonome

P0 · Taille M · Après COL-013 · Recette R06

Produire binaire, image, exemple Compose et guide de volume persistant.

**Acceptation** — L'instance redémarre avec ses données après remplacement du conteneur. Aucun environnement graphique n'est requis.

### COL-017 — Configurer l'origine et l'écoute

P0 · Taille M · Après COL-015, COL-016 · Recette R06

Préparer les deux hôtes pour HTTPS, diagnostic, WebSocket et ressources web locales. Ne pas ouvrir aux collaborateurs avant le contrôle des droits du lot 4.

**Acceptation** — Une origine non approuvée est refusée. Le guide différencie port occupé, certificat invalide et machine indisponible.

### COL-018 — Sauvegarder et restaurer l'instance

P0 · Taille L · Après COL-014, COL-016 · Recette R21

Créer un instantané cohérent, un manifeste et une restauration isolée.

**Acceptation** — Une copie incomplète échoue sans toucher à la source. Une restauration valide change la génération et conserve les UUID.

## Lot 4

**Équipes, invitations et droits**

### COL-019 — Gérer les identités locales

P0 · Taille L · Après COL-013 · Recette R07

Implémenter initialisation du propriétaire, sessions par appareil, retrait et récupération.

**Acceptation** — Le premier démarrage ne peut être repris à distance. Le retrait d'un appareil n'interrompt pas les autres.

### COL-020 — Naviguer entre les équipes

P0 · Taille L · Après COL-004, COL-019 · Recette R24

Créer équipes, groupes et projets sur Desktop. Afficher l'activité autorisée et distinguer retrait local, départ et archivage. Gérer le transfert de responsabilité avant départ.

**Acceptation** — Changer de compte ou de serveur ne mélange ni récents ni résultats, même pour des équipes de même nom. Archiver bloque les écritures sans supprimer les clones. Le dernier responsable ne peut partir sans successeur.

### COL-021 — Appliquer les droits côté serveur

P0 · Taille L · Après COL-020 · Recette R08

Centraliser le calcul équipe, projet, module, action et audience.

**Acceptation** — Les cas de la matrice passent sur lecture, écriture, liste, export et abonnement. Un invité ne peut pas étendre son mandat.

### COL-022 — Configurer les modules et les exceptions

P0 · Taille M · Après COL-021 · Recette R08

Construire la matrice de droits, l'aperçu et les contrôles de délégation.

**Acceptation** — Une exception « aucun » prévaut sur le profil. Modifier une ancienne version oblige à recharger la politique.

### COL-023 — Inviter sur des projets précis

P0 · Taille M · Après COL-017, COL-021 · Recette R10

Créer et accepter une invitation révocable avec aperçu de l'instance.

**Acceptation** — Deux acceptations simultanées donnent une seule adhésion. Un lien expiré ou privé du mandat initial est inutilisable.

### COL-024 — Révoquer et recalculer la portée

P0 · Taille L · Après COL-010, COL-014, COL-021 · Recette R09

Fermer les abonnements, invalider les curseurs, retirer les index et isoler les envois.

**Acceptation** — Un poste reconnecté après retrait ne transmet aucune édition refusée et retrouve son brouillon sans récupérer de données distantes.

## Lot 5

**Premier Kanban partagé**

### COL-025 — Partager un tableau existant

P0 · Taille L · Après COL-003, COL-014, COL-022 · Recette R13

Proposer inventaire, sélection, import temporaire, validation et correspondance des anciens identifiants. Bloquer l'écriture CLI et MCP vers un ancien tableau après bascule tant que le client ne sait pas résoudre la nouvelle cible.

**Acceptation** — Annuler avant confirmation ne publie rien. Reprendre après coupure préserve commentaires, liens et unicité.

### COL-026 — Créer et modifier les tickets partagés

P0 · Taille L · Après COL-009, COL-010, COL-014, COL-021 · Recette R11

Relier la file au service, réserver les numéros et synchroniser commentaires et assignations. Rattraper les changements par curseur après un signal WebSocket ou une reprise périodique.

**Acceptation** — Deux créations hors ligne gardent leurs propres commentaires. Les numéros finaux sont uniques, y compris après rejeu.

### COL-027 — Résoudre les divergences du Kanban

P0 · Taille L · Après COL-012, COL-024, COL-026 · Recette R12

Comparer les versions, appliquer une résolution conditionnelle et libérer les descendants.

**Acceptation** — Une troisième édition rouvre la comparaison. Une suppression concurrente ne détruit pas la contribution locale.

### COL-028 — Synchroniser colonnes et sprints

P0 · Taille M · Après COL-026, COL-027 · Recette R11

Vérifier transitions, limites de travail et sprints lors de la reprise.

**Acceptation** — Deux déplacements vers la dernière place n'en occupent qu'une. Le refus présente l'état à jour et permet de choisir une autre colonne.

### COL-029 — Partager des listes de tâches

P0 · Taille M · Après COL-026 · Recette R14

Séparer les listes personnelles, copier sur demande et relier une tâche à un ticket.

**Acceptation** — Cocher hors ligne se propage à la reprise. La liste personnelle d'origine reste privée.

### COL-030 — Valider la première livraison Desktop

P0 · Taille L · Après COL-006, COL-015, COL-017, COL-018, COL-023, COL-025, COL-027, COL-028, COL-029 · Recette R11

Exécuter le parcours complet avec deux postes et les deux hébergements, documenter arrêt et récupération. Vérifier le rattrapage automatique après un signal perdu.

**Acceptation** — Le même jeu de données converge sur les deux installations. Les refus, interruptions, mesures et anomalies sont consignés avant ouverture à une équipe pilote.

## Lot 6

**Documents, carnets et fichiers**

### COL-031 — Gérer les pages collaboratives

P1 · Taille M · Après COL-030 · Recette R15

Créer les révisions Markdown, l'historique et la restauration.

**Acceptation** — Restaurer crée une nouvelle révision. Une édition externe du fichier suivi produit une opération sans boucle.

### COL-032 — Fusionner les documents hors ligne

P1 · Taille L · Après COL-011, COL-031 · Recette R15

Présenter les changements indépendants, les passages incompatibles et la copie alternative.

**Acceptation** — Deux paragraphes distincts fusionnent. Un chevauchement reste à arbitrer après redémarrage.

### COL-033 — Partager un carnet sélectionné

P1 · Taille M · Après COL-031 · Recette R15

Choisir les notes, reconstruire recherche et liens selon les droits.

**Acceptation** — Le carnet personnel d'origine et les titres des cibles privées sont absents des résultats partagés.

### COL-034 — Transférer les pièces jointes

P1 · Taille L · Après COL-030 · Recette R16

Gérer quota réservé, reprise, validation finale et téléchargement local.

**Acceptation** — Une interruption reprend au bon emplacement. Un dépassement de quota ou un retrait d'accès empêche la publication.

### COL-035 — Exporter les contenus autorisés

P1 · Taille M · Après COL-025, COL-031, COL-033, COL-034 · Recette R13

Produire un export portable des tableaux, tâches, pages, carnets et fichiers avec manifeste.

**Acceptation** — Relire l'export sur une installation vierge restitue les liens permis. Les éléments privés et les secrets sont absents.

### COL-036 — Transférer une instance entre hôtes

P1 · Taille L · Après COL-018, COL-024, COL-034, COL-035 · Recette R21

Fournir le mode lecture seule, le guide de bascule et la vérification des appareils.

**Acceptation** — Un poste absent lors du transfert retrouve ses brouillons. Une seule instance accepte les écritures et les anciennes sessions sont rejetées.

## Lot 7

**Discussions et présence**

### COL-037 — Généraliser les fils contextuels

P1 · Taille M · Après COL-026, COL-029, COL-031 · Recette R17

Lier réponses, réactions, notes internes et mentions aux ressources.

**Acceptation** — Messagerie fermée, une personne autorisée commente toujours une page. Une note interne n'émet aucune alerte client.

### COL-038 — Ouvrir des salons facultatifs

P1 · Taille M · Après COL-022, COL-030 · Recette R17

Activer la messagerie au niveau équipe et en limiter les salons par projet.

**Acceptation** — Fermer le module coupe ses flux et suspend ses envois sans supprimer les messages. La réouverture ne publie pas les brouillons sans confirmation.

### COL-039 — Limiter les conversations privées

P1 · Taille M · Après COL-038 · Recette R17

Créer fils directs et groupes, appliquer les restrictions d'annuaire aux invités.

**Acceptation** — Un invité ne peut joindre un inconnu hors périmètre. Un participant retiré ne reçoit plus de changement.

### COL-040 — Relier échanges et travail

P1 · Taille M · Après COL-034, COL-037, COL-038 · Recette R17

Joindre des fichiers, référencer des objets et convertir un message en ticket ou tâche.

**Acceptation** — L'aperçu montre les destinataires. Seul le texte choisi est copié, sans citation privée ou pièce jointe non autorisée.

### COL-041 — Centraliser les notifications

P1 · Taille M · Après COL-024, COL-037, COL-038 · Recette R18

Gérer les mentions, préférences, silences et états de lecture par compte.

**Acceptation** — Une mention rejouée reste unique. Une référence devenue invisible disparaît des notifications.

### COL-042 — Afficher la présence consentie

P1 · Taille M · Après COL-038, COL-041 · Recette R18

Implémenter statuts, expiration, activité volontaire et protection des invités.

**Acceptation** — Après coupure, la présence expire. Le statut invisible et un projet masqué ne laissent aucune indication d'activité.

## Lot 8

**Web et portail client**

### COL-043 — Servir le client web depuis les deux hôtes

P1 · Taille L · Après COL-017, COL-019, COL-023, COL-030 · Recette R19

Séparer les adaptateurs natifs et réseau, embarquer les ressources, traiter les invitations.

**Acceptation** — Une installation sans Node sert le Web. Un navigateur neuf accepte une invitation sans Tauri ni redirection obligatoire vers Desktop.

### COL-044 — Adapter les modules de travail au Web

P1 · Taille L · Après COL-032, COL-033, COL-034, COL-043 · Recette R19

Rendre disponibles tickets, tâches, pages, carnets et fichiers selon la matrice.

**Acceptation** — Sans clone, créer un ticket et commenter une page se reflètent sur Desktop. Une coupure indique les changements non reçus.

### COL-045 — Afficher les échanges sur le Web

P1 · Taille M · Après COL-039, COL-040, COL-041, COL-042, COL-043 · Recette R18

Réutiliser fils, messagerie, présence et préférences dans le navigateur.

**Acceptation** — Une réponse Web rejoint le bon fil Desktop. La désactivation de messagerie s'applique à un onglet déjà ouvert.

### COL-046 — Ouvrir un portail client simplifié

P1 · Taille M · Après COL-037, COL-044 · Recette R20

Limiter la vue aux éléments publiés et créer une demande avec capture.

**Acceptation** — Un double envoi ne crée qu'un ticket. Le client voit sa demande sans découvrir les estimations ni les autres projets.

### COL-047 — Valider un livrable versionné

P1 · Taille M · Après COL-046 · Recette R20

Accepter ou demander une correction, conserver auteur, date et version.

**Acceptation** — Une validation sur une version périmée est signalée. Une nouvelle version reste à valider et l'historique est conservé.

### COL-048 — Administrer et diagnostiquer l'instance

P1 · Taille L · Après COL-022, COL-036, COL-043 · Recette R07

Proposer les vues d'administration, quotas, sauvegardes et journal filtré.

**Acceptation** — Un administrateur d'équipe ne contrôle pas les autres équipes. Un export de diagnostic n'inclut ni jetons ni contenu privé.

### COL-049 — Qualifier la livraison Web et Desktop

P1 · Taille M · Après COL-036, COL-044, COL-045, COL-047, COL-048 · Recette R23

Mesurer les objectifs proposés, rejouer la recette des fonctions livrées et publier les limites connues.

**Acceptation** — Un rapport par hébergement consigne mesures, sauvegarde restaurée, versions compatibles, écarts et décision de diffusion.

## Lot 9

**Git et agents**

### COL-050 — Filtrer les références Git par dépôt

P2 · Taille M · Après COL-005, COL-021, COL-030 · Recette R22

Contrôler la visibilité et permettre le clonage sélectif sur chaque poste.

**Acceptation** — Un membre voit deux dépôts, un invité un seul. L'accès Nooki ne remplace jamais l'autorisation de la forge.

### COL-051 — Relier plusieurs dépôts à un ticket

P2 · Taille M · Après COL-037, COL-050 · Recette R22

Associer branches, commits et demandes de revue avec fils contextuels.

**Acceptation** — Deux commits de dépôts différents pointent vers un ticket. Un client sans Git n'en voit aucune référence.

### COL-052 — Publier une copie de documentation Git

P2 · Taille M · Après COL-031, COL-050 · Recette R15

Choisir les fichiers et identifier la révision source du contenu publié.

**Acceptation** — Une copie Web reste en lecture seule. La publication ne modifie ni les changements locaux ni l'index Git.

### COL-053 — Présenter la vue Git consolidée

P2 · Taille M · Après COL-006, COL-050 · Recette R03

Agréger les états locaux et proposer une récupération groupée sur sélection.

**Acceptation** — Un dépôt inaccessible renvoie sa propre erreur. Les autres résultats restent visibles et aucune publication n'est lancée.

### COL-054 — Adapter la CLI et les agents au tableau partagé

P2 · Taille L · Après COL-025, COL-027, COL-051 · Recette R22

Résoudre le projet par identifiant, limiter les mandats et arbitrer les prises de ticket.

**Acceptation** — Deux demandes simultanées produisent un seul titulaire confirmé. Un mandat révoqué ne permet plus de publier un rapport.
