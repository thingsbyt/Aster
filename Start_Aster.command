#!/bin/sh
fail() {
  printf '%s\n' "$1" 'Press Return to close.' >&2
  read -r ignored || :
  exit 1
}
cd -- "$(dirname "$0")" || fail 'Could not open the Aster folder.'
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export PATH
app="./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
if command -v node >/dev/null 2>&1; then
  node scripts/first-run.cjs || fail 'See README.md for setup and checks.'
elif [ ! -x "$app" ]; then
  fail 'Install Node.js 24 with npm from https://nodejs.org/ and reopen this launcher.'
fi
if [ "$1" = --practice ]; then set -- --practice; else set --; fi
"$app" . "$@" || fail "Aster exited with code $?."
