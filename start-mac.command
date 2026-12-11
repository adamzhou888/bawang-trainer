#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "需要 Node.js 22 或更高版本：https://nodejs.org/"
  read -r _
  exit 1
fi
node server.mjs --open
