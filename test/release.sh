#!/usr/bin/env bash
# Exercise the release guard and the real tree builder without a remote or a commit.
set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export GITHUB_WORKSPACE="$tmp" RUNNER_TEMP="$tmp"
git init -q "$tmp"
market="$tmp/out/verified/marketplace"
mkdir -p "$market"
python3 -m zipfile -e "$1"/atlas-marketplace-*.zip "$market"
version="$(cat "$market/VERSION")"
export GITHUB_REF="refs/tags/v$version"

# Permit Git object and index operations only inside this empty test repository.
git() {
  case "$1" in
    ls-remote) if [[ -n "$previous" ]]; then echo "mock ref"; fi ;;
    fetch|cat-file) return 0 ;;
    rev-parse) echo parent ;;
    show) echo "$previous" ;;
    read-tree|add|write-tree)
      [[ "$GIT_DIR" == "$RUNNER_TEMP/.git" ]] || return 1
      command git "$@" ;;
    -c)
      [[ "$5" == commit-tree ]] || return 1
      command git ls-tree -r --name-only "$6" > "$RUNNER_TEMP/tree"
      if [[ -n "$previous" ]]; then [[ "$7 $8" == "-p parent" ]] || return 1; fi
      echo candidate ;;
    push)
      [[ "$*" == "push origin candidate:refs/heads/release" ]] || return 1
      echo candidate >> "$RUNNER_TEMP/updates" ;;
    *) echo "Unexpected git operation" >&2; return 1 ;;
  esac
}
export -f git
publish=distribution/publish-marketplace.sh
if previous="" GITHUB_REF=refs/heads/main bash "$publish"; then exit 1; fi
if previous=9999.0.0 bash "$publish"; then exit 1; fi
previous="$version" bash "$publish"
[[ ! -e "$tmp/updates" ]]
previous="" bash "$publish"
previous=0.0.1 bash "$publish"
[[ "$(wc -l < "$tmp/updates")" -eq 2 ]]
(cd "$market" && find . -type f | sed 's|^\./||' | sort) > "$tmp/expected"
sort "$tmp/tree" > "$tmp/actual"
diff -u "$tmp/expected" "$tmp/actual"
echo "Release guards, parent and complete marketplace tree verified"
