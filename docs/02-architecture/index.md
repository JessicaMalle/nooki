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

L'[architecture proposée pour Nooki Collaboration](../01-overview/collaboration/architecture.md) décrit séparément les évolutions du modèle de projet, du serveur et de la synchronisation.

| Couche | Technologies |
| --- | --- |
| Shell Desktop | Tauri v2 (macOS Overlay titlebar, asset protocol) |
| Backend natif | Rust (`serde`, `notify`, `walkdir`, `reqwest`, `chrono`, `regex`) |
| Frontend | React 19, TypeScript 5.8, Vite 8, Tailwind CSS v4 |
| Éditeur Notion | TipTap v3 (StarterKit, Table, CodeBlockLowlight, Image, TaskList, Callout custom, Slash menu, Bubble menu) |
| Terminal intégré | Crate `nooki-terminal` (`portable-pty`) + `@xterm/xterm` (multi-onglets, vue scindée redimensionnable, sessions partagées multi-fenêtres, isolation stricte IA/MCP) |
| Versioning | Crate `nooki-git` (CLI `git` sécurisé : multi-remotes, branches, stash, réécriture d'historique, cherry-pick, bisect, résolution de conflits, `--force-with-lease`) |

## Crates Rust (`crates/` & `src-tauri/src/`)

- `crates/nooki-core/` : configuration unifiée, recherche universelle, migration et renommage sécurisé avec rollback.
- `crates/nooki-git/` : moteur Git complet — `ops.rs` (statut, diffs, push/pull multi-remotes, conflits), `history.rs` (reword, réorganisation/squash/drop, cherry-pick, revert, reset soft), `branches.rs` (branches & stash), `bisect.rs` (bisect guidé), `vault.rs` (sync grimoire), `auth.rs` (authentification sécurisée).
- `crates/nooki-notes/` : Grimoires Markdown, tâches inter-espaces et capture rapide.
- `crates/nooki-terminal/` : gestionnaire PTY multi-plateforme (`portable-pty`) avec sessions persistantes, ring buffer de scrollback, détection des processus enfants, nettoyage d'environnement et retour sécurisé à la racine du projet.
- `crates/nooki-forge/` : client API REST GitNook / GitHub.
- `crates/docnook-core/` & `crates/docnook-cli/` : moteur DocNook, vérification de liens, serveur MCP local et binaires CLI `nooki` / `docnook`.
- `src-tauri/src/` : commandes IPC Tauri, fenêtre système/tray et surveillance temps réel (`watcher.rs`).
