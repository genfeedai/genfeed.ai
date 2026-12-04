#!/usr/bin/env sh

set -eu

# Hosted SaaS runs `setup-bun-env` (bun install) and then `vercel build`,
# which invokes this script again as the Vercel installCommand. Skip the
# second install when the workspace is already populated.
if [ "${1:-}" = "install" ] && [ -d node_modules ] && [ -f bun.lock ]; then
  echo "vercel-bun: node_modules present, skipping bun install"
  exit 0
fi

# Use the same rolling-stable policy as local setup and CI.
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
BUN_VERSION=$(xargs < "$SCRIPT_DIR/../../.bun-version")

# Two different failures reach Vercel as the same BUILD_UTILS_SPAWN_1: bunx
# cannot fetch the pinned Bun (registry or network), or Bun itself fails. Say
# which one it was, so the log names the cause without the full install output.
if ! bunx "bun@$BUN_VERSION" --version > /dev/null; then
  echo "vercel-bun: bunx could not fetch bun@$BUN_VERSION (registry or network failure, not a dependency error)" >&2
  exit 1
fi

status=0
bunx "bun@$BUN_VERSION" "$@" || status=$?
if [ "$status" -ne 0 ]; then
  echo "vercel-bun: bun@$BUN_VERSION $* exited with status $status" >&2
fi
exit "$status"
