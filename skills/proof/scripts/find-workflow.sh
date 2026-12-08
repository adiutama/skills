#!/bin/sh
# find-workflow.sh — prints the path of the workflow skill's scripts/runtime.sh, the only way a proof checker may be spawned
# where that skill's spawn guard is installed (runtimes.md, checker). Exit 1, printing nothing, when no workflow skill is found.
# Looks, in order: beside this skill; in the repo's skill folders (from the current directory); in each runtime's user skill
# folder (bb, Claude Code, Codex, shared); in Claude Code plugins. A folder counts only when its SKILL.md says name: workflow.
here=$(cd "$(dirname "$0")/.." && pwd)
top=$(git rev-parse --show-toplevel 2>/dev/null || true)
is_workflow() { [ -f "$1/scripts/runtime.sh" ] && grep -q '^name: workflow$' "$1/SKILL.md" 2>/dev/null; }
for root in "$here/.." ${top:+"$top/.claude/skills" "$top/.agents/skills" "$top/.codex/skills"} \
  "$HOME/.bb/skills" "$HOME/.claude/skills" "${CODEX_HOME:-$HOME/.codex}/skills" "$HOME/.agents/skills"; do
  if is_workflow "$root/workflow"; then
    printf '%s\n' "$(cd "$root/workflow/scripts" && pwd)/runtime.sh"; exit 0
  fi
done
[ -d "$HOME/.claude/plugins" ] || exit 1
find "$HOME/.claude/plugins" -maxdepth 9 -path '*/skills/workflow/scripts/runtime.sh' 2>/dev/null | {
  while IFS= read -r f; do
    if is_workflow "${f%/scripts/runtime.sh}"; then printf '%s\n' "$f"; exit 0; fi
  done
  exit 1
}
