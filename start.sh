#!/usr/bin/env sh
# Starts AC War Room in your browser on macOS or Linux (no AC Council Studio needed).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install Node.js 22.13 or newer (24 recommended) from https://nodejs.org" >&2
  exit 1
fi
exec node server/index.js "$@"
