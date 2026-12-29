#!/usr/bin/env bash
# Smoke test: every script parses, and Atlas can build a map of its own repo.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

for f in "$root"/skills/atlas/*.mjs "$root"/skills/atlas/scripts/*.mjs "$root"/skills/atlas/local/*.mjs "$root"/distribution/*.mjs "$root"/demo/*.mjs; do node --check "$f"; done

mkdir -p "$tmp/.atlas"
repo="$(cd "$root" && node -p 'JSON.stringify(process.cwd())')"
cat > "$tmp/.atlas/model.json" <<JSON
{"name":"atlas-self","repo":$repo,"root":{"id":"w","kind":"world","name":"atlas","children":[
  {"id":"skill","name":"Skill","entry":"build.mjs","paths":["skills/**"]},
  {"id":"demo","name":"Demo","paths":["demo/**"]},
  {"id":"tables","kind":"datastore","name":"Demo tables"},
  {"id":"extensions","name":"Extensions","paths":["extensions/**"]},
  {"id":"tests","name":"Tests","paths":["test/**"]}]}}
JSON
node "$root/skills/atlas/build.mjs" "$tmp/.atlas/model.json" --out "$tmp/out.html" --summary
test -s "$tmp/out.html"
grep -q "atlas-self" "$tmp/out.html"
grep -q '"entry":"f:skills/atlas/build.mjs"' "$tmp/out.html"
grep -q 'href="#graph"' "$tmp/out.html"
echo "smoke ok"
