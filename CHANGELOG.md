# Changelog

All notable changes to **DocNook** will be documented in this file.

## [0.1.0] - 2026-12-18

### Added
- Initial release of DocNook for the Nook suite (Tauri v2 + React 19 + TypeScript + Tailwind v4 + Rust).
- Canonical DocNook documentation convention (`docs/docnook.json`, `01-overview` through `05-reference`, `docs/assets/`, YAML frontmatter, `index.md` sub-pages) with non-destructive discovery and 1-click initialization.
- Multi-repository Library, parent folder scanner, GitHub/GitNook cloning, quick project rail switcher, and `Cmd+K` cross-repo search.
- Notion-like TipTap editor with `/` slash commands, floating bubble menu, GitHub-native callouts, tables, syntax-highlighted code blocks, image pasting into `docs/assets/`, page metadata header, Table of Contents, auto-save, external file watcher, and Read/Lock mode.
- Doc-scoped Git workflow: branch indicator, doc-only staging & commits (`docs:` prefix), multi-remote Pull/Push, per-page Git history & 1-click restore, visual Markdown conflict resolution, and GitNook server integration (`gnp_...`).
- Nook violet light/dark design system and FR/EN localization.
