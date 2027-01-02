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

Nooki embarque un **terminal natif interactif** (`portable-pty` + `xterm.js`) dans l'onglet **Terminal** (`⌘5`) ainsi qu'en **Étage Terminal** (`⌃\``) redimensionnable au bas de n'importe quelle vue du projet — pratique pour garder `zsh` ou `bash` ouvert sous la documentation, Git ou le tableau Kanban tout en préservant la posture de sécurité local-first de Nooki.

## Multi-onglets, Choix du shell (`zsh` / `bash`) & Vue scindée

- **Choix du shell à la volée** : clique sur `+` (`⌘T`) pour ouvrir un onglet avec ton shell par défaut, ou ouvre le menu **`▾`** accolé au bouton `+` pour lancer directement **`zsh`**, **`bash`**, **`fish`** ou tout autre shell système détecté dans cet onglet. Double-clique sur un onglet pour le renommer.
- **Étage Terminal (`⌃\``)** : clique sur **Étage** dans l'en-tête du projet (ou `⌥+clic` sur l'onglet **Terminal**) pour ancrer le terminal sous **Docs**, **Git**, **Tickets** ou **Checklists**, sans quitter ta vue de travail.
- **Scinder la vue (Split Panes)** :
  - `⌘D` (ou bouton **Scinder à droite**) divise le volet actif côte à côte avec un nouveau shell.
  - `⌘⇧D` (ou bouton **Scinder en bas**) empile un nouveau shell sous le volet actif.
  - Survole un onglet déjà ouvert et clique sur son icône colonnes (ou `⌥+clic` sur l'onglet) pour l'afficher côte à côte dans la vue scindée.
  - Glisse les séparateurs pour redimensionner librement les volets (double-clic pour réinitialiser en `50/50`).
- **Menu clic droit, Stop & glisser-déposer** : le menu contextuel permet de copier, coller sans exécuter, envoyer `Ctrl+C` (**Stop** apparaît aussi dans la barre d'outils dès qu'un processus enfant tourne), rechercher, scinder ou effacer l'écran. Glisser un fichier dans le terminal insère son chemin POSIX échappé sans l'exécuter.
- **Historique de commandes dédié par projet (`⌘Y`)** : chaque projet dispose de son propre historique shell isolé (`zsh`, `bash`, `fish`, PowerShell, `sh`), stocké en privé dans `~/.config/nooki/terminal-history/<projet>/` (jamais commité dans Git et sans mélanger les commandes de tes autres projets quand tu utilises `↑` ou `Ctrl+R`). Un bouton discret **Historique** dans la barre du terminal permet aussi de filtrer les commandes **Récentes** ou **Fréquentes** du projet, de les insérer dans le prompt (`Entrée`), de les relancer (`⌘Entrée`) ou d'effacer une entrée.
- **Sessions persistantes & fenêtres détachées** : tes processus restent actifs en arrière-plan lorsque tu bascules vers **Git**, **Docs**, **Tickets**, **Checklists**, un autre projet ou lorsque Nooki se réduit dans le tray. En détachant l'onglet **Terminal** dans une fenêtre séparée, les deux fenêtres partagent les mêmes sessions PTY en temps réel.
- **Retour au dossier racine** : clique sur le bouton **Racine** (dans la barre principale ou l'en-tête d'un volet scindé) pour insérer la commande `cd` vers le dossier racine du projet échappée selon ton shell (`zsh`/`bash`/`fish`/PowerShell/`cmd`), automatiquement désactivée si un programme interactif est en cours d'exécution.

## Raccourcis clavier

| Raccourci | Action |
| --- | --- |
| `⌘5` | Ouvrir l'onglet **Terminal** du projet actif (`⌘6` pour le Grimoire lié) |
| `⌃\`` | Afficher ou masquer l'**Étage Terminal** au bas du projet |
| `⌘T` / `⌘W` | Ouvrir un nouvel onglet / fermer le volet actif |
| `⌘D` / `⌘⇧D` | Scinder à droite / scinder en bas |
| `⌘[` / `⌘]` | Basculer entre les volets scindés |
| `⌘K` | Effacer le volet actif (prioritaire sur la palette Nooki quand le terminal a le focus) |
| `⌘F` | Rechercher dans l'affichage du volet actif |
| `⌘Y` | Ouvrir l'**Historique** des commandes dédiées au projet actif |
| `⌘+clic` | Ouvrir un lien `http://` ou `https://` dans le navigateur |

## Paramètres & sécurité

Dans **Paramètres → Terminal**, tu peux choisir le shell système détecté, la taille de police, le thème (**Auto**, **Sombre cosy** ou **Clair**) et la confirmation sur les collages multi-lignes. Le module complet peut aussi être activé ou désactivé dans **Paramètres → Modules**.

> [!IMPORTANT]
> **Garanties de sécurité intégrées** :
> - **Isolation stricte** : ni l'IA Nooki, ni le serveur MCP, ni le rendu Markdown ne peuvent créer ou piloter un terminal.
> - **Hygiène des secrets** : aucun token GitNook, GitHub ou clé API stocké dans Nooki n'est injecté dans l'environnement du shell.
> - **Anti-pastejacking & liens sûrs** : aperçu et confirmation avant collage multi-lignes (avec option *Coller sans exécuter*), séquences OSC 52 bloquées, liens limités à `http://` / `https://`.
> - **Cycle de vie propre** : arrêt des groupes de processus (`SIGHUP`/`SIGTERM` → `SIGKILL`) à la fermeture d'onglet, au retrait du projet ou à la sortie de Nooki, et blocage du renommage de dossier disque tant qu'un terminal y tourne.
