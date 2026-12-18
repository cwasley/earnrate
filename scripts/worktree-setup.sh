#!/bin/sh
# Gives a git worktree its node_modules: a symlink to the main checkout's when
# both yarn.lock files match (seconds, and no 1.3 GB copy), otherwise it says
# to install. Safe to run again: a worktree that has node_modules is left as is.
# Pass --install to run `yarn install --frozen-lockfile --prefer-offline` when
# the lockfiles differ. A linked worktree also gets copies of the main
# checkout's typecheck caches (.check-fast/*.tsbuildinfo) it doesn't have yet.
set -eu

here=$(git rev-parse --show-toplevel)
main=$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")
cd "$here"

if [ "$here" = "$main" ]; then
  echo "This is the main checkout; nothing to set up."
  exit 0
fi

# tsc names linked node_modules files by their real path, so the main
# checkout's "../node_modules/" entries are rewritten to reach it from here.
# A stale or mismatched cache only costs time: tsc rechecks what differs.
seed_check_fast() {
  [ -d "$main/.check-fast" ] || return 0
  mkdir -p .check-fast
  seeded=0
  for from in "$main"/.check-fast/*.tsbuildinfo; do
    [ -f "$from" ] || continue
    to=".check-fast/$(basename "$from")"
    [ -e "$to" ] && continue
    if node -e '
      const fs = require("node:fs")
      const path = require("node:path")
      const [from, to, main] = process.argv.slice(1)
      const rel = path.relative(path.resolve(".check-fast"), main)
      const text = fs.readFileSync(from, "utf8")
      fs.writeFileSync(to + ".tmp", text.replaceAll("\"../node_modules/", `"${rel}/node_modules/`))
      fs.renameSync(to + ".tmp", to)
    ' "$from" "$to" "$main"; then
      seeded=$((seeded + 1))
    else
      rm -f "$to" "$to.tmp"
    fi
  done
  if [ "$seeded" -gt 0 ]; then
    echo "Seeded $seeded typecheck caches from $main/.check-fast."
  fi
}

if [ -L node_modules ] && [ ! -e node_modules ]; then
  echo "Removing a broken node_modules link."
  rm node_modules
fi

if [ -e node_modules ]; then
  if [ -L node_modules ]; then
    echo "node_modules already links to $(readlink node_modules)."
    if ! cmp -s yarn.lock "$main/yarn.lock"; then
      echo "But yarn.lock differs from the main checkout's: remove the link and run this with --install." >&2
      exit 1
    fi
    seed_check_fast
  else
    echo "node_modules is already installed here."
  fi
  exit 0
fi

if [ -d "$main/node_modules" ] && cmp -s yarn.lock "$main/yarn.lock"; then
  ln -s "$main/node_modules" node_modules
  echo "Linked node_modules to $main/node_modules."
  seed_check_fast
  exit 0
fi

if [ "${1:-}" = "--install" ]; then
  yarn install --frozen-lockfile --prefer-offline
  exit 0
fi

if [ ! -d "$main/node_modules" ]; then
  echo "The main checkout has no node_modules to link." >&2
else
  echo "yarn.lock differs from the main checkout's, so its node_modules may not fit." >&2
fi
echo "Run: scripts/worktree-setup.sh --install" >&2
exit 1
