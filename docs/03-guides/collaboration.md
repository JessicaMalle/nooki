---
title: Essayer le serveur de collaboration
icon: 🛠️
status: draft
order: 4
tags:
  - collaboration
  - serveur
---

> [!IMPORTANT]
> Version de développement. Utiliser une instance isolée et des données fictives. Les [spécifications](../01-overview/collaboration/index.md) décrivent également des fonctions à venir.

## Démarrer en local

Depuis la fenêtre principale d'un projet, ouvrir **Équipe → Héberger sur cet ordinateur**. Choisir un port libre puis **Démarrer**. La fenêtre affiche l'adresse du service. Laisser Nooki en arrière-plan pour conserver l'accès. La veille de l'ordinateur interrompt la connexion.

Pour une instance autonome, depuis la racine du dépôt, choisir un dossier privé accessible en écriture et exécuter les commandes suivantes dans PowerShell.

```powershell
$env:NOOKI_DATA = Join-Path $HOME 'nooki-pilote'
cargo run --locked -p nooki-server
```

Le service écoute sur `127.0.0.1:7490`. Vérifier la réponse JSON sur `/api/v1/capabilities`. Deux processus ne doivent pas ouvrir les mêmes données. Choisir un port distinct pour tester un second service.

## Docker et réseau

Le fichier Compose publie uniquement le port local 7490. Configurer sur l'hôte un proxy inverse HTTPS vers ce port. Indiquer son origine publique exacte sans chemin et avec un certificat reconnu par les appareils. Le port interne transporte du HTTP. Ne pas l'exposer directement à Internet.

```powershell
$env:NOOKI_ORIGIN = 'https://collaboration.example.org'
docker compose -f crates/nooki-server/compose.yaml build
docker compose -f crates/nooki-server/compose.yaml run --rm nooki owner
docker compose -f crates/nooki-server/compose.yaml up --build -d
```

Remplacer le domaine d'exemple par celui de l'instance. Conserver le secret affiché par la commande `owner` pour la première connexion. Cette commande utilise le volume du service arrêté. Si la page des capacités ne répond pas sur un second poste, vérifier la résolution du nom, le certificat, le proxy et la disponibilité de la machine. L'application ne configure ni DNS ni pare-feu.

## Créer une équipe et inviter quelqu'un

Sur l'instance intégrée, utiliser **Administrer mon serveur**. Pour le serveur autonome arrêté, exécuter `cargo run --locked -p nooki-server -- owner` avec le même répertoire de données, puis démarrer le service. Conserver la valeur affichée comme un secret. Dans **Équipe**, renseigner l'origine et cette valeur dans **Invitation ou session**, puis choisir **Utiliser une session**.

Créer une équipe avec son premier projet. Les tickets et les tâches sont activés au départ. Ouvrir **Gérer les modules et les accès**, régler les niveaux du projet, puis sélectionner les droits de l'invité et générer un code. Communiquer l'origine et ce code à la personne prévue. Elle renseigne son nom, l'origine et le code avant de choisir **Accepter l'invitation**.

Les codes d'invitation à usage unique expirent après sept jours. Le client Desktop place la session de trente jours dans le coffre système. Pour rejoindre un deuxième projet avec la même identité, choisir **Mon compte et mes appareils** puis **Rejoindre avec ce compte** sur le même serveur.

Pour ouvrir la même identité sur un second appareil, choisir **Associer un autre appareil** depuis une session active. Sur le second appareil, saisir le code dans le champ d'invitation puis choisir **Associer avec un code appareil**. Ce code donne accès à tout le compte, expire après dix minutes et ne fonctionne qu'une fois. **Sessions actives** permet de retirer un appareil. En cas de perte de toutes les sessions d'un invité, il faut encore le réinviter sous une nouvelle identité.

Dans les droits d'un membre, **Transférer toute l’équipe** confie l'ensemble des projets de cette équipe à ce membre et retire le responsable actuel de l'équipe. Vérifier le nom et l'identifiant affichés avant de confirmer. Cette opération annule les invitations et les mandats en cours pour cette équipe.

## Travailler hors ligne

Ouvrir chaque projet partagé une première fois en ligne. Sur Desktop, une modification du tableau ou d'une page est enregistrée dans la file locale. Le panneau ouvert interroge le serveur toutes les 1,5 seconde. Les projets déjà ouverts sur ce poste reprennent aussi en arrière-plan toutes les 15 secondes et au retour du réseau tant que Desktop tourne. Les transferts de fichiers, les mandats et l'administration demandent une connexion.

En cas de conflit, comparer la base, sa version et la version serveur. Les changements indépendants continuent de partir. Si le serveur a été restauré, vérifier chaque brouillon suspendu avant de le renvoyer. Pour supprimer une série de brouillons dépendants, commencer par le dernier. Une révocation connue retire les copies confirmées du périmètre concerné. Les brouillons locaux restent sur le poste.

## Choisir les données à publier

Dans **Copier des données locales dans le projet partagé**, sélectionner les tickets et cocher individuellement les commentaires à publier. Les dépendances entre tickets sélectionnés sont réécrites vers leurs nouveaux identifiants. Les copies arrivent dans le backlog. Les fichiers, les branches, les auteurs d'origine et les liens vers les tickets absents ne sont pas repris. Les outils locaux continuent d'écrire dans le tableau local.

On peut aussi copier le texte et l'état d'une tâche ou préparer une copie éditable d'une note personnelle. Vérifier les liens privés éventuellement présents dans le texte avant de confirmer. Une tâche partagée peut être attribuée et liée à un ticket déjà synchronisé.

L'export JSON en ligne contient un manifeste, les éléments confirmés accessibles et les fichiers encodés en base64. Les messages, le portail et les brouillons locaux en sont exclus. L'export est interrompu si le projet change pendant sa création. Garder une sauvegarde de l'instance pour une restauration complète.

## Vérifier le portail Web

Ouvrir l'origine du service dans un navigateur. Les deux modes d'hébergement fournissent la même application. Pour un client, activer **Portail client** au niveau du projet et créer une invitation avec le niveau commentaire uniquement sur ce module. Les demandes sont visibles par les participants de ce portail. Créer un projet restreint distinct pour chaque client si leurs échanges doivent rester séparés.

Une demande crée un ticket interne. Les modifications de ce ticket restent internes. Le propriétaire peut publier un livrable dans le portail. Une révision rouvre la validation. Les fichiers partagés appartiennent au module Fichiers et sont visibles par tous ses lecteurs. Ne pas l'activer pour partager une seule pièce confidentielle.

Pour tester le parcours sur une base temporaire, exécuter `cargo build --locked -p nooki-server -p docnook-cli` puis `node scripts/test-collaboration.mjs` avec les dépendances npm du dépôt installées.

## Associer plusieurs dépôts au même ticket

1. Activer Git au niveau administration et Tickets dans le projet. Enregistrer chaque URL HTTPS sans secret, puis cocher les membres autorisés dépôt par dépôt. Ils doivent aussi avoir le droit Git. Le serveur ne clone rien.
2. Dans **Dépôts, publications et revues**, vérifier l'adresse de la forge, choisir les seuls dépôts nécessaires et leur destination locale. Chaque personne utilise ses propres accès à la forge. Retirer un droit Nooki ne supprime pas un clone et ne révoque pas les accès à la forge.
3. Examiner les dossiers locaux et sélectionner ceux dont il faut récupérer les références. Cette action ne pousse aucun commit. Pour partager une référence, associer explicitement un dossier, un dépôt et un ticket synchronisé. Vérifier la correspondance avant publication.
4. Ajouter éventuellement le chemin de `README.md` ou d'une page sous `docs/`. Contrôler l'aperçu, notamment les secrets éventuels. Seul le contenu du commit est lu. Répéter pour un autre dépôt sur le même ticket. Les copies et leurs revues nécessitent la lecture du ticket et du dépôt.

## Déléguer un ticket

Avec les droits d'édition sur Agents et Tickets, ouvrir **Confier un ticket à un agent**. Injecter l'origine dans `NOOKI_AGENT_SERVER` et le secret dans `NOOKI_AGENT_TOKEN` uniquement pour le processus concerné. Garder ce secret hors des fichiers du projet, de la conversation et des arguments de l'outil.

`nooki shared-ticket claim` renvoie les identifiants du projet et du ticket, son titre et sa description. `nooki shared-ticket report --text "Vérifications terminées"` publie un commentaire et consomme le mandat. Avec `nooki mcp`, appeler `shared_ticket` avec `op` égal à `claim` ou `report` et un `text` court sur une ligne pour le rapport. La limite est de 256 octets. L'autorisation expire après une heure. Le mandat limite uniquement les opérations sur le serveur, sans isoler les outils locaux de l'agent.

## Sauvegarder et restaurer

Dans Desktop, **Sauvegarder** crée une copie SQLite à l'emplacement affiché. Protéger cette copie comme les données de l'équipe. Pour le binaire autonome, arrêter le service avant la commande de sauvegarde. Restaurer dans un nouveau dossier.

```powershell
$copie = Join-Path $HOME 'nooki-pilote-backup.sqlite'
cargo run --locked -p nooki-server -- backup $copie
$env:NOOKI_DATA = Join-Path $HOME 'nooki-pilote-restaure'
cargo run --locked -p nooki-server -- restore $copie
```

Le service refuse une destination existante. Contrôler les projets et les accès restaurés avant de reprendre les écritures. Ne jamais exploiter simultanément la copie et l'original. Les configurations privées, les clones et les modifications non reçues restent sur chaque poste.
