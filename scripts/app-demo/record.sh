#!/usr/bin/env bash
# Builds Markora App and records APP_README.md's demo GIFs into docs/app-demo/.
# Usage: scripts/app-demo/record.sh [--no-build] [scene ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

NO_BUILD=0
SCENES=()
for arg in "$@"; do
  if [ "$arg" = "--no-build" ]; then
    NO_BUILD=1
  else
    SCENES+=("$arg")
  fi
done

if [ "$NO_BUILD" -eq 0 ]; then
  pnpm build:app
fi

exec xvfb-run -a -s "-screen 0 2560x1600x24 -nolisten tcp" \
  node scripts/app-demo/scenes.mjs "${SCENES[@]}"
