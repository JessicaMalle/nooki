#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Ad hoc signing is suitable for locally built apps. Set this to a Developer ID
# identity when preparing an app for distribution.
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"

npm ci
npm run lint
npm test
npm run test:rust
npm run tauri build -- --bundles app,dmg

BUNDLE_DIR="target/release/bundle"
if [[ ! -d "$BUNDLE_DIR" && -d "src-tauri/target/release/bundle" ]]; then
  BUNDLE_DIR="src-tauri/target/release/bundle"
fi

APP_PATH="$BUNDLE_DIR/macos/DocNook.app"
DMG_PATH="$(find "$BUNDLE_DIR/dmg" -maxdepth 1 -type f -name '*.dmg' -print -quit)"

codesign --verify --deep --strict "$APP_PATH"
if [[ -z "$DMG_PATH" ]]; then
  echo "No DMG was generated" >&2
  exit 1
fi
hdiutil verify "$DMG_PATH"

printf '\nApp: %s\nDMG: %s\n' "$APP_PATH" "$DMG_PATH"
if [[ "$APPLE_SIGNING_IDENTITY" == "-" ]]; then
  printf 'Local ad hoc build: Gatekeeper may require approval. Use a Developer ID identity and notarization for distribution.\n'
fi
