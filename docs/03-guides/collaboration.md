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

Si le service refuse de démarrer avec « Port déjà occupé », changer le port d’écoute ou arrêter l’autre instance identifiée. Si la page des capacités ne s’ouvre pas dans un navigateur, vérifier l’hôte et le proxy. En cas d’erreur de certificat, vérifier le nom du domaine, la chaîne de confiance et la validité du certificat. Ne pas désactiver la vérification TLS. Un message « Protocole incompatible » indique que les versions du client et du serveur doivent être vérifiées avant de poursuivre.

## Créer une équipe et inviter quelqu'un

Sur l'instance intégrée, utiliser **Administrer mon serveur**. Pour le serveur autonome arrêté, exécuter `cargo run --locked -p nooki-server -- owner` avec le même répertoire de données, puis démarrer le service. Conserver la valeur affichée comme un secret. Dans **Équipe**, renseigner l'origine et cette valeur dans **Invitation ou session**, puis choisir **Utiliser une session**.

Créer une équipe avec son premier projet. Les tickets et les tâches sont activés au départ. Ouvrir **Gérer les modules et les accès**, régler les niveaux du projet, puis sélectionner les droits de l'invité et générer un code. Communiquer l'origine et ce code à la personne prévue. Elle renseigne son nom, l'origine et le code avant de choisir **Accepter l'invitation**.

Les codes d'invitation à usage unique expirent après sept jours. Le client Desktop place la session de trente jours dans le coffre système. Pour rejoindre un deuxième projet avec la même identité, choisir **Mon compte et mes appareils** puis **Rejoindre avec ce compte** sur le même serveur.

Pour ouvrir la même identité sur un second appareil, choisir **Associer un autre appareil** depuis une session active. Sur le second appareil, saisir le code dans le champ d'invitation puis choisir **Associer avec un code appareil**. Ce code donne accès à tout le compte, expire après dix minutes et ne fonctionne qu'une fois. **Sessions actives** permet de retirer un appareil. En cas de perte de toutes les sessions d'un invité, utiliser la récupération locale décrite ci-dessous.

Avant acceptation, vérifier l’équipe, le projet, l’expiration et les modules autorisés dans l’aperçu. Une modification de la politique peut imposer un nouvel aperçu. Dans la gestion du projet, un profil permet d’appliquer des droits à plusieurs membres. Les exceptions individuelles ont priorité, y compris **Aucun**. Vérifier les différences affichées avant d’appliquer le profil. Passer aux droits directs détache le membre du profil.

Dans les droits d'un membre, **Transférer toute l’équipe** propose de lui confier l'ensemble des projets de cette équipe. Vérifier le nom et l'identifiant puis prévenir le destinataire. La proposition est révocable et expire après sept jours. Le responsable conserve sa fonction jusqu’à l’acceptation. Celle-ci retire l’ancien responsable de l’équipe et annule les invitations et les mandats en cours pour cette équipe.

## Travailler hors ligne

Ouvrir chaque projet partagé une première fois en ligne. Sur Desktop, une modification du tableau ou d'une page est enregistrée dans la file locale. Le panneau ouvert interroge le serveur toutes les 1,5 seconde. Les projets déjà ouverts sur ce poste reprennent aussi en arrière-plan toutes les 15 secondes et au retour du réseau tant que Desktop tourne. Les transferts de fichiers, les mandats et l'administration demandent une connexion.

En cas de conflit, comparer la base, sa version et la version serveur. Choisir les champs à conserver. Une nouvelle modification distante peut imposer de refaire le choix. Les changements indépendants continuent de partir. Si le serveur a été restauré, vérifier chaque brouillon suspendu avant de le renvoyer. Pour supprimer une série de brouillons dépendants, commencer par le dernier. Une révocation connue retire les copies confirmées du périmètre concerné. Les brouillons locaux restent sur le poste. Même si le poste est resté hors ligne pendant un retrait et une nouvelle invitation, le changement d’adhésion suspend le renvoi automatique des anciens brouillons.

## Choisir les données à publier

Dans **Copier des données locales dans le projet partagé**, sélectionner les tickets et cocher individuellement les commentaires à publier. Les dépendances entre tickets sélectionnés sont réécrites vers leurs nouveaux identifiants. Les copies arrivent dans le backlog. Les fichiers, les branches, les auteurs d'origine et les liens vers les tickets absents ne sont pas repris. Les outils locaux continuent d'écrire dans le tableau local.

Après synchronisation des copies, **Utiliser le tableau partagé comme référence** permet de bloquer les écritures sur le tableau local de ce poste dans Desktop, la CLI et MCP. Vérifier les commentaires et les tickets avant de confirmer. **Réactiver le tableau local** lève cette protection sans recopier les changements effectués en ligne.

Les gestionnaires peuvent ajouter une colonne et régler sa capacité. Zéro signifie sans limite. Le backlog reste illimité. Clôturer le sprint actif avant d’en démarrer un autre. Les tickets d’un sprint clôturé conservent leur lien.

On peut aussi copier le texte et l'état d'une tâche ou préparer une copie éditable d'une note personnelle. L’aperçu remplace les doubles crochets par des références aux notes partagées de titre unique et retire les liens locaux non résolus. Relire le contenu, en particulier les homonymes, secrets et chemins en clair. Une tâche partagée peut être attribuée et liée à un ticket déjà synchronisé.

Pour publier les changements d’un fichier local, choisir **Suivre un fichier Markdown du projet local**. Saisir par exemple `docs/03-guides/getting-started.md` et vérifier l’aperçu. Une fois le suivi confirmé, le texte non vide est publié après deux lectures identiques espacées de deux secondes. Le suivi s'arrête à la fermeture de cette vue, en cas d'erreur de lecture ou si la page distante diverge. Il ne modifie jamais le fichier source.

## Exporter et réimporter un projet

L'export JSON en ligne contient un manifeste, les éléments confirmés accessibles et les fichiers encodés en base64. Les messages, le portail, les tickets générés par ses demandes et leurs commentaires, les références Git, les objets internes et les brouillons locaux en sont exclus. L'export est interrompu si le projet change pendant sa création. Le texte libre peut contenir des données sensibles. Conserver le fichier dans un emplacement privé.

Sur l’hôte arrêté, vérifier `NOOKI_DATA` puis importer le fichier avec la commande suivante.

```powershell
nooki-server import .\projet.json "Copie de vérification"
```

Chaque import crée une équipe privée **Import** et un nouveau projet du propriétaire de l’instance. Les liens entre éléments sont conservés. Les numéros, les auteurs et les révisions sont recréés. Les accès et affectations sont à redéfinir. Contrôler le nombre importé et `skippedGit` pour une ancienne archive. La commande refuse un fichier JSON de plus de 256 Mo, un dépassement de quota ou une empreinte de pièce jointe incorrecte. En cas d’erreur, aucun projet partiel n’est conservé. Pour récupérer aussi les comptes et les historiques, utiliser la sauvegarde de l’instance.

## Configurer les discussions

Activer la messagerie de l’équipe puis les droits **Discussions** du projet. Les commentaires des tickets et documents restent disponibles indépendamment. Les gestionnaires ouvrent un salon en y publiant le premier message. Deux invités peuvent se choisir comme destinataires privés si tous deux figurent dans l’annuaire du projet. Le responsable reste joignable. L’annuaire limite les contacts privés. Tous les lecteurs des discussions peuvent lire les salons publics du projet.

Chaque membre peut masquer sa présence et couper les mentions d’un salon ou les notifications du projet. Une pièce jointe renvoie à un fichier déjà partagé. Son accès reste celui du module Fichiers, même dans une discussion privée. Après un changement des droits, vérifier les destinataires des messages en attente avant de les renvoyer.

## Vérifier le portail Web

Ouvrir l'origine du service dans un navigateur. Les deux modes d'hébergement fournissent la même application. Pour un client, activer **Portail client** au niveau du projet et créer une invitation avec le niveau commentaire uniquement sur ce module. Les demandes sont visibles par les participants de ce portail. Créer un projet restreint distinct pour chaque client si leurs échanges doivent rester séparés.

Une demande crée un ticket interne. Les modifications de ce ticket restent internes. Le propriétaire peut publier un livrable dans le portail. Une révision rouvre la validation. Les fichiers partagés appartiennent au module Fichiers et sont visibles par tous ses lecteurs. Ne pas l'activer pour partager une seule pièce confidentielle.

Le navigateur peut envoyer et télécharger des fichiers. Le propriétaire peut gérer les accès aux dépôts. Configurer le proxy pour relayer les connexions WebSocket à `/api/v1/watch` avec la même origine. Le navigateur reprend les changements via HTTP et conserve une vérification périodique si le signal ne passe pas.

Si le portail signale une réponse non confirmée après l’envoi d’une demande, conserver l’onglet et le formulaire ouverts. Une fois la connexion revenue, renvoyer la même demande sans modifier son texte. Le portail réutilise alors l’identifiant initial pour éviter un doublon. Le rechargement de la page perd cette information. Vérifier dans le portail si la demande existe avant de la recréer.

Pour tester le parcours sur une base temporaire, exécuter `cargo build --locked -p nooki-server -p docnook-cli` puis `node scripts/test-collaboration.mjs --browser` avec Chrome et les dépendances npm du dépôt installés.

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

## Déplacer une instance sans perdre les identités

Les commandes suivantes s'exécutent localement avec le binaire `nooki-server`. Pour les lancer depuis les sources, remplacer `nooki-server` par `cargo run --locked -p nooki-server --`. Toujours vérifier la valeur de `NOOKI_DATA` avant chaque commande. Pour le serveur intégré arrêté, le dossier concerné est `server` dans le répertoire de configuration Nooki.

1. Prévenir les collaborateurs, laisser les files se vider puis arrêter l'instance source. Exécuter `nooki-server freeze` sur la source. Une fois redémarrée, cette instance refuse les changements de contenu. Elle peut rester arrêtée pendant tout le transfert.
2. Créer une sauvegarde après le gel. Transférer cette copie par un canal privé et restaurer dans un nouveau dossier sur l'autre machine. La cible hérite du gel. La restauration refuse une base incomplète et invalide les anciennes sessions, invitations et mandats.
3. Vérifier la liste des comptes avec `nooki-server accounts`. Pour vérifier le contenu, produire une nouvelle session propriétaire avec `nooki-server owner` et démarrer temporairement la cible isolée du réseau public. Contrôler la présence des projets et des fichiers avec les comptes autorisés. Arrêter la cible.
4. Maintenir la source hors service, conserver la même origine HTTPS et faire pointer le proxy vers la cible. Exécuter `nooki-server thaw` uniquement sur la cible vérifiée. Redémarrer le service. Pour annuler avant bascule, arrêter et isoler la cible avant de dégeler la source. Après de nouvelles écritures, l'ancienne copie n'est plus à jour.
5. Pour retrouver les brouillons, reconnecter chaque poste avec le même compte sur la même origine. Dans **Mon compte et mes appareils**, retirer la connexion locale expirée puis utiliser le code de récupération. Vérifier le contenu de chaque brouillon suspendu avant son renvoi.

### Récupérer une identité

Sur l'hôte arrêté, utiliser `nooki-server accounts` pour retrouver l'identifiant exact du compte. Vérifier l'identité de la personne par un canal indépendant. Exécuter `nooki-server recover IDENTIFIANT`. Cette opération invalide les sessions et mandats de ce compte. Elle génère un code d'association à usage unique valable dix minutes. Le remettre uniquement à la personne concernée et redémarrer le serveur. Elle choisit **Associer avec un code appareil** et peut ensuite associer ses autres postes.

La personne qui contrôle les fichiers de l'instance peut récupérer les comptes. Protéger l'accès au répertoire de données, aux sauvegardes et à la console. Ces commandes ne sont pas exposées aux administrateurs d'équipe sur le réseau.
