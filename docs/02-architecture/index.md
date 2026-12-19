---
title: Architecture technique
icon: 🏗️
status: done
order: 1
tags:
  - tauri
  - react
  - rust
---

DocNook partage la même architecture desktop local-first que **NoteNook** et **GitNook Desktop**.

## Stack

| Couche | Technologies |
| --- | --- |
| Shell Desktop | Tauri v2 (macOS Overlay titlebar, asset protocol) |
| Backend natif | Rust (`serde`, `notify`, `walkdir`, `reqwest`, `chrono`, `regex`) |
| Frontend | React 19, TypeScript 5.8, Vite 6, Tailwind CSS v4 |
| Éditeur Notion | TipTap v3 (StarterKit, Table, CodeBlockLowlight, Image, TaskList, Callout custom, Slash menu, Bubble menu) |
| Versioning | CLI `git` sécurisé (commits scopés doc, multi-remotes, log/diff/restore, conflits) |

## Modules Rust (`src-tauri/src/`)

- `config.rs` : persistance de la liste des dépôts, préférences thème/langue et config serveur GitNook (`0600`).
- `docs.rs` : découverte de l'arborescence, lecture/écriture de `docs/docnook.json`, parsing frontmatter, CRUD pages/sous-pages, initialisation DocNook, collage d'images dans `docs/assets/`, recherche full-text inter-repos.
- `git.rs` : statut scopé doc (`docs/` + fichiers racine doc), staging/commit isolé du code, Pull/Push multi-remotes, historique par page, restauration et résolution de conflits.
- `gitnook.rs` : client API REST pour tester la connexion et lister les dépôts depuis un serveur GitNook (`gnp_...`).
- `watcher.rs` : surveillance temps réel (`notify`) des modifications externes sur la documentation.
