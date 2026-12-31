---
title: Architecture et migration des projets
icon: 🏗️
status: review
order: 3
tags:
  - collaboration
  - specification
---

[Cahier des charges](index.md) · [Synchronisation](synchronisation.md) · [Exploitation](exploitation.md)

## Point de départ dans le dépôt

**Première évolution locale.** Le schéma v2 ajoute un registre facultatif de dossiers par identifiant de projet. Le dossier principal des projets v1 reste inchangé. Pour les projets créés sans dossier, le chemin technique désigne un stockage interne exclu du terminal. Les associations supplémentaires définies dans `crates/nooki-core/src/projects.rs` ont des identifiants distincts. La fenêtre sélectionne une cible pour Git, les pages et les sessions, tandis que le tableau et les tâches restent liés au projet. Un rattachement invalide l'ancienne cible. Voir le [guide de démarrage](../../03-guides/getting-started.md).

| Élément existant | Conséquence pour la conception |
| --- | --- |
| `crates/nooki-core/src/models.rs` et `src/types/index.ts` | Le modèle `SpaceEntry` possède un identifiant et un chemin obligatoires. Préserver cet identifiant local et séparer le projet logique de ses emplacements. |
| `crates/nooki-tickets/src/store.rs` et `crates/nooki-tickets/src/models.rs` | Le tableau est recherché via le chemin du dépôt ou l'identifiant d'espace privé. Le compteur local de tickets ne suffit plus entre plusieurs postes. |
| `crates/nooki-tickets/src/format.rs` | Conserver un aller-retour lisible des tickets, commentaires et métadonnées Markdown/YAML. |
| `src-tauri/src/lib.rs` et `src-tauri/src/tray.rs` | Réutiliser la fermeture en arrière-plan et traiter explicitement l'arrêt du serveur au départ de l'application. |
| [Décision sur les commits de documentation](../../04-decisions/001-doc-scoped-git.md) | Conserver la sélection explicite des fichiers et l'isolation du code déjà dans l'index. |
| [Politique de sécurité du dépôt](../../../SECURITY.md) | Préserver le cloisonnement des fenêtres, des chemins, des secrets, des agents, du terminal et de SSH. |

Le modèle actuel interdit l'auto-synchronisation Git des espaces de type projet. Maintenir cette règle. L'échange de tickets ou de documents collaboratifs utilise un mécanisme indépendant.

## Composants cibles proposés

```mermaid
flowchart TD
    UI[Desktop React] --> IPC[Tauri]
    IPC --> Local[Stockage local et file durable]
    IPC --> Git[Clones et outils locaux]
    Local <--> Sync[Client Rust de synchronisation]
    Sync <-->|HTTPS et notifications| API[API de collaboration]
    Web[Navigateur] <-->|HTTPS et notifications| API
    API --> Core[Autorisations et services métier]
    Core --> Data[SQLite et fichiers partagés]
    Git <--> Forge[Forge Git choisie]
```

- **Contrats communs** (`nooki-collab` proposé) pour les identifiants, schémas, commandes, permissions et erreurs. Garder les modèles réseau distincts de la configuration locale. Vérifier les exemples sérialisés côté Rust et TypeScript.
- **Client Desktop** (`nooki-sync`) pour les copies locales, la file, les conflits et les transferts. Les commandes Tauri vérifient le projet, la fenêtre et le dossier sélectionné. Une fenêtre détachée reste attachée à son périmètre.
- **Moteur serveur** (`nooki-server-core`) pour les comptes, équipes, droits, modules, historique et transactions. Deux lanceurs, un service intégré et un exécutable autonome empaqueté dans Docker. Aucun besoin de Tauri sur le serveur autonome.
- **Interface React** avec composants et règles de présentation communs. Un adaptateur Desktop lit la copie locale. Un adaptateur Web appelle l'API. Les écrans Web n'importent aucun pont natif. L'hôte Desktop utilise les mêmes contrôles métier qu'un client distant.
- **Transport proposé** avec Axum, API HTTP versionnée et WebSocket pour signaler les nouveautés. Le navigateur charge les ressources compilées fournies par le serveur. Aucun service tiers requis au démarrage.

## Modèle de données minimal

Utiliser des UUID stables. Sur le poste, préfixer les identités distantes par l'instance et le compte. Ni un nom, ni une URL de dépôt, ni un chemin ne sont une clé métier.

| Entité | Champs structurants | Contrainte |
| --- | --- | --- |
| Instance, compte, appareil, session | Identité d'instance, compte, origine approuvée, expiration, retrait | Un changement d'origine requiert confirmation. Sessions révocables par appareil. |
| Équipe, adhésion, invitation | Équipe, compte, rôle, état, portée, expiration | Une adhésion active par couple. Consommation atomique de l'invitation. |
| Projet, membre, module | Équipe, projet, visibilité, état, responsable, module actif | Un projet partagé appartient à une équipe. Le projet personnel n'a pas d'équipe distante. |
| Profil, dérogation, audience | Sujet, ressource, module, action, effet, version | Un changement fait évoluer la version des droits. |
| Dépôt, association | Projet, dépôt, nom, adresse publique assainie, visibilité | Zéro à plusieurs associations, sans identifiant de connexion. |
| Emplacement local | Poste, compte, projet, dépôt éventuel, chemin canonique | Jamais transmis. Conserver les liens vers l'ancien espace local. |
| Tableau, ticket, tâche, lien Git | Projet, UUID, référence affichée, statut, révision, dépôts liés | Référence définitive unique par projet. Liens vers l'UUID. |
| Collection, page, note, version | Parent, auteur, contenu, audience, révision, origine | Une source modifiable par contenu. Une restauration produit une révision. |
| Fil, salon, participant, message | Parent ou salon, audience, auteur, état | Un message appartient à un seul fil ou salon. |
| Pièce jointe, livrable, validation | Parent, version de fichier, taille, état, décideur | La validation porte sur une version immuable. |
| Opération, événement, suppression | Portée, identifiant d'opération, objet, base, séquence, résultat | Déduplication persistante et ordre serveur pour la reprise. |
| File locale, conflit, curseur | Compte, appareil, dépendances, base, versions, état | Avancement du curseur et application locale atomiques. |

Indexer les adhésions par sujet, les objets par projet et révision, le journal par portée et séquence, la file par état et dépendance. Prévenir les références entre équipes par des contraintes de portée à l'écriture. Stocker les pièces jointes hors base sous une clé opaque. La base porte les droits et l'état de publication.

## Sources de référence

| Contenu | Source modifiable | Règle de publication |
| --- | --- | --- |
| Code et documentation versionnée | Clone local et historique Git | Commit et push explicites. Une copie publiée sur le Web indique le dépôt et la révision source, en lecture seule. |
| Projet personnel et tableau existant | Format local actuel, dans le dépôt ou privé | Aucun changement tant que le partage n'est pas activé. |
| Tableau partagé, tâches et commentaires | Versions acceptées par le serveur et opérations locales en attente | Export Markdown/YAML ou JSON à la demande. Pas de réimport automatique depuis Git. |
| Pages et carnets collaboratifs | Révisions serveur, édition locale Markdown suivie par Desktop | Une écriture externe sur une copie suivie crée une modification locale. Éviter la boucle avec le surveillant de fichiers. |
| Messagerie, adhésions et droits | Instance de l'équipe | Messages en attente sur Desktop. Droits modifiés uniquement en ligne. |
| Clés, profils personnels, chemins, notes privées | Poste et coffre du système | Aucun envoi implicite, même pour l'hôte. |

## Interfaces à stabiliser

Familles proposées sous `/api/v1`. Les noms illustrent le contrat à construire. Les opérations sur un projet vérifient son équipe réelle et la session avant de renvoyer du contenu.

| Méthode et route indicative | Responsabilité | Résultat observable |
| --- | --- | --- |
| `GET /capabilities` | Versions et modules supportés | Détecter un client incompatible avant tout envoi de contenu. |
| `POST /sessions`, `DELETE /sessions/{id}` | Connexion et révocation | Session propre à l'appareil, fin des abonnements au retrait. |
| `GET /teams`, `GET /teams/{id}/projects` | Navigation paginée | Listes et totaux filtrés. |
| `POST /teams/{id}/invitations`, `POST /invitations/accept` | Délégation explicite | Droits consommés une seule fois après confirmation. |
| `PATCH /projects/{id}/policy` | Membres, modules et permissions | Version attendue obligatoire, conflit si la politique a changé. |
| `GET /projects/{id}/snapshot` | Initialisation ou reconstruction | Pages liées au même instant de référence et au même périmètre. |
| `GET /changes`, `POST /operations` | Rattrapage et mutations | Curseur opaque et résultat par opération. Voir le [protocole](synchronisation.md). |
| `POST /uploads`, `PUT /uploads/{id}`, `GET /files/{id}` | Transfert reprenable et lecture autorisée | Taille reçue, refus de quota, téléchargement après validation. |
| `GET /events` | Passage à WebSocket | Signal de changement ou de présence limité aux abonnements autorisés. |

Prévoir des portées d'équipe ou de conversation équivalentes pour les contenus sans projet. Distinguer une session expirée, un refus, une ressource invisible, un conflit, une validation métier et une indisponibilité temporaire. Les erreurs incluent un code stable et un identifiant de diagnostic sans détails internes.

## Migration réversible

1. **Inventorier.** Lire une copie de la configuration, les groupes, les dossiers, les tableaux privés et en dépôt, les liens de carnets, les tâches, les projets non Git et les chemins absents. Préparer une sauvegarde et un rapport sans publier.
2. **Convertir localement.** Conserver l'identifiant d'espace comme correspondance. Créer le projet, puis un emplacement et éventuellement une association Git. Ne jamais initialiser un dépôt par détection. Signaler les chemins ambigus ou absents et permettre de les rattacher.
3. **Vérifier et basculer.** Comparer nombres d'objets, identifiants, liens et contenus, tester une seconde exécution. Valider la nouvelle configuration par remplacement atomique. En cas d'échec, rouvrir l'ancienne. Ne déplacer ni dossiers ni fichiers Git.
4. **Partager sur demande.** Après aperçu, importer uniquement les objets choisis dans une zone temporaire. Conserver les anciennes références uniques, faire arbitrer les collisions et réserver la prochaine référence libre. Réécrire les liens internes avec la table de correspondance. Une validation unique active le tableau partagé.
5. **Éviter la double écriture.** Marquer localement le changement de source. Desktop, CLI et MCP doivent retrouver le même tableau. L'ancien tableau sur disque reste une archive pour ces clients. Prévenir que les anciennes versions de Nooki peuvent encore l'éditer. Présenter les écarts avant toute reprise.
6. **Revenir en arrière.** Avant partage, restaurer la configuration sauvegardée. Après de nouvelles contributions, figer les écritures, exporter les révisions récentes et rapprocher les écarts avant tout retour au format local. Tester la restauration dans un répertoire séparé.
