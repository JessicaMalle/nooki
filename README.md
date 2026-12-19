<div align="center">
  <img src="docs/assets/nooki.png" alt="Nooki — DocNook mascot" width="132" />
  <h1>DocNook</h1>
  <p><em>Your repos' documentation, edited like Notion and versioned with Git.</em></p>
</div>

A cozy, local-first desktop documentation studio for the **Nook** family. Connect your local or remote Git repositories, organize their docs with a clean **DocNook nomenclature**, edit pages in a Notion-like WYSIWYG canvas, and commit/sync **strictly your documentation files** with GitNook or GitHub.

## The Nook Family

- **[GitNook](https://github.com/JessicaMalle/gitnook)** — *"Not GitHub, just enough."* Single-binary self-hosted Git forge in Rust + SQLite + embedded SSH + Docker.
- **[GitNook Desktop](https://github.com/JessicaMalle/gitnook-desktop)** — Visual macOS Git client (Dock + Menu Bar) with lightweight AI commits, multi-remote sync, and 1-click GitNook linking.
- **[NoteNook](https://github.com/JessicaMalle/notenook)** — Local-first Markdown notes (**Grimoires**), mental dump sanctuary, WYSIWYG editor, and todo lists, synced with Git.
- **[DocNook](https://github.com/JessicaMalle/docnook)** *(this repository)* — Multi-repo project documentation hub with canonical `docs/` nomenclature, Notion-like editing, and doc-scoped Git versioning.

## Highlights

- **Canonical DocNook Nomenclature**: root files (`README.md`, `CHANGELOG.md`, `SECURITY.md`) kept clean without frontmatter + `docs/docnook.json` + numbered sections (`01-overview` → `05-reference`) + `docs/assets/` + YAML frontmatter + nested `folder/index.md` sub-pages.
- **Non-Destructive Onboarding**: works immediately on existing repositories, adds a 1-click **Initialize DocNook** action, and exports a ready-to-paste AI prompt so coding agents follow the convention automatically.
- **Multi-Repo Library & Switcher**: add local folders, scan a parent directory (e.g. `~/Projects/apps`) in 1 click, or clone from GitHub / your self-hosted **GitNook** server. Jump anywhere with `Cmd+K`.
- **Notion-like Editor**: slash `/` command menu, floating selection bubble menu, GitHub-native callouts (`[!NOTE]`, `[!TIP]`, `[!WARNING]`, `[!IMPORTANT]`, `[!CAUTION]`), editable tables, syntax-highlighted code blocks, image pasting into `docs/assets/`, right-hand Table of Contents, auto-save, live file watcher, and Read/Lock mode.
- **Doc-Scoped Git Versioning**: stages and commits **only** documentation files (never touches your in-progress code changes), with multi-remote Pull/Push (GitHub + GitNook), per-page Git history & 1-click restore, and visual Markdown conflict resolution.

## Development & Build

```bash
npm install

# Development mode
npm run tauri dev

# Run tests & typecheck
npm run test
npm run build

# Build and verify the macOS app and installer (.app + .dmg)
npm run setup:macos
```

The setup script uses the lockfile, runs lint and tests, and builds both macOS
artifacts. It uses ad hoc signing by default for local use. To distribute the
app, set `APPLE_SIGNING_IDENTITY` to a Developer ID identity and configure
Apple notarization credentials. Ad hoc builds are not notarized and Gatekeeper
may require approval.

The artifacts are written to `src-tauri/target/release/bundle/macos/`. Open the
DMG and drag `DocNook.app` to the Applications folder to install it.

For a manual build with your own signing configuration:

```bash
npm run tauri build -- --bundles app,dmg
```
