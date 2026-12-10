#!/usr/bin/env bash
# Links a copy of the plugin into omp for local testing; rerun it after each change.
# omp hands extensions its own built-in @oh-my-pi/* packages only when no node_modules
# on the way up holds them, and this repo's node_modules (dev dependencies for types and
# tests) would shadow them, so omp gets a copy that lives outside the repo.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
dest="${XDG_CACHE_HOME:-$HOME/.cache}/omp-illinois-chat-dev"
rm -rf "$dest"
mkdir -p "$dest"
cp -R "$root/package.json" "$root/src" "$root/README.md" "$root/LICENSE" "$dest/"
omp plugin link "$dest"
