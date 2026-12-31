---
title: Rôles, permissions et visibilité
icon: 🔐
status: review
order: 2
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Parcours](fonctionnalites.md) · [Scénarios de contrôle](recette.md)

## Qui peut ouvrir quoi ?

Le serveur tranche chaque lecture, écriture et abonnement. Les mêmes règles s'appliquent aux pièces jointes, à la synchronisation, aux exports, aux aperçus, à la recherche et aux agents. Le masquage d'un bouton explique ces règles dans l'interface.

| Périmètre | Rôle proposé | Responsabilité |
| --- | --- | --- |
| Instance | Exploitant | Configure l'hébergement, la maintenance, les quotas et les sauvegardes. Ce rôle ne crée pas d'adhésion applicative aux équipes. |
| Équipe | Propriétaire | Transfère la propriété, nomme les administrateurs, définit les règles communes. Un successeur doit accepter avant son départ. |
| Équipe | Administrateur | Gère les adhésions, les invitations et les projets dans son mandat. L'administration ne donne pas une lecture générale des projets restreints. |
| Équipe | Membre | Utilise les ressources communes et les projets visibles de l'équipe, avec les droits de modules accordés. |
| Équipe | Invité | Accède aux seuls projets nommés. Pas d'annuaire complet ni de salon général par défaut. |
| Projet | Responsable | Gère le projet, ses membres, ses modules et les délégations autorisées. Le dernier responsable doit être remplacé avant retrait. |
| Projet | Collaborateur, commentateur, lecteur | Reçoit un profil initial modifiable module par module. Un invité peut contribuer à un projet et seulement lire un autre. |

Un projet **personnel** reste hors du serveur. Un projet **d'équipe** est visible aux membres permanents. Un projet **restreint** exige une adhésion nominative. Un invité nécessite toujours une attribution explicite. L'appartenance à un groupe d'affichage n'accorde aucun droit.

> [!NOTE]
> L'exploitant qui contrôle la machine et les sauvegardes peut techniquement accéder aux données stockées. Informer les équipes de cette relation de confiance avant l'adhésion, y compris pour les messages privés.

## Calcul d'une permission effective

1. Vérifier la session, l'instance, l'équipe, l'adhésion et le projet visé. En cas d'échec, ne révéler aucune métadonnée de la ressource.
2. Appliquer les limites de l'équipe, l'état du projet et l'activation du module. Un module fermé ou un projet archivé interdit les écritures concernées. Un module fermé interdit aussi la consultation partagée.
3. Partir du profil du collaborateur. Remplacer le niveau du module par l'éventuelle valeur individuelle, y compris « aucun ». Distinguer « hériter » de « aucun ». Sans attribution, refuser.
4. Appliquer les restrictions de l'objet, du salon, de l'audience et du dépôt. Elles ne peuvent élargir le résultat. Un refus explicite à ce niveau l'emporte. Pour une référence entre deux objets, vérifier les deux côtés avant d'afficher la cible.
5. Contrôler l'action précise et, pour une délégation, le droit de la transmettre. Refuser toute promotion au-delà du mandat, y compris via un profil, une invitation ou un agent. Réexaminer les droits dans la transaction d'écriture.
6. Journaliser les changements de politique avec auteur, date, cible et différence des droits. Invalider les abonnements et curseurs concernés. Recalculer les vues dérivées et notifier les clients du changement de périmètre.

Dans la matrice **Membres × Modules**, afficher le résultat et sa provenance. Avant d'appliquer un profil à plusieurs personnes, présenter les accès ajoutés et retirés. Une modification concurrente du profil impose un nouvel aperçu.

## Actions par module

Les niveaux proposés sont cumulatifs quand l'action existe. « Aucun » masque le module. Un tiret indique qu'un niveau n'ajoute aucune action. Les autorisations particulières restent séparées.

| Module | Lecture | Commentaire | Modification | Administration du module |
| --- | --- | --- | --- | --- |
| Tickets | Voir le tableau autorisé | Répondre et mentionner | Créer, éditer, attribuer, déplacer | Colonnes, limites, sprints, archivage |
| Tâches | Voir les listes | Répondre | Ajouter, cocher, attribuer | Organiser les listes communes |
| Documentation et carnets | Lire les pages autorisées | Annoter | Rédiger, renommer, restaurer une version | Gérer les collections et leur audience |
| Discussions | Lire les salons permis | Répondre | Ouvrir un fil, joindre un fichier | Créer et modérer les salons autorisés |
| Git | Voir les associations permises | Discuter d'une référence | Lier un commit, demander une revue | Associer ou retirer un dépôt |
| Fichiers | Télécharger un fichier visible | — | Ajouter une version | Gérer les limites du projet |

Traiter séparément la publication au client, le dépôt d'une demande, la validation d'un livrable, les notes internes, l'export en masse, la suppression définitive et la délégation à un agent. Une pièce jointe demande aussi l'accès à son parent. Donner accès à la documentation ne donne aucun droit sur le Grimoire.

Les niveaux Git régissent les références dans Nooki. Le fournisseur Git continue de décider qui peut cloner ou pousser. Aucune permission Nooki ne déverrouille un terminal ou une clé SSH. Un mandat agent est borné par le projet, le module, les droits courants du mandant et la durée du mandat.

## Exemple à reproduire

| Personne | Aetherloom | Tickets | Documentation | Git | Projet privé Orion |
| --- | --- | --- | --- | --- | --- |
| Jessica | Responsable | Administration | Administration | Administration | Responsable |
| Thomas | Membre | Modification | Modification | Interface et API | Aucun |
| Léa | Invitée | Commentaire | Modification | Interface en lecture | Aucun |
| Camille | Invitée | Éléments publiés et demandes | Pages publiées en lecture | Aucun | Aucun |

Thomas ajoute une note interne contenant un lien vers l'API. Camille ne reçoit ni la note, ni une alerte, ni le nom du dépôt. Léa peut commenter le ticket partagé mais ne peut pas suivre la référence à l'API. Le résultat doit être identique depuis une URL copiée, le moteur de recherche, l'export et les flux de mise à jour.

## Révocation et travail hors ligne

Le serveur cesse immédiatement d'accorder de nouvelles lectures et écritures après validation du retrait. Le poste isolé peut continuer à consulter les copies dont il dispose. Dès le prochain contact, Desktop suspend les envois concernés, retire les contenus synchronisés des vues et index, puis isole les contributions locales non reçues. L'interface explique le refus sans révéler de nouvelle version distante. Une nouvelle invitation ne republie pas automatiquement ces brouillons.

Une révocation ne garantit pas l'effacement des téléchargements historiques, exports, sauvegardes ou clones. Révoquer séparément les droits de la forge si nécessaire.
