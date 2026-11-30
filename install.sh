#!/usr/bin/env bash
# Thin wrapper for install.mjs (the real installer; also works on Windows via `node install.mjs`).
set -euo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if command -v node >/dev/null 2>&1; then exec node "$DIR/install.mjs" "$@"; fi
echo "Node.js not found. Manual install: copy every folder in $DIR/skills/ into your agent's skills folder"
echo "(e.g. ~/.claude/skills/). The skills work without Node; only the optional helper script needs it."
exit 1
