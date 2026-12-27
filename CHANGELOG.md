# Changelog

All notable changes to **Nooki** will be documented in this file.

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
