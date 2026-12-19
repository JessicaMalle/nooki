---
title: ADR-001 — Commits strictement scopés à la documentation
icon: ⚖️
status: done
order: 1
tags:
  - adr
  - git
---

## Contexte

Contrairement à NoteNook (où le dépôt Git ne contient que des notes), DocNook travaille directement dans des **dépôts applicatifs** contenant à la fois du code source et de la documentation. Un développeur peut avoir des modifications de code non terminées dans `src/` tout en voulant committer et pousser une mise à jour de documentation.

## Décision

Toutes les actions de commit dans DocNook sont **strictement scopées aux chemins de documentation** (`docs/` + fichiers racine déclarés dans `docnook.json`, par défaut `README.md`, `CHANGELOG.md`, `SECURITY.md`) :

1. `git status` filtre et affiche séparément les fichiers doc modifiés (et signale de façon informative si des fichiers de code sont en cours de modification sans jamais les sélectionner).
2. `git add` n'est exécuté que sur les chemins doc explicitement sélectionnés par l'utilisateur.
3. `git commit` passe explicitement `--only -- <doc_files...>` afin de ne jamais embarquer des fichiers de code déjà dans l'index (`git add` fait dans le terminal).

> [!WARNING]
> Si un `git pull` est lancé alors que du code local est modifié, DocNook utilise `--rebase --autostash` ou prévient proprement en cas de conflit, sans jamais écraser le travail en cours.

## Conséquences

- Zéro risque de committer du code cassé depuis DocNook.
- L'historique Git reste propre avec des commits `docs: ...` isolés.
