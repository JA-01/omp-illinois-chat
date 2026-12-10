#!/usr/bin/env bash
# Clones the Illinois Chat source the plugin was checked against into upstream/ and
# installs its frontend dependencies, for `bun run test:upstream` and `bun run gen:catalog`.
set -euo pipefail
cd "$(dirname "$0")/.."
commit=8c0213622e6c0a033d4385cc8277c0ec910ea67f
if [[ ! -d upstream/Illinois-Chat ]]; then
	git clone https://github.com/Center-for-AI-Innovation/Illinois-Chat.git upstream/Illinois-Chat
fi
git -C upstream/Illinois-Chat fetch --quiet origin "$commit"
git -C upstream/Illinois-Chat checkout --quiet "$commit"
(cd upstream/Illinois-Chat/apps/frontend && npm ci --ignore-scripts --no-audit --no-fund)
