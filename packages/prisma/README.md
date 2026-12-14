# Prisma

The PostgreSQL schema, generated client and migrations for Genfeed (`@genfeedai/prisma`). The API, workers and scripts all read and write the database through this package.

## Layout

- `prisma/schema.prisma`: the schema (PostgreSQL with the `vector` extension). The client is generated into `generated/prisma/` (git-ignored).
- `prisma/generate-client.mjs`: the `postinstall`. It generates the client unless the one on disk is current, which it checks against a stamp (`generated/prisma/client-stamp.json`) of the schema, `prisma.config.mjs`, the pinned Prisma versions and the generated files. Generating takes 30 to 40 seconds, so an install with nothing changed skips it. Generating also cuts the query parameterization graph the client keeps in memory (`prisma/slim-parameterization-schema.mjs`, about 140 MB of heap less after the cut; every root stays, so writes keep their plans, and every `where` input stays whole, so values under `AND` or a relation filter are not part of the plan-cache key); a bare `prisma generate` leaves the full graph, and a contract in `scripts/ci/prisma-client-stamp.test.mjs` fails on it.
- `prisma/migrations/`: the migration history, one folder per migration. Many migrations have a `*.test.ts` beside them under `prisma/`.
- `src/`: the package entry (`index.ts`, `client.ts`, `testing.ts`), the enum and model metadata map (`enum-field-map.ts`, generated) and the `toPrismaJson` helper.
- `scripts/`: the model metadata generator and release and index verification scripts.
- `__tests__/`: unit tests for `src/`.

## Commands

```bash
bun run db:generate   # regenerate the client and src/enum-field-map.ts
bun run db:validate   # validate the schema
bun run db:migrate    # apply migrations (prisma migrate deploy)
```

A `VALIDATE CONSTRAINT` never ships in the release that adds its `NOT VALID` key, and self-hosted upgrades list the rows that break a pending key first: see [Deployment data upgrades](../../docs/deployment-data-upgrades.md#a-key-that-a-migration-validates).

Run `db:generate` after any schema change and commit the resulting `src/enum-field-map.ts`. It always generates, whatever the stamp says.

## Tests

```bash
cd packages/prisma && bunx vitest run
```

Some migration and integration tests need a local PostgreSQL.

## Changing data

A one-time tenant or product data change is a Prisma data migration. A code-owned catalog (models, rates, skills, Studio presets, studio elements) is reconciled by the reference-data sync. Local QA data is the fixture seed.
