#!/bin/sh
# Merges a source-check run's results into checks/sources.json and
# checks/passes.json (cards) and checks/pages.json (pages) on the
# source-checks branch, which only the workflows write (Collin's call,
# 2026-12-05): never main, so a check is never a commit there or a data
# release. A push that races another run's fetches the newer file and merges
# again; merging keeps the later date per set of quotes, so no order loses one.
#   GITHUB_TOKEN=… sh scripts/push-source-checks.sh <results.json> <commit message>
# The workflows check out with persist-credentials: false and hand the token
# to this step alone, so nothing earlier in the job (yarn install, Playwright,
# the check) can push. It goes to git only through per-command config, never
# .git/config, and the push is to source-checks only, never forced.
set -eu
results=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
message=$2
mode=${3:-dates}
if [ "$mode" = weekly ]; then
  for part in other.json amex.json; do
    if [ ! -f "$results/$part" ]; then
      echo "::warning::Missing $part from the weekly check. Skipping weekly history."
      : > weekly-summary.md
      exit 0
    fi
  done
fi
branch=source-checks
dir=.source-checks

auth=$(printf 'x-access-token:%s' "${GITHUB_TOKEN:?GITHUB_TOKEN must be set}" | base64 | tr -d '\n')
unset GITHUB_TOKEN
authed() {
  GIT_CONFIG_COUNT=1 \
    GIT_CONFIG_KEY_0=http.https://github.com/.extraheader \
    GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth" \
    git "$@"
}

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'

attempt=1
while :; do
  rm -rf "$dir"
  git worktree prune
  if authed fetch --depth=1 origin "$branch" 2>/dev/null; then
    git worktree add --detach "$dir" FETCH_HEAD
  else
    # The first run creates the branch with nothing on it but the file.
    git worktree add --detach "$dir"
    (cd "$dir" && git checkout --orphan "$branch" && git rm -rfq .)
  fi
  if [ "$mode" = weekly ]; then
    file=checks/weekly-failures.json
    node src/sources/weekly-bin.ts "$dir/$file" "$results/other.json" "$results/amex.json" > weekly-summary.md
  else
    file=checks/sources.json
    yarn -s check-sources --apply "$results" --record "$dir/$file"
  fi
  (
    cd "$dir"
    git add "$file"
    if [ -f checks/passes.json ]; then git add checks/passes.json; fi
    # The day each page passed: written with the cards' by a weekly run or a
    # hand check, not by Thursday's.
    if [ -f checks/pages.json ]; then git add checks/pages.json; fi
    if git diff --cached --quiet; then
      echo "No change to $file."
      exit 0
    fi
    git commit -qm "$message"
    authed push origin "HEAD:refs/heads/$branch"
  ) && break
  if [ "$attempt" -ge 5 ]; then
    echo "Couldn't push to $branch after $attempt tries." >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  sleep $((attempt * 10))
done
rm -rf "$dir"
git worktree prune
