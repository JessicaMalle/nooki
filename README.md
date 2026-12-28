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
    <a href="https://github.com/JessicaMalle/nooki/releases/latest"><img src="https://badgen.net/badge/release/v0.7.0/blue" alt="Latest Release" /></a>
    <a href="LICENSE"><img src="https://badgen.net/badge/license/MIT/purple" alt="MIT License" /></a>
  </p>
</div>

---

**Nooki** is a *local-first* desktop workspace built with **Rust + Tauri v2 + React** that replaces constant context-switching between your Git client, terminal, SSH/SFTP manager, Markdown docs, notebooks, and task lists — **100% on your machine**, with no account, no subscription, and no telemetry.

<p align="center">
  <img src="docs/assets/nooki-preview.png" alt="Nooki desktop workspace showing project rail, multi-remote Git diff, docs, tasks, and linked Grimoire" width="100%" />
</p>

## Key Features

- **Clear Git & advanced workflows without the terminal** — Readable diffs, AI-assisted commit messages, simultaneous multi-remote push (GitHub, GitLab, **[GitNook](https://github.com/JessicaMalle/gitnook)**), branch & stash management, visual history organizer (reorder, reword, squash, drop), cross-branch cherry-pick, guided Git bisect, side-by-side conflict resolution, and safe `--force-with-lease` push.
- **Integrated safe PTY terminal (`⌘4`)** — Native multi-tab shell per project (`portable-pty` + `xterm.js`) with resizable split panes (`⌘D` / `⌘⇧D`), persistent background sessions shared with detached windows, 1-click return to project root, anti-pastejacking multiline paste confirmation, OSC 52 blocking, hardened OSC 8 hyperlink handling, and strict isolation from AI/MCP and Nooki secrets.
- **Finder-style SSH/SFTP Explorer & Remote DevOps (`nooki-ssh`)** — Connect to remote servers via SSH with Keychain-stored secrets, Miller columns / list / grid views, Quick Look preview & atomic editing (with mtime conflict detection and read-only guard for non-UTF-8 files), dual-pane local browser, recursive resumable drag-and-drop SFTP transfers, integrated remote PTY terminal (opt-in cwd sync & explicit *cd ici*), remote search, system metrics, `systemd` & Docker controls, live log streaming, local SSH tunnels, command snippets, disk analyzer, security audit, and simplified **remote Git** management (status, diff, stage, commit, pull/push, branches, stash).
- **Living documentation (DocNook)** — Notion-style Markdown editor (`/` slash menu, GitHub callouts, tables, live table of contents), internal link verification, and universal search (`⌘K` / `Ctrl+K`).
- **Grimoire notes & project tasks** — Global Markdown notebook, per-repository tasks, and quick capture directly from the menu bar / system tray.
- **Jira-style Kanban tickets & MCP agent skill (`nooki-tickets`)** — Per-project **Tickets** tab (`⌘3`) with hybrid Markdown/YAML storage (`.nooki/` in Git or private out-of-Git), drag-and-drop columns with WIP limits, Sprint/Backlog view, 8 MCP ticket tools with agent locking & AST RepoMap context, `nooki tickets` CLI, and 1-click `nooki-tickets` skill installation for Antigravity, Claude Code, Cursor, and Codex.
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
│   ├── nooki-terminal/     # Safe cross-platform PTY session manager
│   ├── nooki-ssh/          # Hardened SSH/SFTP Finder, DevOps, tunnels & remote Git
│   ├── nooki-forge/        # Self-hosted GitNook connector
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

### Publishing a new release (macOS + Windows + Linux)

Run **Actions → Prepare Release → Run workflow** (`patch` / `minor` / `major` or exact version) to open a release PR that bumps every version file and updates the release badge in `README.md`. Merging that PR into `main` automatically runs the quality gate, builds and signs binaries for macOS, Windows, and Linux, generates `latest.json`, and publishes the GitHub Release.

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
