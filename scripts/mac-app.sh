#!/usr/bin/env bash
# Step Inside for Mac, in one go: get the latest code, install, build the app and open it.
#   ./scripts/mac-app.sh           build the installer (.dmg) and open it: drag Step Inside to Applications
#   ./scripts/mac-app.sh --run     skip the installer and open the app straight from the code (quicker)
#   ./scripts/mac-app.sh --no-pull don't git pull first
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$1" >&2; exit 1; }

run_only=false; pull=true
for a in "$@"; do
  case "$a" in
    --run) run_only=true ;;
    --no-pull) pull=false ;;
    *) fail "Unknown option $a (use --run or --no-pull)" ;;
  esac
done

[[ "$(uname)" == "Darwin" ]] || fail "This script is for a Mac."
command -v node >/dev/null || fail "Node isn't installed. Install Node 22: brew install node@22"
major=$(node -p 'process.versions.node.split(".")[0]')
(( major >= 22 )) || fail "Node $major found; Step Inside needs Node 22 or newer (brew install node@22)."

if $pull; then
  # npm install rewrites the lock files a little; left like that they would block the pull.
  git checkout -- package-lock.json desktop/package-lock.json 2>/dev/null || true
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    say "You have local changes, so skipping git pull (your files stay as they are)"
  else
    say "1/3 Getting the latest code"
    git pull --ff-only
  fi
fi

say "2/3 Installing packages"
npm install --no-audit --no-fund
(cd desktop && npm install --no-audit --no-fund)

if $run_only; then
  say "3/3 Opening Step Inside from the code"
  cd desktop && exec npm start
fi

say "3/3 Building the app (a few minutes the first time)"
(cd desktop && npm run package:mac)

dmg=$(ls -t desktop/release/*.dmg | head -1)
# The app the installer was made from: left here, Spotlight would show Step Inside twice.
rm -rf desktop/release/mac*/
say "Done: $dmg"
echo "Opening it now. Drag Step Inside to Applications and open it from there."
if ! command -v claude >/dev/null; then
  echo
  echo "For Ask Claude, install Claude Code and sign in with your Claude plan:"
  echo "  curl -fsSL https://claude.ai/install.sh | bash"
  echo "  claude auth login"
fi
open "$dmg"
