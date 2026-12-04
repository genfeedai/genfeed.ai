#!/usr/bin/env bash
# Stop hook: Biome and the tenant-scope guard over every file the session left
# changed, however it was edited. The Edit|Write hooks never see an edit made
# through Bash, and in the instruction ablation (scripts/agent-ablation) all 18
# agent runs edited only through Bash, so those hooks never fired once.
# Exit 2 hands the findings back to the agent before it can finish; a second
# stop in a row (stop_hook_active) is let through so it cannot loop.
set -u

export PATH="$HOME/.bun/bin:$PATH"
command -v bun >/dev/null 2>&1 || exit 0
command -v python3 >/dev/null 2>&1 || exit 0

input=$(cat)
active=$(printf '%s' "$input" | python3 -c 'import json,sys; print(bool(json.load(sys.stdin).get("stop_hook_active")))' 2>/dev/null)
[ "$active" = "True" ] && exit 0

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
cd "$root" 2>/dev/null || exit 0

files=()
while IFS= read -r file; do
  case "$file" in
    *.ts | *.tsx | *.js | *.jsx | *.json | *.jsonc) [ -f "$file" ] && files+=("$file") ;;
  esac
done < <({ git diff --name-only HEAD; git ls-files --others --exclude-standard; } 2>/dev/null | sort -u)
[ "${#files[@]}" -gt 0 ] || exit 0

problems=''
output=$(bun run --silent biome check --write --no-errors-on-unmatched "${files[@]}" 2>&1)
status=$?
if [ "$status" -eq 127 ]; then
  echo "Biome did not run: run 'bun install' in $root first." >&2
  exit 2
fi
if [ "$status" -ne 0 ]; then
  problems+=$'Biome:\n'"$(printf '%s\n' "$output" | tail -40)"$'\n'
fi

if printf '%s\n' "${files[@]}" | grep -q '^apps/server/api/src/'; then
  output=$(timeout 90 bun run --silent check:tenant-scope 2>&1)
  status=$?
  if [ "$status" -ne 0 ] && [ "$status" -ne 124 ]; then
    problems+=$'Tenant scope:\n'"$(printf '%s\n' "$output" | tail -40)"$'\n'
  fi
fi

if [ -n "$problems" ]; then
  printf 'Fix these in the files you changed before you finish:\n%s' "$problems" >&2
  exit 2
fi
exit 0
