#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: ./scripts/release.sh <version>  (ex: ./scripts/release.sh 0.8.0)" >&2
  exit 1
fi

VERSION="${1#v}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "Invalid semver version: $VERSION" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

node scripts/release-notes.mjs apply --version "$VERSION"
cargo check --workspace >/dev/null
git status --short

cat <<EOF

Version mise à jour vers v$VERSION (manifestes + CHANGELOG.md + README.md) !
Note : désormais, il suffit de pousser des commits feat:/fix:/perf: sur main
pour que GitHub Actions gère toute la release automatiquement.

Pour pousser cette release manuelle :
  git add package.json package-lock.json src-tauri/tauri.conf.json src-tauri/Cargo.toml crates/docnook-cli/Cargo.toml Cargo.lock README.md CHANGELOG.md
  git commit -m "chore: release v$VERSION"
  git tag "v$VERSION"
  git push origin main --tags
EOF
