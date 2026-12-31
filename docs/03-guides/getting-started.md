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

Après le choix d’un profil avec Git, l’assistant **Ton premier projet** permet de créer un dépôt, d’ouvrir un dossier local ou de connecter un compte. Tu peux passer cette étape et retrouver les choix dans **Ajouter un projet**. Les versions distribuées embarquent Git. GitHub CLI est facultatif.

L’identité Git est facultative au démarrage. Le nom et le courriel apparaîtront dans tes commits. Nooki utilise les valeurs déjà configurées dans Git en priorité et conserve les valeurs de secours dans ses réglages.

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
