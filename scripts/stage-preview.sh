#!/usr/bin/env bash
# Lay out a pull request's finished bundle for upload. Takes only worker/ and assets/ from the bundle and the
# wrangler config from main, so nothing from the pull request can configure or run inside the job that has the key.
# Usage: stage-preview.sh <bundle-dir> <wrangler.toml from main> <new-deploy-dir>
set -euo pipefail
bundle="${1:-}"; config="${2:-}"; out="${3:-}"
fail() { echo "GUARD FAIL: $*"; exit 1; }
[ -n "$out" ] && [ ! -e "$out" ] || fail "deploy folder must be new"
[ -f "$config" ] || fail "no wrangler config"
[ -f "$bundle/worker/worker.js" ] || fail "no worker/worker.js"
[ -d "$bundle/assets" ] || fail "no assets folder"
extra=$(cd "$bundle" && find . -mindepth 1 -maxdepth 1 ! -name worker ! -name assets -print)
[ -z "$extra" ] || fail "unexpected: $extra"
links=$(find "$bundle" -type l -print)
[ -z "$links" ] || fail "link: $links"
if grep -Eq '^[[:space:]]*\[?(env\.[A-Za-z0-9_-]+\.)?build\]?([[:space:]]*=|[[:space:]]*$|\.)' "$config"; then fail "the config has a build step"; fi
mkdir -p "$out/.open-next"
cp -R "$bundle/worker" "$out/worker"
cp -R "$bundle/assets" "$out/.open-next/assets"
cp "$config" "$out/wrangler.toml"
echo "staged: OK"
