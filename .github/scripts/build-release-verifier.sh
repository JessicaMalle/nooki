#!/usr/bin/env bash
set -euo pipefail

# nooki-core links the Linux keyring backend even for the verifier example.
sudo apt-get update
sudo apt-get install -y --no-install-recommends libdbus-1-dev pkg-config
cargo test --locked -p nooki-core --example verify_release
cargo build --locked -p nooki-core --example verify_release
