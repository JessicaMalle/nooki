---
title: Terminal intégré sécurisé
icon: 🖥️
status: done
order: 3
tags:
  - terminal
  - pty
  - split
  - security
---

Nooki embarque un **terminal natif interactif** (`portable-pty` + `xterm.js`) directement dans l'onglet **Terminal** (`⌘4`) de chaque projet — pratique pour lancer tes serveurs dev, tests ou outils CLI sans fenêtre externe, tout en préservant la posture de sécurité local-first de Nooki.

## Multi-onglets & Vue scindée

- **Multi-onglets par projet** : clique sur `+` (ou `⌘T`) pour ouvrir plusieurs shells dans le même projet (jusqu'à 8 par projet, 24 au total). Double-clique sur un onglet pour le renommer.
- **Scinder la vue (Split Panes)** :
  - `⌘D` (ou bouton **Scinder à droite**) divise le volet actif côte à côte avec un nouveau shell.
  - `⌘⇧D` (ou bouton **Scinder en bas**) empile un nouveau shell sous le volet actif.
  - Survole un onglet déjà ouvert et clique sur son icône colonnes (ou `⌥+clic` sur l'onglet) pour l'afficher côte à côte dans la vue scindée.
  - Glisse les séparateurs pour redimensionner librement les volets (double-clic pour réinitialiser en `50/50`).
- **Sessions persistantes & fenêtres détachées** : tes processus restent actifs en arrière-plan lorsque tu bascules vers **Git**, **Docs**, **Tâches**, un autre projet ou lorsque Nooki se réduit dans le tray. En détachant l'onglet **Terminal** dans une fenêtre séparée, les deux fenêtres partagent les mêmes sessions PTY en temps réel.
- **Retour au dossier racine** : clique sur le bouton **Racine** (dans la barre principale ou l'en-tête d'un volet scindé) pour ramener instantanément ton shell au dossier racine du projet via un `cd` échappé selon ton shell (`zsh`/`bash`/`fish`/PowerShell/`cmd`). Le bouton est automatiquement désactivé si un programme interactif est en cours d'exécution.

## Raccourcis clavier

| Raccourci | Action |
| --- | --- |
| `⌘4` | Ouvrir l'onglet **Terminal** du projet actif (`⌘5` pour le Grimoire lié) |
| `⌘T` / `⌘W` | Ouvrir un nouvel onglet / fermer le volet actif |
| `⌘D` / `⌘⇧D` | Scinder à droite / scinder en bas |
| `⌘[` / `⌘]` | Basculer entre les volets scindés |
| `⌘K` | Effacer le volet actif (prioritaire sur la palette Nooki quand le terminal a le focus) |
| `⌘F` | Rechercher dans l'historique du volet actif |
| `⌘+clic` | Ouvrir un lien `http://` ou `https://` dans le navigateur |

## Paramètres & sécurité

Dans **Paramètres → Terminal**, tu peux choisir le shell système détecté, la taille de police, le thème (**Auto**, **Sombre cosy** ou **Clair**) et la confirmation sur les collages multi-lignes. Le module complet peut aussi être activé ou désactivé dans **Paramètres → Modules**.

> [!IMPORTANT]
> **Garanties de sécurité intégrées** :
> - **Isolation stricte** : ni l'IA Nooki, ni le serveur MCP, ni le rendu Markdown ne peuvent créer ou piloter un terminal.
> - **Hygiène des secrets** : aucun token GitNook, GitHub ou clé API stocké dans Nooki n'est injecté dans l'environnement du shell.
> - **Anti-pastejacking & liens sûrs** : aperçu et confirmation avant collage multi-lignes (avec option *Coller sans exécuter*), séquences OSC 52 bloquées, liens limités à `http://` / `https://`.
> - **Cycle de vie propre** : arrêt des groupes de processus (`SIGHUP`/`SIGTERM` → `SIGKILL`) à la fermeture d'onglet, au retrait du projet ou à la sortie de Nooki, et blocage du renommage de dossier disque tant qu'un terminal y tourne.
