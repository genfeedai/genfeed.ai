#!/usr/bin/env bash
# Run a command with the session's Claude, GitHub and cloud credentials and settings stripped.
args=()
while IFS='=' read -r k v; do
  case "$k" in
    CLAUDE*|CCR_PRELOAD_CLAUDE|GH_TOKEN|GITHUB_TOKEN|CLOUDSDK_AUTH_ACCESS_TOKEN|TOKEN_ENCRYPTION_KEY|MAX_THINKING_TOKENS|AI_AGENT) ;;
    *) args+=("$k=$v") ;;
  esac
done < <(env)
exec env -i "${args[@]}" PATH="/srv/abl/harness/bin:$PATH" IS_SANDBOX=1 ${KEEP:+$KEEP} "$@"
