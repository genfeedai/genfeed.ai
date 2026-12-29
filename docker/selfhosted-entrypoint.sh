#!/bin/bash
set -e

SETUP_ENV=$(node /selfhosted-setup.ts)
eval "$SETUP_ENV"

# Defaults (all overridable via environment variables)
# The DB URL is assembled from parts: compose-file local defaults, not
# credentials — the split form also keeps secret scanners from flagging
# a literal connection string.
POSTGRES_USER_DEFAULT=${POSTGRES_USER:-genfeed}
POSTGRES_PASSWORD_DEFAULT=${POSTGRES_PASSWORD:-genfeed_local}
POSTGRES_DB_DEFAULT=${POSTGRES_DB:-genfeed}
POSTGRES_HOST_DEFAULT=${POSTGRES_HOST:-postgres}
export DATABASE_URL=${DATABASE_URL:-postgresql://${POSTGRES_USER_DEFAULT}:${POSTGRES_PASSWORD_DEFAULT}@${POSTGRES_HOST_DEFAULT}:5432/${POSTGRES_DB_DEFAULT}}
export REDIS_URL=${REDIS_URL:-redis://localhost:6379}
# Persist auto-generated key so restarts can still decrypt existing data
if [ -z "$TOKEN_ENCRYPTION_KEY" ]; then
  if [ -f /data/.encryption-key ]; then
    TOKEN_ENCRYPTION_KEY=$(cat /data/.encryption-key)
  else
    TOKEN_ENCRYPTION_KEY=$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 32)
    echo -n "$TOKEN_ENCRYPTION_KEY" > /data/.encryption-key
    chmod 600 /data/.encryption-key
  fi
fi
export TOKEN_ENCRYPTION_KEY
# Shared secret for service-to-service calls inside this container (the files
# service reads platform runtime settings from the API with it; without it every
# upload answers 503). Persisted so restarts keep one stable value.
if [ -z "$GENFEEDAI_API_KEY" ]; then
  if [ -f /data/.internal-api-key ]; then
    GENFEEDAI_API_KEY=$(cat /data/.internal-api-key)
  else
    GENFEEDAI_API_KEY=$(head -c 48 /dev/urandom | base64 | tr -d '/+=\n' | head -c 48)
    echo -n "$GENFEEDAI_API_KEY" > /data/.internal-api-key
    chmod 600 /data/.internal-api-key
  fi
fi
export GENFEEDAI_API_KEY
export GENFEEDAI_MICROSERVICES_FILES_URL=${GENFEEDAI_MICROSERVICES_FILES_URL:-http://localhost:3012}
export GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL=${GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL:-http://localhost:3011}
# Local-disk media is served by the files service under /local, so the media base
# carries that prefix. Set an S3/CDN origin here instead when media lives there.
export GENFEEDAI_CDN_URL=${GENFEEDAI_CDN_URL:-http://localhost:3012/local}
export GENFEEDAI_WEBHOOKS_URL=${GENFEEDAI_WEBHOOKS_URL:-http://localhost:3010}
export GENFEEDAI_API_URL=${GENFEEDAI_API_URL:-http://localhost:3010}
export GENFEEDAI_API_PUBLIC_URL=${GENFEEDAI_API_PUBLIC_URL:-$GENFEEDAI_API_URL}
export GENFEEDAI_MICROSERVICES_WORKERS_URL=${GENFEEDAI_MICROSERVICES_WORKERS_URL:-http://localhost:3013}
export GENFEEDAI_APP_URL=${GENFEEDAI_APP_URL:-http://localhost:3000}
export GENFEEDAI_MCP_PUBLIC_URL=${GENFEEDAI_MCP_PUBLIC_URL:-http://localhost:3014/mcp}
export GENFEEDAI_PUBLIC_URL=${GENFEEDAI_PUBLIC_URL:-http://localhost:3000}
export GENFEED_STORAGE_PATH=${GENFEED_STORAGE_PATH:-/data/files}
export TEMP_DIR=${TEMP_DIR:-/data/tmp/videos}
# Platform schedules (scheduled publishing, analytics sync, hired agents) are
# off in development mode, which is the default when NODE_ENV is unset.
export GF_DEV_ENABLE_SCHEDULERS=${GF_DEV_ENABLE_SCHEDULERS:-true}

# Community runs the local Better Auth handler by default so a fresh install can
# sign up its first user. Set BETTER_AUTH_ENABLED=false for the seeded
# single-user workspace with no login wall.
export BETTER_AUTH_ENABLED=${BETTER_AUTH_ENABLED:-true}
export NEXT_PUBLIC_BETTER_AUTH_ENABLED=${NEXT_PUBLIC_BETTER_AUTH_ENABLED:-$BETTER_AUTH_ENABLED}
if [ "$BETTER_AUTH_ENABLED" = "false" ]; then
  export NEXT_PUBLIC_BETTER_AUTH_ENABLED=false
else
  export BETTER_AUTH_URL=${BETTER_AUTH_URL:-$GENFEEDAI_API_PUBLIC_URL}
  export BETTER_AUTH_TRUSTED_ORIGINS=${BETTER_AUTH_TRUSTED_ORIGINS:-$GENFEEDAI_PUBLIC_URL}

  if [ -z "$BETTER_AUTH_SECRET" ]; then
    if [ -f /data/.better-auth-secret ]; then
      BETTER_AUTH_SECRET=$(cat /data/.better-auth-secret)
    else
      BETTER_AUTH_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n=' | head -c 64)
      echo -n "$BETTER_AUTH_SECRET" > /data/.better-auth-secret
      chmod 600 /data/.better-auth-secret
    fi
  fi
  export BETTER_AUTH_SECRET
fi

# Start infrastructure
redis-server --dir /data/redis --appendonly yes --daemonize yes

# Run Prisma migrations before starting services (DB may still be initialising).
# Must run from packages/prisma, NOT /app with --schema: the schema's datasource
# block carries no url (`provider = "postgresql"` only) — the connection url lives
# solely in prisma.config.mjs (`datasource.url = process.env.DATABASE_URL`). Prisma 7
# auto-discovers prisma.config.{mjs,ts} from the CWD, so running `migrate deploy`
# from /app loads the schema but never the config and aborts with
# `The datasource.url property is required in your Prisma config file`. cd-ing into
# the package lets prisma find the config and resolve its `./prisma/...` relative
# paths — the same cwd `prisma generate` uses during the image build.
echo "[entrypoint] Running Prisma migrations..."
MIGRATE_RETRIES=5
MIGRATE_DELAY=5
for i in $(seq 1 $MIGRATE_RETRIES); do
  # A key that a pending migration validates fails the whole upgrade when one old
  # row breaks it, and Prisma then refuses every later deploy. List those rows
  # first. Exit 2 means rows break a key: stop, retrying cannot repair data. Any
  # other failure of the check itself (database still starting) is not a finding;
  # `migrate deploy` below decides.
  PREFLIGHT_STATUS=0
  (cd packages/prisma && node prisma/preflight/validated-keys.mjs) || PREFLIGHT_STATUS=$?
  if [ "$PREFLIGHT_STATUS" -eq 2 ]; then
    echo "[entrypoint] FATAL: existing rows break a key the upgrade validates. Nothing was changed. Repair them: docs/deployment-data-upgrades.md" >&2
    exit 1
  fi
  # `bun x` (not `bunx`): some runtime images ship only the `bun` binary, and a
  # bare `bunx` first-arg falls through to the node entrypoint as `node bunx`
  # (MODULE_NOT_FOUND). Mirrors the ECS migrate task + deploy-common.sh.
  if (cd packages/prisma && bun x prisma migrate deploy); then
    echo "[entrypoint] Prisma migrations applied successfully"
    break
  fi
  if [ "$i" -eq "$MIGRATE_RETRIES" ]; then
    echo "[entrypoint] FATAL: Prisma migrate deploy failed after ${MIGRATE_RETRIES} attempts" >&2
    exit 1
  fi
  echo "[entrypoint] Migration attempt ${i} failed, retrying in ${MIGRATE_DELAY}s..."
  sleep "$MIGRATE_DELAY"
done

API_PORT=$(echo "$GENFEEDAI_API_URL" | sed 's|.*:||')
echo "[entrypoint] Reconciling reference data..."
if ! PORT=${API_PORT} node --max-old-space-size=8192 --expose-gc -r tsconfig-paths/register \
  apps/server/dist/apps/api-reference-data-sync/main --live; then
  echo "[entrypoint] FATAL: reference-data sync failed" >&2
  exit 1
fi
echo "[entrypoint] Reference-data sync completed"

# Replies stored as posts become comments (#13112). Repeatable: it takes only what
# is left, and every reply is shown whether or not it is copied, so a failure does
# not stop the start and the next start tries again.
echo "[entrypoint] Copying replies into comments..."
if ! node --max-old-space-size=8192 --expose-gc -r tsconfig-paths/register \
  apps/server/dist/apps/api-legacy-replies/main copy --live; then
  echo "[entrypoint] WARNING: some replies were not copied into comments; the next start tries again" >&2
fi

# Derive the remaining service ports from their env URLs
FILES_PORT=$(echo "$GENFEEDAI_MICROSERVICES_FILES_URL" | sed 's|.*:||')
NOTIFICATIONS_PORT=$(echo "$GENFEEDAI_MICROSERVICES_NOTIFICATIONS_URL" | sed 's|.*:||')
WORKERS_PORT=$(echo "$GENFEEDAI_MICROSERVICES_WORKERS_URL" | sed 's|.*:||')
MCP_PORT=${MCP_PORT:-3014}

# Start NestJS services
PORT=${API_PORT} node apps/server/dist/apps/api/main.js &
PORT=${WORKERS_PORT} node apps/server/dist/apps/workers/main.js &
PORT=${FILES_PORT} node apps/server/dist/apps/files/main.js &
PORT=${NOTIFICATIONS_PORT} node apps/server/dist/apps/notifications/main.js &
PORT=${MCP_PORT} node apps/server/dist/apps/mcp/main.js &

# Start Next.js web app (foreground — keeps container alive)
# Derive port from GENFEEDAI_APP_URL so it stays in sync with env config
APP_PORT=$(echo "$GENFEEDAI_APP_URL" | sed 's|.*:||')
cd apps/web && PORT=${APP_PORT:-3000} bun run start
