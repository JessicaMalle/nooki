<div align="center">
  <img src="website/assets/nooki-full.png" alt="Nooki mascot" width="156" />
  <h1>Nooki</h1>
  <p><strong>Git, SSH/SFTP, terminal, documentation, notes, and tasks united in a single local-first native desktop app.</strong></p>
  <p>
    <a href="https://jessicamalle.github.io/nooki/">Website</a> ·
    <a href="https://github.com/JessicaMalle/nooki/releases/latest">Download (macOS · Windows · Linux)</a> ·
    <a href="https://github.com/JessicaMalle/gitnook">GitNook Server</a>
  </p>
  <p>
    <a href="https://github.com/JessicaMalle/nooki/actions/workflows/ci.yml"><img src="https://github.com/JessicaMalle/nooki/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
    <a href="https://github.com/JessicaMalle/nooki/actions/workflows/security.yml"><img src="https://github.com/JessicaMalle/nooki/actions/workflows/security.yml/badge.svg?branch=main" alt="Security Audit" /></a>
    <a href="https://github.com/JessicaMalle/nooki/actions/workflows/codeql.yml"><img src="https://github.com/JessicaMalle/nooki/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL" /></a>
    <a href="https://github.com/JessicaMalle/nooki/releases/latest"><img src="https://img.shields.io/github/v/release/JessicaMalle/nooki?label=release" alt="Latest Release" /></a>
    <a href="LICENSE"><img src="https://badgen.net/badge/license/MIT/purple" alt="MIT License" /></a>
  </p>
</div>

---

**Nooki** is a *local-first* desktop workspace built with **Rust + Tauri v2 + React** that replaces constant context-switching between your Git client, terminal, SSH/SFTP manager, Markdown docs, notebooks, and task lists — **100% on your machine**, with no account, no subscription, and no telemetry.

<p align="center">
  <img src="docs/assets/nooki-preview.png" alt="Nooki desktop workspace showing project rail, multi-remote Git diff, docs, Kanban tickets, terminal, SSH/SFTP, and linked Grimoire" width="100%" />
</p>

## Your first project

Install [Nooki](https://github.com/JessicaMalle/nooki/releases/latest) and choose **Dev Studio** or **Suite Complète**. Git comes with the desktop app. You can skip setup and come back through **Ajouter un projet**.

1. Open a local folder, create a repository or choose **Cloner**. Add a commit name and email if needed. Existing Git identities take priority.
2. For **GitHub**, confirm a local GitHub CLI session, Git credential or personal token. If you just installed GitHub CLI, switch back to Nooki or select **Vérifier à nouveau**. The official 0.8.0 packages do not enable GitHub browser sign-in.
3. For **GitNook**, enter the HTTPS address of your **self-hosted** server. Nooki has no default GitNook instance. Browser pairing needs the [server update](integrations/gitnook/README.md). Older servers work with a personal token.
4. Search by owner or repository name, check the destination folder and select **Cloner et ouvrir**. Choose **Ouvrir** for a project Nooki already knows. You can also paste an HTTPS or SSH URL.

[Guide de démarrage en français](docs/03-guides/getting-started.md)

**Nooki Collaboration · self-hosted team workspace & client portal** — [Guide & Docker/Caddy HTTPS setup (FR)](docs/03-guides/collaboration.md) · [Validation & test results (FR)](docs/01-overview/collaboration/etat.md) · [Specifications (FR)](docs/01-overview/collaboration/index.md)

## Screenshots

All screenshots use sample studio data (*aetherloom*, *starlight-api*, *Studio Notes*).

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/tickets.png" alt="Nooki Kanban tickets board with WIP limits and MCP agent lock" width="100%" />
      <p align="center"><strong>Kanban Tickets &amp; MCP Lock (<code>⌘3</code>)</strong><br /><sub>Backlog-first creation, WIP limits, active sprint filter &amp; AI agent locking.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/docs.png" alt="Nooki living documentation in light mode" width="100%" />
      <p align="center"><strong>Living Documentation (Light Mode)</strong><br /><sub>Markdown callouts, tables, code blocks, wikilinks &amp; code freshness score.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/terminal.png" alt="Nooki split PTY terminal in Tokyo Night theme" width="100%" />
      <p align="center"><strong>Split PTY Terminal (Tokyo Night · <code>⌘5</code>)</strong><br /><sub>Multi-tab split panes (<code>⌘D</code>), synced palettes &amp; strict secret isolation.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/ssh.png" alt="Nooki Finder-style SSH/SFTP explorer with Miller columns" width="100%" />
      <p align="center"><strong>Finder-Style SSH/SFTP Explorer</strong><br /><sub>Miller columns, pinned paths, atomic edits, transfers &amp; remote Git.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/grimoire.png" alt="Nooki Markdown Grimoire notebook in Everforest theme" width="100%" />
      <p align="center"><strong>Grimoire Notes &amp; Tasks (Everforest)</strong><br /><sub>Project-linked Markdown notes, checklists, wikilinks &amp; backlinks.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="website/assets/screenshots/themes.png" alt="Nooki Appearance settings with 24 light and dark themes" width="100%" />
      <p align="center"><strong>24 Light/Dark Themes &amp; App Icons</strong><br /><sub>Classic, Dev &amp; Fun palettes synced with xterm &amp; Mermaid + 6 app icons.</sub></p>
    </td>
  </tr>
</table>

## Key Features

- **Clear Git & advanced workflows without the terminal** — Readable diffs, AI-assisted commit messages, simultaneous multi-remote push (GitHub, GitLab, **[GitNook](https://github.com/JessicaMalle/gitnook)**), branch & stash management, visual history organizer (reorder, reword, squash, drop), cross-branch cherry-pick, guided Git bisect, side-by-side conflict resolution, and safe `--force-with-lease` push.
- **Integrated safe PTY terminal (`⌘5`)** — Native multi-tab shell per project (`portable-pty` + `xterm.js`) with resizable split panes (`⌘D` / `⌘⇧D`), persistent background sessions shared with detached windows, a new tab at the project root, anti-pastejacking multiline paste confirmation, OSC 52 blocking, hardened OSC 8 hyperlink handling, and a minimal inherited environment. See [security and upgrade notes](SECURITY.md).
- **Finder-style SSH/SFTP Explorer & Remote DevOps (`nooki-ssh`)** — Connect to remote servers via SSH with Keychain-stored secrets, Miller columns / list / grid views, Quick Look preview & atomic editing (with mtime conflict detection and read-only guard for non-UTF-8 files), dual-pane local browser, recursive resumable drag-and-drop SFTP transfers, integrated remote PTY terminal (opt-in cwd sync & explicit *cd ici*), remote search, system metrics, `systemd` & Docker controls, live log streaming, local SSH tunnels, command snippets, disk analyzer, security audit, and simplified **remote Git** management (status, diff, stage, commit, pull/push, branches, stash).
- **Living documentation (DocNook)** — Notion-style Markdown editor (`/` slash menu, GitHub callouts, tables, live table of contents), internal link verification, and universal search (`⌘K` / `Ctrl+K`).
- **Grimoire notes & project tasks** — Global Markdown notebook, per-repository tasks, and quick capture directly from the menu bar / system tray.
- **Kanban tickets & MCP agent skill (`nooki-tickets`)** — Per-project **Tickets** tab (`⌘3`) with hybrid Markdown/YAML storage (`.nooki/` in Git or private out-of-Git) or live shared team replica sync, Backlog-first creation, drag-and-drop columns with WIP limits, Sprint/Backlog view, 8 MCP ticket tools with agent locking & AST RepoMap context, `nooki tickets` CLI, and 1-click `nooki-tickets` skill installation for Antigravity, Claude Code, Cursor, and Codex.
- **Self-hosted team collaboration & client portal (`⌘7`)** — First-class splittable **Équipe** view (`⌥+clic`, *Studio Équipe* preset) powered by an embedded host or standalone `nooki-server` container (`crates/nooki-server/compose.prod.yaml` with automatic Caddy HTTPS), offline-first SQLite replica queue with real-time push & 3-column conflict merger, disk-backed binary attachments with SHA-256 `.tar` bundle backups, role presets, and an accessible zero-install Web Client Portal.
- **Frictionless organization, 24 themes & custom app icons** — Resizable left rail (`⌘\`), Discord-style collapsible groups, quick project switcher (`⌘P`), detachable windows, transactional project/folder renaming on disk with automatic rollback, a dedicated **Appearance** tab with **24 light/dark themes** (*Classic & Cozy*, *Iconic & Dev*, and *Fun & Pop*, synced with xterm & Mermaid) + reading typography (`Sans`/`Serif`/`Mono`, `13–20 px`), and a live macOS-style app icon picker (**Dynamic** auto Light/Dark + **Bright**, **Twilight**, **Leaf**, **Glass**, **Spookie**).
- **Local MCP server & privacy** — `nooki` / `docnook` CLI with a built-in local MCP server to connect your AI agents (Claude, Cursor, Antigravity…) while strictly blocking access to spaces marked private.
- **Signed automatic updates** — Built-in update detection, Ed25519 signature verification, and seamless in-app installation.

## Download

Grab the latest build from the **[Releases](https://github.com/JessicaMalle/nooki/releases/latest)** page:

| Platform | Format |
| :--- | :--- |
| **macOS** (Apple Silicon) | `.dmg` — drag `Nooki.app` into `/Applications` |
| **Windows** (x64) | `.exe` (NSIS) or `.msi` |
| **Linux** (x64) | `.AppImage`, `.deb`, or `.rpm` |

## Repository Architecture

```text
├── src/                    # React 19 + TypeScript + Vite frontend
├── src-tauri/              # Tauri v2 desktop application (nooki-desktop)
├── crates/
│   ├── nooki-core/         # Config, universal search, migration, safe renaming
│   ├── nooki-git/          # Multi-remote Git engine & authentication
│   ├── nooki-notes/        # Markdown notebook, tasks & quick capture
│   ├── nooki-tickets/      # Per-project Kanban ticket store, sprint views & agent skill
│   ├── nooki-terminal/     # Safe cross-platform PTY session manager
│   ├── nooki-ssh/          # Hardened SSH/SFTP Finder, DevOps, tunnels & remote Git
│   ├── nooki-forge/        # GitHub and self-hosted GitNook connectors
│   ├── docnook-core/       # Documentation engine, link checker & local MCP server
│   └── docnook-cli/        # `nooki` and `docnook` CLI binaries
├── website/                # Static landing page (GitHub Pages)
└── scripts/release.sh      # Multi-file version bump helper
```

## Development & Build

### Prerequisites
- Node.js 22+
- Rust stable (`rustfmt`, `clippy`)
- Tauri v2 system dependencies for your OS

### Local commands

```bash
npm ci

# Run the app in development mode
npm run tauri dev

# Check frontend (TypeScript, ESLint, Vitest)
npm run typecheck && npm run lint && npm test

# Check Rust workspace
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Run dependency security audits (npm audit + cargo audit)
npm run audit

# Build a local desktop bundle
npm run tauri build
```

### First-run integrations

Packaged builds include Git from [dugite-native](https://github.com/desktop/dugite-native/releases/tag/v2.56.1-1). The Tauri build hook downloads and verifies the pinned archive before bundling it. For cross-builds set `NOOKI_BUNDLE_TARGET` to the release target triple. The supported builds are Windows x64, Linux x64 and macOS arm64. Development uses system Git when the bundled runtime is absent.

For GitHub sign-in, register a GitHub App that supports installation by the intended accounts. Enable Device Flow and grant repository Contents read and write with Metadata read. Users choose the repositories when installing the app. User tokens are limited by the permissions of both the installation and the user. Configure these **public** values before building.

| Local environment | GitHub Actions repository variable | Value |
| --- | --- | --- |
| `NOOKI_GITHUB_CLIENT_ID` | `NOOKI_GITHUB_CLIENT_ID` | Client ID of the GitHub App |
| `VITE_GITHUB_APP_SLUG` | `NOOKI_GITHUB_APP_SLUG` | App slug from its public installation URL |

Keep client secrets, private keys and personal tokens out of builds. Without the client ID, browser sign-in to GitHub is unavailable. Users can still explicitly choose an existing local connection, use a personal token or work offline.

GitNook is self-hosted only. Each operator can add browser pairing with the [GitNook server patch and deployment guide](integrations/gitnook/README.md). Older instances support the manual token fallback.

### Publishing a new release (macOS + Windows + Linux)

Merging a versioned change into main starts **Release Nooki**. For conventional fixes and features without a version bump, the workflow creates the version and changelog commit directly on a new tag. This keeps main protected and requires no personal access token. The tag and the published release are authoritative for those versions. **Actions → Release Nooki** also accepts a manual bump. Use **Prepare Release** only when a separate version PR is desired. The release gate checks all signed updater packages and the presence of the macOS disk image before publication.

Or from the CLI:

```bash
./scripts/release.sh 0.3.0
git add -u && git commit -m "chore: release v0.3.0"
git tag v0.3.0 && git push origin main --tags
```

## Security

See [SECURITY.md](SECURITY.md) for the security architecture (path sandboxing, Git protocol hardening, hardened SSH/SFTP client, isolated PTY terminal, DOMPurify sanitization) and vulnerability reporting. Dependencies are continuously audited with Dependabot, daily `npm audit` / `cargo audit` (RustSec) checks, and CodeQL.

## License

Nooki is open-source software licensed under the [MIT License](LICENSE).
