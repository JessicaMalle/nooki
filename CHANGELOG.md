# Changelog

All notable changes to **Nooki** will be documented in this file.

## [0.13.0] - 2027-01-02

### Clic droit contextuel unifié dans toute l'application

- **Moteur `ContextMenu` global** : portail `document.body`, repositionnement automatique anti-débordement (flip X/Y), sous-menus cascadants, navigation clavier (`↑`/`↓`/`→`/`←`/`Entrée`/`Échap`) et garde globale supprimant le menu WebView par défaut sur l'interface tout en préservant le menu natif macOS dans les champs texte et éditeurs.
- **Onglets Projet, volets scindés & Terminal** : clic droit sur chaque onglet de vue (`Git`, `Docs`, `Tickets`, `Checklists`, `Terminal`, `Grimoire lié`, `Équipe`), sur l'en-tête du projet, sur les en-têtes de volets scindés et sur chaque onglet de session Terminal (scinder à droite/en bas, basculer l'Étage Terminal, détacher dans une fenêtre, renommer, fermer les autres onglets).
- **Couverture complète des espaces** : menus contextuels riches dans **Git** (fichiers modifiés, commits, Reword/Cherry-pick/Revert/Reset soft/Bisect), **Tickets** (cartes Kanban, colonnes, lignes liste), **Docs** (pages, sections, sidebar), **Grimoires** (dossiers, notes, wikilinks), **Tâches**, **Sanctuaire**, **Hub Projets**, **Rail** et **SSH** (serveurs et fichiers distants).

### Correctifs macOS & fenêtres détachées

- **Collage instantané dans le Terminal (sans bulle « Paste » WKWebView)** : pont presse-papiers natif côté Rust (`NSPasteboard` sur macOS + fallbacks Linux/Windows) pour coller en un clic (*Coller sans lancer* et *Coller brut*) avec conservation de la garde anti-pastejacking multi-lignes.
- **Ouverture dans le Finder (`reveal_in_file_manager`)** : ajout de la commande native et de ses permissions ACL Tauri dans tous les menus de fichiers et projets.
- **Fenêtres détachées** : correction de la lecture du paramètre `spaceId` dans `src/main.tsx` qui affichait « Espace introuvable » lors de l'ouverture d'un espace dans une fenêtre séparée.

## [0.12.0] - 2027-01-02

### Historique de commandes dédié par projet (`⌘Y`)

- **Historique shell isolé par projet** : chaque projet dispose désormais de son propre historique (`zsh`, `bash`, `fish`, PowerShell, `sh`) stocké en privé dans `~/.config/nooki/terminal-history/<projet>/` (hors Git, sans mélanger les commandes entre projets avec `↑` ou `Ctrl+R`).
- **Popover Historique (`⌘Y`)** : filtrage des commandes **Récentes** ou **Fréquentes** du projet actif, insertion directe dans le prompt (`Entrée`), relance immédiate (`⌘Entrée`) et suppression d'entrée ou vidage ciblé.
- **Raccourci clarifié** : `⌘F` recherche désormais dans l'affichage du volet actif tandis que `⌘Y` ouvre l'historique des commandes du projet.

### Interface & navigation

- **En-têtes d'espaces sans chevauchement** : correction des collisions d'en-tête dans les espaces Projet, Forge, Sanctuaire et SSH avec de nouveaux tests de mise en page (`ProjectWorkspace.header.test.tsx`).
- **Recherche universelle déplacée dans le rail** : la barre/bouton de recherche globale (`⌘K`) est désormais intégrée proprement dans `NookiRail` pour libérer de l'espace dans les espaces de travail.

### macOS & déploiement serveur

- **Icône d'application persistante sur macOS** : l'icône configurée dans Nooki est maintenant appliquée durablement sur le bundle `.app` et reste conservée après la fermeture de l'application (sans écraser le Dock pendant le chargement initial).
- **Publication GHCR alignée** : ajout du label OCI `org.opencontainers.image.source` dans le Dockerfile et le workflow de release, et alignement de l'image dans `crates/nooki-server/compose.prod.yaml`.

## [0.11.0] - 2027-01-02

### Vue Équipe scindable (`⌘7`) & Kanban partagé unifié

- **Vue `Équipe` de premier plan** : désormais intégrée au canevas multi-vues (`⌘7`, `⌥+clic` pour scinder côte à côte et disposition en un clic **Studio Équipe : Tickets | Équipe & Portail**).
- **Kanban local & collaboratif unifié** : lorsqu’un tableau partagé est activé, l’onglet principal **Tickets** (`⌘3`) édite directement la réplique d’équipe (glisser-déposer, colonnes WIP, critères, commentaires) avec pastilles d’état (`Brouillon`, `En attente`, `Conflit`).
- **Résolution visuelle des conflits & rôles prêts à l’emploi** : comparateur humain à 3 colonnes (*Base commune*, *Ma version*, *Serveur*) sans JSON brut, et 4 cartes de rôles Passerelle (*Responsable Projet*, *Membre Équipe*, *Client / Invité Portail*, *Observateur*).

### Synchronisation temps réel & cycle de vie de l’hôte intégré

- **Fin du polling rapide sur Desktop** : authentification `Bearer` sur `/api/v1/watch`, canal push `/api/v1/wait` et superviseur `CollabWatchers` déclenchant instantanément la synchronisation à chaque événement distant.
- **Protection dans la barre des tâches (Tray)** : compteur en direct des flux connectés, infobulle Tray dynamique, avertissement avant fermeture si des collaborateurs sont actifs et arrêt gracieux de l’hôte intégré.

### Stockage binaire sur disque (Schéma `v2`) & sauvegardes `.tar`

- **Zéro Base64 dans SQLite** : les fichiers partagés sont assemblés puis scellés de façon atomique sur disque (`blobs/<projet>/<sha256>.bin`) avec migration automatique `v1 → v2` (`server.v1.bak.sqlite`), téléchargement binaire direct `/api/v1/files/{project}/{id}` (`nosniff`, `CSP: sandbox`) et compaction des reçus d’idempotence de plus de 90 jours.
- **Archives `.tar` vérifiées par `SHA-256`** : `nooki-server backup` / `restore` (ainsi que la sauvegarde depuis Desktop) produisent et vérifient une archive complète (`manifest.json` + `server.sqlite` + `blobs/`).

### Déploiement VPS Docker + HTTPS Caddy, portail Web & sécurité

- **Auto-hébergement clé en main** : ajout de `crates/nooki-server/compose.prod.yaml` et `crates/nooki-server/Caddyfile` (certificat TLS Let's Encrypt automatique), des sous-commandes `nooki-server doctor` et `nooki-server healthcheck` (sonde `HEALTHCHECK` Docker native sans `curl`), de la publication d’image GHCR et d’un assistant guidé Desktop → VPS en 4 étapes.
- **Portail Web Client & durcissement** : design harmonisé Nooki clair/sombre/contraste forcé sans débordement à `320 px` (`125 %` zoom), bandeau dédié aux invités *Portail client*, limitation de débit anti-brute-force (`HTTP 429`) et export de diagnostic local expurgé de tout secret.

## [0.10.0] - 2027-01-01

### Affichage multi-vues dans un projet & Étage Terminal

- **`⌥+clic` sur n’importe quel onglet** (**Git**, **Docs**, **Tickets**, **Checklists**, **Notes liées**) scinde l’espace projet pour combiner jusqu’à trois vues côte à côte, avec redimensionnement fluide et panneaux adaptatifs (`@container`, sommaire Docs et barre latérale Git repliables).
- **Étage Terminal (`⌃\``)** ancre le terminal natif en bas du projet pour le garder sous les yeux pendant l’écriture d’une doc, la relecture d’un diff Git ou le suivi du tableau Kanban.
- **Menu `Vues`** propose six dispositions prêtes en un clic (*Focus*, *Cockpit : Docs | Git + Étage Terminal*, *Builder : Docs + Étage Terminal*, *Agent & Kanban : Tickets + Étage Terminal*, *Cadrage : Docs | Tickets*, *Code & Shell : Git + Étage Terminal*), mémorisées par projet.

### Terminal natif épuré avec choix `zsh` / `bash` par onglet

- Le menu **`▾`** accolé au bouton **`+`** de la barre d’onglets permet d’ouvrir à la volée **`zsh`**, **`bash`**, **`fish`** ou tout autre shell système détecté dans un nouvel onglet.
- Ajout d’un menu clic droit complet (*Copier*, *Coller sans exécuter*, *Interrompre `Ctrl+C`*, *Rechercher*, *Scinder*, *Effacer l’écran*), d’un bouton **Stop** lorsqu’un processus tourne au premier plan et du glisser-déposer de fichiers échappant proprement les chemins POSIX.

### Mode Passerelle Produit ↔ Tech

- Activé par défaut (et commutable vers un mode **Compact 100 % Dev** dans **Paramètres → Général**), il associe sur le même écran l’intention claire au vrai terme technique (`Push · Publier`, `Modifié (M)`, `Nouveau (??)`, `doc à actualiser (drift)`, aperçu direct avant `Commit IA`).
- Nouveau profil d’accueil **Product & Tech Studio (Passerelle Hybride)**, promotion en un clic d’une **Checklist Markdown `→ Ticket`**, préparation directe d’un **agent CLI dans l’Étage Terminal** depuis un ticket Kanban, et modèle documentaire **Produit & Tech (PRD / UX / Architecture / Releases)**.

## [0.9.0] - 2027-01-01

### Added
- **docs**: follow selected Markdown edits and stop on conflicting revisions (4a27c8c)
- **sync**: signal authorized web changes and recheck subscriptions after access changes (4b76ed9)
- **archive**: import into a fresh private project and preserve permitted references (1a3b2c4)
- **web**: share files and manage chat and repository access in the browser (1125c74)
- **chat**: restrict contacts, link shared files and mute individual rooms (0126671)
- **sync**: reconcile individual fields and test abrupt exit and disk exhaustion (50c13f4)
- **board**: support an explicit reversible cutover across Desktop, CLI and MCP (8fde1ed)
- **board**: synchronize configurable columns, capacity limits and sprint lifecycle (5b19488)
- **access**: add project profiles, batch assignment and explicit module overrides (939e833)
- **access**: preview scoped invitations and require consent before team transfer (6ce6b02)
- **server**: freeze migrations, reject incomplete backups and recover guest identities (17bf8e3)
- **projects**: start without Git during onboarding and expose task-only projects (6ed4e70)
- **collaboration**: share notification state and add scoped diagnostics and review history (d56de68)
- **content**: copy selected tickets, tasks and notes and export verified files (432a66e)
- **accounts**: pair and revoke devices, reuse identities and transfer teams (d9eb83b)
- **collaboration**: scope repository reviews and ticket mandates across Desktop, web, CLI and MCP (phase 9) (96067e8)
- **web**: embed browser workspace, isolated client requests and version approval (phase 8) (6f1d66f)
- **chat**: optional channels, private groups, mentions and presence (phase 7) (b833de5)
- **content**: add shared Markdown history, paragraph merging and resumable files (phase 6) (a00ec79)
- **board**: synchronize project tickets and tasks with offline edits and conflict review (phase 5) (e3fb5a8)
- **teams**: scope invites and individual module permissions to team projects (phase 4) (ceaf1e0)
- **server**: add embedded and standalone hosts with durable journal and backups (phase 3) (21ce85d)
- **sync**: persist offline replicas, replay and compare concurrent edits (phase 2) (335c6b9)
- **projects**: support local projects without Git and multiple worktrees (phase 1) (abb95b3)

### Fixed
- **tickets**: release file lock before mutex and isolate the MCP lifecycle test (b7c7917)
- **deps**: update zbus and its macros to 5.19.3 for RUSTSEC-2026-0752 (7e80f2c)
- **archive**: exclude portal copies and verify Desktop exports on a fresh instance (d36889d)
- **sync**: suspend drafts across readmission and clear stale presence on access changes (b0a6559)
- **protocol**: check server compatibility before submitting credentials and content (ebf39b1)
- **windows**: combine Tauri and MinGW resources in a single application manifest (305a4aa)
- **access**: review queued chat after rights changes and release abandoned upload quotas (e467524)
- **projects**: preserve legacy backups and close watchers for detached roots (4e8f94d)
- **sync**: resume closed workspaces and require review after server restoration (5ca26a6)

### Performance & Improvements
- **web**: paginate large projects and load updates by cursor under browser load (c4a68ce)

## [0.8.1] - 2026-12-31

### Une icône plus lisible sur Windows

- Dans la barre des tâches et la zone de notification, le visage de Nooki occupe toute la largeur de l’icône, sans fond carré.
- Les six variantes ont désormais un fond transparent sur Windows. Le thème automatique conserve ses versions claire et sombre.
- L’exécutable intègre 13 tailles d’icône, de 16 à 256 pixels, pour les différents réglages d’affichage de Windows.

## [0.8.0] - 2026-12-31

### Ton premier projet sur un nouveau poste

- Git est inclus sur Windows x64, macOS Apple Silicon et Linux x64. Choisis **Dev Studio** ou **Suite Complète** pour ouvrir l’assistant facultatif. Tu peux aussi le passer et revenir dans **Ajouter un projet**.
- Ouvre un dossier, crée un dépôt ou recherche tes dépôts GitHub et GitNook par propriétaire et par nom. Choisis le dossier de destination ou ouvre la copie déjà présente sur le poste.
- Renseigne ton identité de commit dans Nooki si nécessaire. Les identités Git existantes restent prioritaires.

### Connexions

- **GitHub** propose la reprise explicite d’un compte GitHub CLI, d’un identifiant Git ou d’un jeton personnel. Après avoir installé GitHub CLI, reviens dans Nooki pour relancer la détection. La connexion GitHub par navigateur reste désactivée dans les paquets 0.8.0.
- **GitNook est exclusivement auto-hébergé.** Fournis l’adresse HTTPS de ton instance. La connexion par navigateur nécessite le [correctif serveur](https://github.com/JessicaMalle/nooki/tree/v0.8.0/integrations/gitnook). Les instances antérieures restent utilisables avec un jeton personnel.
- La migration des anciens projets demande ton accord avant de réutiliser un compte. Les erreurs de connexion et de clonage indiquent comment réessayer.

### Maintenance

- Mise à jour des dépendances Linux `zbus` et `zvariant` et de la dépendance de développement `minimatch` à la suite des alertes de sécurité.

## [0.7.4] - 2026-12-29

### Fixed
- **ai**: prevent crashes when streamed responses start with a UTF-8 byte order mark (#30) (340c80d)

## [0.7.3] - 2026-12-29

### Fixed
- **themes**: soften all 24 dark themes for more comfortable reading (#29) (f14ed93)

## [0.7.2] - 2026-12-29

### Security

- SSH credentials now stay with the original account and destination. Nooki checks both user and system host-key policies and isolates terminal output by window.
- Downloads use private files and never replace an existing destination. Remote edits stop if the server cannot replace the original atomically.
- Remote Markdown previews no longer load external resources. Agent file reads and terminal shortcuts have stricter limits.

### Before connecting

- Unlock your OS credential store for the first launch. Nooki moves saved Git and cloud API credentials out of its desktop settings. Re-enter SSH passwords and passphrases after verifying the destination.
- Retried transfers restart from the beginning. The project root shortcut opens a new terminal tab.

## [0.7.1] - 2026-12-28

### Changed
- **Enforced Backlog for New Tickets**:
  - Newly created tickets now **always** start in the **Backlog** column with no column selection option anywhere (UI, Rust store, MCP `create_ticket`, and CLI `nooki tickets create`).
  - Removed per-column inline quick-add buttons from Kanban columns and replaced the `Column` selector in the New Ticket modal with an informative `→ Backlog` indicator.

## [0.7.0] - 2026-12-28

### Added
- **Jira-Style Kanban Ticket Board (`nooki-tickets` + `TicketsWorkspace`)**:
  - Dedicated **Tickets** tab (`⌘3`) inside every Project workspace with a customizable horizontal Kanban board, Backlog/Sprint list view, WIP limits with visual overrun warnings, inline quick-add, real-time filtering (type, priority, label, sprint, ready-only, search), and native pointer drag-and-drop across and within columns.
  - Full Jira-like **Ticket Detail Drawer** with inline title editing, Markdown description preview (`marked` + `DOMPurify`), interactive acceptance criteria, linked source files, 1-click Git branch creation, Epic/child links, `blocked_by` dependency tracking, human & agent activity timeline with structured implementation reports, and active agent lock release.
  - **Hybrid Local-First Storage**: stores tickets as clean Git-friendly Markdown + YAML frontmatter files in `<repo>/.nooki/` (`board.json` + `tickets/<KEY>-001.md`) by default, with a per-project toggle to migrate atomically to private out-of-Git storage (`~/.config/nooki/boards/<space_id>/`) plus an optional 1-click `.gitignore` helper.
  - **Live Integration**: real-time filesystem watcher (`MultiSpaceWatcher` emitting `nooki:tickets-updated`), universal `⌘K` SQLite FTS5 indexing (jumping straight to the matching ticket drawer), 1-click **Promote to Kanban ticket** from project Markdown tasks, and a modular `modules.tickets` toggle in Settings.
- **8 MCP Ticket Tools, CLI & `nooki-tickets` Multi-Agent Skill**:
  - Added 8 MCP tools in `nooki mcp` (17 total): `get_ticket_board`, `get_ticket` (with focused AST RepoMap & Git branch context), `create_ticket`, `update_ticket` (`toggle_criterion_index`), `move_ticket`, `claim_ticket` (lock & blocker enforcement), `add_ticket_comment`, and `complete_ticket` (implementation report, lock release, `in_review` default, and DocNook drift detection).
  - Added `nooki tickets` CLI subcommands (`list`, `show`, `create`, `claim`, `move`, `complete`, `install-skill`).
  - Added the **Agents & Skill MCP** modal for 1-click installation of the `nooki-tickets` skill across `.agents/skills/` (Antigravity / Codex / universal), `.claude/skills/` (Claude Code), and `.cursor/rules/` (Cursor), plus per-ticket **Copy agent prompt** actions and updated Antigravity Nooki plugin (`nooki-mcp-wrapper.mjs` + `skills/nooki-tickets`).

## [0.6.0] - 2026-12-28

### Added
- **24 Curated Light & Dark Themes (`themes.ts` + `ThemePicker` + `AppearanceContext`)**:
  - **Classic & Cozy (7)**: *Nooki Violet*, *Sanctuary Forest*, *Twilight*, *Midnight Ocean*, *Warm Paper*, *Sakura*, and *Graphite*.
  - **Iconic & Dev (7)**: *Catppuccin*, *Nord*, *Dracula*, *Tokyo Night* & *Tokyo Night Day*, *Everforest*, *Gruvbox*, and *Rosé Pine*.
  - **Fun & Pop (10)**: *Soda Pop*, *Unicorn*, *Matcha Latte*, *Sunset Synth*, *Bubblegum*, *Cyber Lime*, *Aurora*, *Yuzu Spritz*, *Nebula*, and *Berry Sorbet*.
  - All palettes include dedicated Light and Dark variants via CSS `light-dark()`, WCAG AA contrast verification, and remain fully independent from both System/Light/Dark mode and App Icon selection.
- **Dedicated Settings → Appearance Tab**:
  - Segmented System/Light/Dark mode selector, visual mini-UI theme cards, category filter pills (*All*, *Classic & Cozy*, *Iconic & Dev*, *Fun & Pop*), and a random *Surprise me* theme picker.
  - Full-app live preview with clean Cancel/Esc rollback, reading typography controls (`Sans` / `Serif` / `Mono` + `13–20 px` text size) across Docs, Grimoires, and Sanctuary, and a `localStorage` boot appearance cache to prevent flash of un-themed content.
- **End-to-End Theme Synchronization & Accessibility**:
  - Bespoke light/dark `xterm.js` terminal palettes for all 24 themes (project terminals, SSH terminal drawer, and Settings preview).
  - Dynamic Mermaid diagram `themeVariables` re-rendering live on theme/mode switches, themed code blocks and lowlight syntax tokens, Forced Colors Mode (`@media (forced-colors: active)`) fallbacks, and live multi-window synchronization across Main, Detached Space, Sanctuary, and Quick Capture windows.
- **Backward-Compatible Rust Persistence (`nooki-core`)**:
  - Added `theme_preset`, `reading_font`, and `reading_font_size` fields to `NookiConfig` with strict allowlist validation and range clamping (`13–20 px`) on load and save.

## [0.5.0] - 2026-12-28

### Added
- **Finder-style SSH/SFTP Explorer & Remote Workspace (`nooki-ssh` + `SshWorkspace`)**:
  - **Connection & Keychain Secrets**: SSH host profiles with `~/.ssh/config` import, local key discovery, ProxyJump support, and OS Keychain storage for passwords and key passphrases.
  - **Finder Navigation & Quick Look**: Miller columns, list, and grid views, tabs, project links, remote file Quick Look preview, Markdown rendering, and atomic editing with `mtime` conflict detection and read-only guard for non-UTF-8 files.
  - **Dual-Pane Transfers**: side-by-side local browser, recursive resumable drag-and-drop SFTP uploads/downloads with auto-refresh, safe local permissions (`0600` temp, `remote & 0o755`), and non-destructive unique filenames on download.
  - **Remote Terminal & Admin/DevOps**: integrated remote PTY terminal drawer (opt-in cwd sync with dirty-line guard + explicit *cd ici* button), remote search, system metrics, `systemd` & Docker controls, live log streaming, local loopback-only SSH tunnels, reusable command snippets, disk usage analyzer, and server security audit.
  - **Simplified Remote Git Management (`SshGitView`)**: repo discovery, status, diff viewer, stage/unstage, commit (+ optional push), fetch/pull/push, branch switching/creation, stash, and discard directly over SSH.

### Security
- **Comprehensive SSH/SFTP & Terminal Hardening**:
  - All non-interactive remote commands run via `/bin/sh -s` over stdin to eliminate shell-quoting injection on non-POSIX login shells (e.g. `fish`).
  - Interactive PTY `cd` strictly allowlists safe path characters; automatic `sync_terminal_cwd` defaults to `false` and skips half-typed command lines.
  - Atomic remote writes and uploads preserve file permissions/ownership/symlinks and use random `CREATE|EXCLUDE` `0600` temp files (mitigating symlink attacks).
  - Host-key verification checks `/etc/ssh/ssh_known_hosts` and `@revoked` entries (hard-block), warns loudly on algorithm downgrade (`UnknownOtherTypesKnown`), drops legacy `ssh-rsa` (SHA-1), and enables post-quantum hybrid KEX (`mlkem768x25519`).
  - Hardened xterm OSC 8 hyperlink handling (`⌘/Ctrl+click`, `http://`/`https://`-only, no default `window.open`), disabled local asset resolution for remote Markdown Quick Look, hardened remote Git invocations (`GIT_TERMINAL_PROMPT=0`, `-c core.fsmonitor=false`, `--no-ext-diff --no-textconv`), option-injection guards (`./` prefix on `-` paths), bounded reads/listings/transfers, and strict host/user/key-size validation.
- **CI & Dependency Auditing**:
  - Added local `npm run audit` / `npm run audit:rust` (`cargo-audit`) scripts, switched `.github/workflows/security.yml` to prebuilt `cargo-audit`, and gated Dependabot auto-merge on both `CI` and `Security Audit`.

## [0.4.1] - 2026-12-28

### Added
- **Refreshed Soft-3D Brand Identity & App Icon Picker (`AppIconPicker` + `app_icon.rs`)**:
  - Redesigned Nooki app icon, full-body website mascot (`nooki-full.png`), and OpenGraph social card (`og-card.png`) in a modernized outline-free soft-3D macOS aesthetic.
  - Added a live **App Icon** selector in **Settings → General** with **Dynamic** (auto-switching Light/Dark with system or app theme) plus 5 alternate icons (**Bright**, **Twilight**, **Leaf**, **Glass**, **Spookie**), updating both the macOS Dock icon at runtime (`NSApplication.setApplicationIconImage`) and all internal Nooki UI surfaces with instant preview and cancel rollback.

## [0.4.0] - 2026-12-28

### Added
- **Integrated Safe PTY Terminal (`nooki-terminal` + `TerminalWorkspace`)**:
  - **Multi-tab & Resizable Split Panes**: dedicated full-page **Terminal** tab (`⌘4`) per project with multi-tab support (`⌘T` / `⌘W`, inline rename, live activity indicators), side-by-side (`⌘D`) and top/bottom (`⌘⇧D`) splits up to 6 visible panes, ability to pull existing tabs into a split (`⌥+click` or tab split action), draggable 50/50 splitters, and pane cycling (`⌘[` / `⌘]`).
  - **Persistent Background & Shared Detached Sessions**: PTY processes stay alive across Git/Docs/Tasks switches, project switches, and `close_to_tray`, and detached project windows synchronize live with the same PTY sessions via a bounded scrollback ring buffer.
  - **Safe Return to Project Root**: 1-click **Racine** button (main toolbar and per-pane header) using shell-specific injection-safe quoting (`zsh`/`bash`/`fish`/PowerShell/`cmd`), automatically blocked while a foreground child process is running.
  - **Security & Ergonomics**: strict isolation from AI harness, MCP server, and Markdown renderer; stripped internal Nooki env vars (no leaked GitNook/GitHub/AI tokens); OSC 52 silent clipboard blocking; `⌘+click` `http://`/`https://`-only link opening; anti-pastejacking multiline paste confirmation modal (with *Paste without executing*); active-child confirmation on tab close; disk folder rename guard when terminals are open; clean process-group teardown on close/quit; and dedicated **Settings → Terminal** tab (shell selector, theme Auto/Dark/Light, font size, multiline paste guard toggle) plus modular `modules.terminal` toggle.

## [0.3.0] - 2026-12-27

### Added
- **Advanced Git without the terminal (`nooki-git` + `GitWorkspace`)**:
  - **Branches & Stash**: dedicated Branches modal (create, switch, inspect commits for cherry-pick, delete with `-D` fallback for unmerged branches) and quick Stash modal (save with untracked `-u`, pop, apply, drop).
  - **Per-commit actions**: reword commits (`--amend --only` for `HEAD`, non-interactive rebase for older commits), cross-branch cherry-pick, safe revert, soft reset on `HEAD`, and 1-click "Bisect from here".
  - **Visual History Organizer**: reorder commits via drag-and-drop or arrow buttons, reword, squash (with optional combined message), and drop, scoped to local unpushed commits by default with an explicit warning toggle for pushed commits and `--autostash` support.
  - **Guided Git Bisect**: start modal + persistent interactive banner (`Good` / `Bad` / `Skip` / `Stop`) that highlights the exact culprit commit and restores the original branch on reset.
  - **Conflict Resolution & Safe Force Push**: active operation banner (`Continue` / `Abort`), side-by-side Ours / Theirs / Both conflict resolver for full-project rebases/cherry-picks/reverts, and `--force-with-lease` confirmation when local history diverges.

## [0.1.0] - 2026-12-18

### Added
- Initial release of DocNook for the Nook suite (Tauri v2 + React 19 + TypeScript + Tailwind v4 + Rust).
- Canonical DocNook documentation convention (`docs/docnook.json`, `01-overview` through `05-reference`, `docs/assets/`, YAML frontmatter, `index.md` sub-pages) with non-destructive discovery and 1-click initialization.
- Multi-repository Library, parent folder scanner, GitHub/GitNook cloning, quick project rail switcher, and `Cmd+K` cross-repo search.
- Notion-like TipTap editor with `/` slash commands, floating bubble menu, GitHub-native callouts, tables, syntax-highlighted code blocks, image pasting into `docs/assets/`, page metadata header, Table of Contents, auto-save, external file watcher, and Read/Lock mode.
- Doc-scoped Git workflow: branch indicator, doc-only staging & commits (`docs:` prefix), multi-remote Pull/Push, per-page Git history & 1-click restore, visual Markdown conflict resolution, and GitNook server integration (`gnp_...`).
- Nook violet light/dark design system and FR/EN localization.
