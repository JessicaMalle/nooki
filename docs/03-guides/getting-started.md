---
title: Démarrage rapide
icon: 🚀
status: done
order: 1
tags:
  - setup
  - dev
---

## Sur un nouveau poste

Après le choix d’un profil (**Product & Tech Studio**, **Suite Complète** ou **Dev Studio**), l’assistant **Ton premier projet** permet de créer un dépôt, d’ouvrir un dossier local, de démarrer sans Git ou de connecter un compte. Tu peux passer cette étape et retrouver les choix dans **Ajouter un projet**. Les versions distribuées embarquent Git. GitHub CLI est facultatif.

Le **Mode Passerelle Produit ↔ Tech** (activé par défaut et commutable dans **Paramètres → Général**) associe les vrais termes techniques (`Commit`, `Push`, `Modifié (M)`, `drift`) à leur explication claire sur le même écran, afin que profils produit et développeurs partagent le même vocabulaire.

L’identité Git est facultative au démarrage. Le nom et le courriel apparaîtront dans tes commits. Nooki utilise les valeurs déjà configurées dans Git en priorité et conserve les valeurs de secours dans ses réglages.

## Créer un projet sans Git et associer des dépôts

Au premier lancement, choisis **Créer un projet sans Git**. Tu peux aussi passer par **Ajouter un projet → Sans Git**. Saisis le nom et choisis **Créer le projet**. Les documents utilisent un dossier interne de Nooki et le tableau est privé. Aucun dépôt Git n'est initialisé. Pour travailler dans un dossier existant avec ou sans Git, choisis **Dossier local**.

Dans le projet, **Associer un dossier ou dépôt** ajoute un dossier de travail existant. Sélectionne la racine du clone. Le sélecteur **Dossier actif** change la cible de Git, de la documentation et du terminal dans la fenêtre courante. Les tickets et tâches restent ceux du projet principal. Pour éviter une cible ambiguë, utilise la vue Git du dossier au lieu des raccourcis de la zone de notification.

**Rattacher** rétablit une association après un déplacement. **Détacher** retire seulement le lien vers un dossier supplémentaire. Ferme ses terminaux d'abord. Le dossier principal des anciens projets reste en place pour préserver les documents et tickets existants.

Au passage de la configuration v1 à la v2, Nooki écrit un inventaire et une sauvegarde dans son répertoire de configuration. Pour revenir à la version précédente, quitte Nooki, conserve une copie de la configuration courante, puis restaure le contenu de **config.v1.bak.json** dans **config.json**. Les associations et projets créés après la sauvegarde ne seront plus affichés. Conserve leurs fichiers et la configuration v2.

## Combiner les vues d'un projet (Multi-Vues & Étage Terminal)

Tu peux afficher simultanément jusqu'à 3 vues côte à côte dans un même projet (**Docs**, **Git**, **Tickets**, **Checklists**, **Notes liées**) ainsi qu'un **Étage Terminal** en bas :

- **`⌥+clic` sur n'importe quel onglet** de la barre centrale scinde l'affichage pour ajouter cette vue à côté de la vue courante (`⌥+clic` sur une vue déjà ouverte referme son volet).
- **Menu `Vues`** (en haut à droite) propose 6 dispositions prêtes en un clic (*Cockpit : Docs | Git + Étage Terminal*, *Builder : Docs + Étage Terminal*, *Agent & Kanban : Tickets + Étage Terminal*, *Cadrage : Docs | Tickets*, etc.).
- **Bouton `Étage` (`⌃\``)** ouvre ou masque le terminal natif (`zsh`, `bash`, `fish` au choix par onglet) en bas du projet. Depuis le détail d'un ticket Kanban, tu peux préparer en un clic la commande d'un agent CLI directement dans l'Étage Terminal.

## Connecter un compte

- **GitHub** — Dans la version officielle 0.8.0, confirme le compte GitHub CLI ou ouvre **Autres méthodes de connexion** pour utiliser un compte enregistré dans Git ou un jeton personnel. Si tu viens d’installer GitHub CLI, exécute `gh auth login` pour connecter ton compte, puis reviens dans Nooki. Si un dépôt manque, vérifie les droits du compte et du jeton, puis actualise la liste.
- **GitHub par navigateur** — Cette option apparaît dans les éditions compilées avec une GitHub App configurée. Saisis le code affiché dans Nooki sur GitHub. Avec **Gérer l’accès sur GitHub**, vérifie que l’application est installée pour le dépôt. Une organisation peut demander l’accord de son administrateur.
- **GitNook** — GitNook est exclusivement auto-hébergé. Saisis l’adresse HTTPS de ton instance ou celle fournie par ton équipe. Nooki ne fournit aucun serveur GitNook. Vérifie le domaine, puis saisis seulement un code que tu viens de demander. Si le serveur est ancien, demande sa mise à jour. En attendant, crée un jeton personnel dans ses paramètres et utilise **Ancienne version de GitNook**.
- **Connexion existante** — Tu peux confirmer l’utilisation d’un compte détecté ou l’ignorer. Après l’installation de GitHub CLI, reviens dans Nooki ou clique sur **Vérifier à nouveau** sans redémarrer.

## Cloner un dépôt

Dans **Ajouter un projet → Cloner** ou dans **Forge**, recherche le nom du dépôt ou son propriétaire. Vérifie le couple propriétaire/dépôt, sélectionne la destination et le nom du dossier, puis choisis **Cloner et ouvrir**. Pour un projet déjà connu, choisis **Ouvrir**. Tu peux aussi coller une URL HTTPS ou SSH dans **Ajouter un projet**. Garde les jetons hors des URL.

Si le dossier est occupé, choisis un autre nom ou ouvre le projet existant. En cas de refus, vérifie le compte, l’instance et les droits sur ce dépôt. Si un code expire, relance la connexion. Un accès révoqué ne supprime pas les fichiers déjà clonés.

## Développement

Installe Node.js 22+, Rust stable et les dépendances système de Tauri v2. Le mode développement utilise Git du poste si le runtime embarqué est absent.

```bash
npm ci
npm run tauri dev
```

Pour construire un paquet local avec Git embarqué, exécute `npm run tauri build`. La configuration de la GitHub App et les instructions de mise à jour de GitNook figurent dans le README du projet.
