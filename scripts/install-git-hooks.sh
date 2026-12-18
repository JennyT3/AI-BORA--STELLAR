#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

for file in .githooks/pre-commit .githooks/pre-merge-commit .githooks/commit-msg scripts/commit-quality.sh; do
  if [ ! -f "$file" ]; then
    echo "Missing hook file: $file" >&2
    exit 1
  fi
  chmod +x "$file"
done

git config --local core.hooksPath .githooks
echo "Git hooks installed (core.hooksPath=.githooks)."
echo "Hooks: pre-commit, pre-merge-commit, commit-msg"
