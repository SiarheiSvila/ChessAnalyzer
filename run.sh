#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

[ -d node_modules ] || npm install

if [ ! -f .env ]; then
  echo "Missing .env. Create it with STOCKFISH_PATH (e.g. \$(which stockfish)), see README." >&2
  exit 1
fi

exec npm run start
