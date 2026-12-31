---
title: Parcours et modules collaboratifs
icon: 🧭
status: review
order: 1
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Droits par module](permissions.md) · [Recette](recette.md)

## F1 — Créer ou partager un projet

Depuis **Ajouter un projet**, choisir un nom et un emplacement personnel ou d'équipe. Le dossier local, la description et les dépôts sont facultatifs. Conserver les raccourcis actuels d'ouverture et de clonage. Sans dossier, la documentation de projet, les notes et les tickets utilisent le stockage de l'application. Le terminal propose de sélectionner un dossier local avant d'ouvrir une session.

Depuis **Partager ce projet**, sélectionner le serveur et l'équipe, puis la visibilité et les modules. Afficher un aperçu nominatif des ressources à copier, des exclusions, des destinataires et des pièces jointes. Les notes personnelles, les tableaux privés et les tâches personnelles restent désélectionnés. En cas d'annulation, aucun contenu n'a quitté le poste. Une interruption après confirmation permet de reprendre le transfert sans dupliquer le projet. Le serveur ne rend le projet visible aux invités qu'après validation de l'import.

Le propriétaire peut fermer le partage, archiver le projet en lecture seule ou exporter les contenus accessibles. Distinguer **Retirer de ce poste**, **Quitter le projet** et **Archiver pour l'équipe**. Avant tout retrait local, proposer de conserver les brouillons en attente. Un retrait ne supprime jamais les clones.

## F2 — Rejoindre une équipe

1. La responsable choisit un membre ou un invité, les projets, les droits par module et l'expiration. Elle transmet le lien par le canal de son choix.
2. Le destinataire vérifie le serveur et l'équipe affichés. Il se connecte ou crée son compte sur cette instance. Un lien expiré, consommé ou révoqué permet de demander une nouvelle invitation au responsable par le canal initial.
3. Depuis le navigateur, il arrive directement dans son périmètre. Sur Desktop, il choisit les projets à rendre disponibles hors ligne, les pièces jointes et les dépôts éventuels. Le chargement indique l'avancement et ce qui reste indisponible.
4. Le sélecteur sépare **Personnel**, les équipes et leurs groupes de projets. Deux équipes homonymes affichent leur serveur. Les notifications, recherches, récents et compteurs respectent le périmètre courant.

La page d'équipe regroupe mes tickets, mentions, projets accessibles et changements récents. Un invité limité à un projet peut ouvrir directement ce projet. Aucun compteur global ne révèle les autres projets.

## F3 — Relier les dépôts

Dans **Projet → Dépôts**, associer un clone existant, créer un dépôt ou en référencer un distant. Distinguer les multiples dépôts d'un projet des multiples destinations Git d'un seul dépôt. Chaque personne choisit ses clones et ses dossiers. Les états « non cloné », « dossier déplacé » et « accès à la forge requis » proposent une action locale sans pénaliser les autres membres.

Exemple de vue Desktop pour le ticket AET-142, qui concerne deux applications et une API.

| Dépôt | État sur ce poste | Action possible |
| --- | --- | --- |
| Interface | Branche de fonctionnalité, fichiers modifiés | Ouvrir le diff |
| API | Branche principale, aucun changement local | Créer une branche liée au ticket |
| Mobile | Non cloné | Choisir le dossier de destination |

Lier un ticket à plusieurs dépôts, branches et commits sans le dupliquer. Les liens vers un dépôt masqué disparaissent pour les personnes sans accès. Détacher une association conserve l'historique autorisé, le dépôt sur disque et le projet. Une opération Git indique sa cible avant exécution et rend compte de chaque résultat séparément. La synchronisation collaborative ne lance aucune publication Git.

## F4 — Travailler dans les modules

| Module | Parcours attendu | Limite ou état à rendre visible |
| --- | --- | --- |
| Tickets | Créer dans le backlog, assigner, déplacer, filtrer par sprint ou dépôt, commenter, suivre l'activité | Signaler un conflit de statut, une colonne supprimée ou une limite de travail atteinte. |
| Tâches | Créer une liste de projet, attribuer, cocher et relier un ticket | Une tâche personnelle ne devient commune qu'après une copie explicite. |
| Documentation | Éditer une page partagée, consulter ses versions, restaurer ou exporter en Markdown | Distinguer la page synchronisée d'un fichier suivi par Git. |
| Grimoire | Partager un carnet choisi, naviguer entre notes, rechercher et exporter | Un lien vers une note privée n'en publie ni le titre ni l'aperçu. |
| Fichiers | Joindre, télécharger pour usage hors ligne, reprendre un transfert interrompu | Indiquer la taille, le quota, les transferts en attente et les refus. |
| Git | Consulter les associations autorisées, lier les références et solliciter une revue | Le clonage, les branches et les commandes Git locales restent sur Desktop. |
| SSH et terminal | Utiliser ses propres sessions sur Desktop | Même l'administrateur du projet ne peut lancer une commande sur un poste. |
| Agents | Sous réserve d'activation, attribuer un ticket, identifier l'agent et publier son compte rendu | Toute action partagée hérite des limites du mandat de l'utilisateur. |

Fermer un module cache ses vues partagées, suspend les nouveaux échanges et conserve les données. Afficher les effets prévus avant confirmation. Réactiver le module demande une revue des droits et réévalue les opérations locales en attente.

## F5 — Discuter et recevoir les changements

**Fils contextuels.** Un ticket, une page, une tâche ou une référence de commit possède son propre fil. Les mentions, réponses, réactions et pièces jointes héritent des permissions de l'objet. Une note interne a sa propre audience. L'édition ou la suppression d'un commentaire laisse une indication dans le fil selon la politique de conservation.

**Messagerie facultative.** L'équipe peut ouvrir des salons généraux, privés et de projet, ainsi que des messages directs et de groupe. Le projet peut restreindre ses salons. Pour un invité, limiter les contacts aux participants autorisés d'un même projet. Désactiver la messagerie arrête la diffusion et l'envoi différé des messages, sans fermer les fils contextuels. Avertir avant la réactivation d'un brouillon suspendu.

**Références.** Une mention propose seulement des destinataires autorisés. Transformer un message en ticket ou tâche présente une prévisualisation, la nouvelle audience et les pièces jointes choisies. Ne jamais copier automatiquement un fil privé ou une note interne dans un espace plus large.

**Présence et notifications.** Afficher disponible, absent, occupé ou invisible. Le partage de l'activité précise est volontaire. L'absence de signal expire après un délai configurable. Regrouper les alertes par objet, distinguer lu et non lu, respecter le mode silencieux par équipe, projet et salon. Les notifications système peuvent masquer le contenu. Une reconnexion récupère les événements manqués sans rejouer toutes les alertes.

## F6 — Accéder au Web et au portail client

Les deux hébergements servent l'interface web. Le navigateur reprend les modules partagés autorisés, les préférences et l'administration selon le rôle. Il ne propose aucune commande Tauri. Une rupture réseau affiche la perte de connexion, conserve le texte saisi dans l'onglet tant que possible et attend un accusé avant d'afficher « enregistré ». L'usage Web hors ligne reste hors périmètre.

**Parcours client proposé.** Camille ouvre son seul projet sur mobile. Elle dépose une demande avec une capture. L'équipe reçoit un seul ticket dans le backlog. Elle publie une version du livrable avec une demande de validation. Camille accepte cette version ou demande une correction avec un commentaire. La réponse horodatée apparaît dans l'historique. Une nouvelle version appelle une nouvelle validation. Une mise à jour interne ne publie rien au client.

Le portail montre uniquement les éléments publiés à cette audience. Le calcul d'avancement repose sur les éléments visibles, avec un état vide si aucun élément n'est publié. Créer une demande ou valider un livrable ne confère aucun droit général de modifier les tickets.

**Accessibilité commune.** Toute action au glisser-déposer a un équivalent clavier. Les états de présence et de synchronisation ont un libellé. Préserver le focus après une modale, annoncer erreurs et changements d'état, permettre la lecture à largeur mobile. Prévoir des textes localisables et des dates dans le fuseau du lecteur.

## F7 — Savoir ce qui est enregistré

Desktop affiche par projet la dernière synchronisation réussie, les éléments disponibles hors ligne, la file d'attente et les erreurs. Distinguer « enregistré sur ce poste » de « reçu par le serveur ». Depuis le détail, ouvrir l'objet, comparer les versions, reprendre un envoi ou conserver une copie personnelle autorisée. Un conflit isolé ne doit pas immobiliser le reste du projet. Voir les [règles de reprise](synchronisation.md).
