#!/bin/sh
# rev.sh — prints the revision a proof is checked at, run from the repo: the short sha when the tree is clean, else
# <short sha>-dirty-<7 hex>, a hash of the tracked diff against HEAD plus every untracked file's name and content (a symlink's target), so a
# dirty tree that changes again is a new revision (a new checker slice and checker storage; runtimes.md, checker).
set -e
cd "$(git rev-parse --show-toplevel)"
sha=$(git rev-parse --short HEAD)
if [ -z "$(git status --porcelain --untracked-files=all)" ]; then printf '%s\n' "$sha"; exit 0; fi
h=$({
  git diff HEAD --binary
  git -c core.quotePath=false ls-files --others --exclude-standard | while IFS= read -r f; do
    printf '%s\n' "$f"
    if [ -L "$f" ]; then printf 'link:%s' "$(readlink "$f")"; else cat -- "$f"; fi
  done
} | git hash-object --stdin | cut -c1-7)
printf '%s-dirty-%s\n' "$sha" "$h"
