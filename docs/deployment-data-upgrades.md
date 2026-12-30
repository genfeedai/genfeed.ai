# Deployment data upgrades

Schema changes continue through Prisma migrations after the pre-migration snapshot.
A release must upgrade from the previous published stable release with synthetic
existing records before production deployment. Run on a disposable local PostgreSQL
server with the vector extension available:

```sh
UPGRADE_VERIFY_ADMIN_URL=postgresql://postgres@localhost/postgres \
  bun run packages/prisma/scripts/verify-release-upgrade.ts --from=vX.Y.Z
```

Use the previous published stable release tag, fetched from the release repository.
For local repeated-release verification, use `--from=HEAD` after committing the
candidate; this checks upgrading a baseline that already includes the new schema.
Release CI always supplies the previous published stable release tag.
The verifier fails on a missing tag, remote database host, migration error or data
preservation failure. It creates a unique database and drops only that database. It
exercises real Prisma migration history from the release, ownership relationships and
credentials, then the candidate migrations, and reruns them. It retains synthetic
evidence under `~/.codex/artifacts/`; it never reads production data.

The pre-migration snapshot and production rollback protections remain required.

## A key that a migration validates

A foreign key added `NOT VALID` checks new writes only; the migration that later runs
`VALIDATE CONSTRAINT` fails on one old row that breaks it. Prisma runs a migration in
one transaction, so nothing is half applied, but it records the migration as failed and
refuses every later `migrate deploy` (`P3009`) until it is resolved.

**Rule for new migrations.** A `VALIDATE CONSTRAINT` never ships in the release that
adds its `NOT VALID` key. The validating migration carries
`-- genfeed-validate-after: vX.Y.Z`, naming a published stable release whose migrations
already add that key `NOT VALID`. `scripts/ci/check-migration-safety.mjs` fails an unmarked
validation, and `scripts/ci/migration-safety.mjs` fails one whose release does not hold the
key.

**Self-hosted preflight.** `docker/selfhosted-entrypoint.sh` runs
`packages/prisma/prisma/preflight/validated-keys.mjs` before every `prisma migrate deploy`.
It reads the migrations in the image, takes each one the database has not finished
applying, and for every foreign key it validates lists the rows that break it. It never
writes. When rows break a key the container stops with `FATAL` before any migration runs,
and nothing is changed. When the check itself cannot run, the upgrade goes on and
`migrate deploy` decides. To run it by hand against the database in `DATABASE_URL`:

```sh
cd packages/prisma && node prisma/preflight/validated-keys.mjs
```

Exit code 0 means no row breaks a pending key, 2 means rows do, 1 means the check could
not run.

### Upgrading to v0.3.10 from v0.3.9 or earlier

v0.3.10 adds the organization-scoped foreign keys `NOT VALID` and validates them in the
same release (migrations `20261128030200`, `20261128040100`, `20261129130100`,
`20261129140000`, then `20261129150000_validate_organization_scope_keys`). A database that
holds a row linking across organizations fails the last one. It covers post media links,
persona and article links, and credential links in 30 tables. Hosted production was checked
read-only on 2026-11-29 and holds none; a self-hosted database may.

1. Back up the database, then stop the Genfeed container (or leave it stopped when the
   preflight stopped it).
2. Run the preflight above, or read its output in the container log. Each broken key prints
   its count, the first 20 rows (the key columns of the child row) and the `SELECT` that lists
   all of them.
3. Repair every listed row, in one of two ways, and never relax the key:
   - the link is wrong: delete the child row, or point it at a parent of its own
     organization (for example `UPDATE "posts" SET "credentialId" = NULL WHERE "id" = '<id>'`
     when the column is optional);
   - the organization column is wrong: set the child's `organizationId` to the organization of
     the parent it names.
4. Run the preflight again until it exits 0, then start the new version.
5. Only when an earlier attempt already failed: Prisma records `20261129150000` as failed
   and blocks the deploy. After step 4 run
   `cd packages/prisma && bun x prisma migrate resolve --rolled-back 20261129150000_validate_organization_scope_keys`
   and start the new version again. Every migration before it stays applied.

### Upgrading to v0.3.11 from v0.3.10 or earlier

v0.3.11 drops the `watchlists` and `goals` tables (migration
`20261130235000_drop_retired_watchlists_goals`). No application code has read or written
either table since v0.3.10. The migration refuses to drop a table that still holds rows, so
the upgrade stops with `Refusing to drop "watchlists"` or `Refusing to drop "goals"`.
Hosted production holds neither; a self-hosted database may.

1. Back up the database, then stop the Genfeed container.
2. Export the rows you want to keep, for example
   `\copy (SELECT * FROM "watchlists") TO 'watchlists.csv' CSV HEADER` in `psql`. What
   happens to those rows is your decision: the new version has no feature that uses them.
3. Delete the rows you no longer need (`DELETE FROM "watchlists"; DELETE FROM "goals";`).
4. Prisma records the migration as failed and blocks the deploy. Run
   `cd packages/prisma && bun x prisma migrate resolve --rolled-back 20261130235000_drop_retired_watchlists_goals`
   and start the new version again. Every migration before it stays applied.

## A migration that stops on a busy table

A migration with `SET LOCAL lock_timeout` stops with `canceling statement due to lock
timeout` when another transaction holds its table or rows for too long. The transaction
that timed out is undone; one that already committed in the same file stays. These files
are safe to run again, but Prisma records the migration as failed and refuses every later
`migrate deploy` (`P3009`), so a retry or a container restart does not recover alone.

1. Wait until the transaction that holds the lock has finished, or end it.
2. Take the migration's name from the error and clear the failed record, for example
   `cd packages/prisma && bun x prisma migrate resolve --rolled-back 20261228090000_organization_telegram_on_by_default`
3. Run `prisma migrate deploy` again, or start the container again.

## Secrets stored in an old format (after v0.3.43)

After v0.3.43 a stored secret is read only in the current encrypted format. An older value,
plain text or the retired format without an authentication tag, is refused with
"Stored secret is not in the supported encrypted format". The upgrade changes no stored value.

An installation that first ran before the encryption of connected accounts re-encrypts them
on v0.3.43, in the server image, before it upgrades further:

```sh
cd apps/server/api && bun run migrate:credentials
```

The command needs `DATABASE_URL` and `TOKEN_ENCRYPTION_KEY`. The self-hosted container sets
both only for its own process, so a shell opened in it with `docker compose exec` sets them
first. Use your own database values if you changed the defaults:

```sh
export TOKEN_ENCRYPTION_KEY="${TOKEN_ENCRYPTION_KEY:-$(cat /data/.encryption-key)}"
export DATABASE_URL="${DATABASE_URL:-postgresql://${POSTGRES_USER:-genfeed}:${POSTGRES_PASSWORD:-genfeed_local}@${POSTGRES_HOST:-postgres}:5432/${POSTGRES_DB:-genfeed}}"
```

A bot token or provider key that still gives the error is saved again in the app, and an
account is reconnected.

## Replies stored as posts (v0.3.43)

A reply is a comment (#13112). The release after v0.3.43 removes the commands that copied
replies stored as posts into comments.

- A self-hosted installation must start once on v0.3.43 before it upgrades further.
  Otherwise replies stored as posts are not copied into comments.
- There is no way back to v0.3.42.
