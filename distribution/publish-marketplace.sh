#!/usr/bin/env bash
# Called only by the release job, in the checked-out, tagged repository.
set -euo pipefail
market="$GITHUB_WORKSPACE/out/verified/marketplace"
version="$(cat "$market/VERSION")"
[[ "$GITHUB_REF" == "refs/tags/v$version" && "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ -f "$market/.agents/plugins/marketplace.json" && -f "$market/.claude-plugin/marketplace.json" ]]
parents=()
remote="$(git ls-remote origin refs/heads/release)"
if [[ -n "$remote" ]]; then
  git fetch --no-tags origin refs/heads/release
  previous="$(git show FETCH_HEAD:VERSION)"
  if [[ "$previous" == "$version" ]]; then
    echo "This version is already on the release branch."
    exit 0
  fi
  # Only advance a previously generated marketplace. Avoid clobbering a
  # branch with the same name or moving back to an older version.
  git cat-file -e FETCH_HEAD:.agents/plugins/marketplace.json
  git cat-file -e FETCH_HEAD:.claude-plugin/marketplace.json
  [[ "$previous" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
  [[ "$(printf '%s\n' "$previous" "$version" | sort -V | tail -1)" == "$version" ]]
  parents=(-p "$(git rev-parse FETCH_HEAD)")
fi
# A separate empty index makes the exact package contents the entire tree.
export GIT_INDEX_FILE="$RUNNER_TEMP/atlas-marketplace.index"
export GIT_DIR="$GITHUB_WORKSPACE/.git"
export GIT_WORK_TREE="$market"
cd "$market"
git read-tree --empty
git add --force --all -- .
tree="$(git write-tree)"
sha="$(git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit-tree "$tree" "${parents[@]}" -m "Release Atlas $version")"
git push origin "$sha:refs/heads/release"
