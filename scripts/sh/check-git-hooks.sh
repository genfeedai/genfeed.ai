#!/usr/bin/env sh
set -eu

# Read the effective directory, including worktree and global overrides.
if ! hooks="$(git rev-parse --git-path hooks)"; then
  echo "Git hooks: cannot check this checkout. See CONTRIBUTING.md." >&2
  exit 0
fi

if [ ! "$hooks" -ef .husky ]; then
  echo "Git hooks: Git is not using .husky. Commit and push checks may be skipped." >&2
  if git config --get core.hooksPath >/dev/null; then
    echo "Review your existing core.hooksPath before switching. See CONTRIBUTING.md." >&2
  else
    echo "To enable them, run: git config --worktree core.hooksPath .husky" >&2
  fi
  exit 0
fi

for hook in pre-commit commit-msg pre-push; do
  if [ ! -x "$hooks/$hook" ]; then
    echo "Git hooks: .husky/$hook is missing or not executable. See CONTRIBUTING.md." >&2
  fi
done
