<div align="center">
  <img src="website/assets/nooki-full.png" alt="Nooki mascot" width="156" />
  <h1>Nooki</h1>
  <p><strong>Git, documentation, grimoire de notes et tâches réunis dans une seule application native locale.</strong></p>
  <p>
    <a href="https://jessicamalle.github.io/nooki/">Site vitrine</a> ·
    <a href="https://github.com/JessicaMalle/nooki/releases/latest">Télécharger (macOS · Windows · Linux)</a> ·
    <a href="https://github.com/JessicaMalle/gitnook">GitNook Server</a>
  </p>
</div>

---

**Nooki** est un studio desktop *local-first* écrit en **Rust + Tauri v2 + React** qui remplace le jonglage permanent entre ton client Git, tes docs Markdown, tes carnets de notes et tes tâches — **100 % sur ta machine**, sans compte, sans abonnement et sans télémétrie.

## Fonctionnalités clés

- **Git clair & multi-remotes** — Diff lisible, historique, commits assistés par IA et push simultané vers GitHub, GitLab ou ton serveur self-hosted **[GitNook](https://github.com/JessicaMalle/gitnook)**.
- **Documentation vivante (DocNook)** — Éditeur Markdown façon Notion (menu `/`, callouts GitHub, tableaux, sommaire live), vérification des liens internes et recherche universelle (`⌘K` / `Ctrl+K`).
- **Grimoire & tâches par projet** — Carnet de notes global, tâches liées à chaque dépôt et capture rapide depuis la barre des menus / tray.
- **Organisation sans friction** — Rail gauche redimensionnable (`⌘\`), groupes pliables façon Discord, bibliothèque rapide (`⌘P`), fenêtres détachables et renommage transactionnel de projets/dossiers disque avec rollback automatique.
- **Serveur MCP local & vie privée** — CLI `nooki` / `docnook` avec serveur MCP local pour connecter tes agents IA (Claude, Cursor, Antigravity…) tout en bloquant l'accès aux espaces marqués privés.
- **Mises à jour automatiques signées** — Détection, vérification de signature Ed25519 et installation directement dans l'application.

## Téléchargement

Récupère la dernière version sur la page **[Releases](https://github.com/JessicaMalle/nooki/releases/latest)** :

| Plateforme | Format |
| :--- | :--- |
| **macOS** (Apple Silicon) | `.dmg` — glisser `Nooki.app` dans `/Applications` |
| **Windows** (x64) | `.exe` (NSIS) ou `.msi` |
| **Linux** (x64) | `.AppImage`, `.deb` ou `.rpm` |

## Architecture du dépôt

```text
├── src/                    # Interface React 19 + TypeScript + Vite
├── src-tauri/              # Application desktop Tauri v2 (nooki-desktop)
├── crates/
│   ├── nooki-core/         # Config, recherche universelle, migration, renommage sûr
│   ├── nooki-git/          # Moteur Git multi-remotes & authentification
│   ├── nooki-notes/        # Grimoire Markdown, tâches & capture rapide
│   ├── nooki-forge/        # Connecteur GitNook self-hosted
│   ├── docnook-core/       # Moteur de documentation, lint & serveur MCP local
│   └── docnook-cli/        # Binaires CLI `nooki` et `docnook`
├── website/                # Site vitrine statique (GitHub Pages)
└── scripts/release.sh      # Script de bump de version multi-fichiers
```

## Développement & Build

### Prérequis
- Node.js 22+
- Rust stable (`rustfmt`, `clippy`)
- Dépendances système Tauri v2 selon ton OS

### Commandes locales

```bash
npm ci

# Lancer l'app en mode développement
npm run tauri dev

# Vérifier le frontend (TypeScript, ESLint, Vitest)
npm run typecheck && npm run lint && npm test

# Vérifier le backend Rust
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Compiler le bundle desktop local
npm run tauri build
```

### Publier une nouvelle release (macOS + Windows + Linux)

```bash
./scripts/release.sh 0.3.0
git add -u && git commit -m "chore: release v0.3.0"
git tag v0.3.0 && git push origin main --tags
```

GitHub Actions lance le quality gate, compile et signe les binaires pour macOS, Windows et Linux, génère `latest.json` et publie la release automatiquement.
