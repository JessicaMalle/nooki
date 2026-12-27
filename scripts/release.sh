#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]]; then
  echo "Usage: ./scripts/release.sh <version>  (ex: ./scripts/release.sh 0.3.0)" >&2
  exit 1
fi

VERSION="${1#v}"
if [[ ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]]; then
  echo "Invalid semver version: $VERSION" >&2
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

node -e "
const fs = require('fs');
for (const file of ['package.json', 'src-tauri/tauri.conf.json']) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  data.version = '$VERSION';
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}
for (const file of ['src-tauri/Cargo.toml', 'crates/docnook-cli/Cargo.toml']) {
  const raw = fs.readFileSync(file, 'utf8');
  const next = raw.replace(/^version = \"[^\"]+\"/m, 'version = \"$VERSION\"');
  fs.writeFileSync(file, next);
}
const readme = fs.readFileSync('README.md', 'utf8');
fs.writeFileSync(
  'README.md',
  readme.replace(
    /https:\/\/badgen\.net\/badge\/release\/v[^/]+\/blue/g,
    'https://badgen.net/badge/release/v$VERSION/blue'
  )
);
"

cargo check --workspace >/dev/null
git status --short

cat <<EOF

Version mise à jour vers v$VERSION !
Étapes suivantes pour publier la release automatique sur GitHub (JessicaMalle/nooki) :

  git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml crates/docnook-cli/Cargo.toml Cargo.lock README.md
  git commit -m "Release v$VERSION"
  git tag "v$VERSION"
  git push origin main --tags
EOF
