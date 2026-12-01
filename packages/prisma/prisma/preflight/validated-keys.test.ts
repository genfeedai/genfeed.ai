import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  EXIT_CLEAN,
  EXIT_UNCHECKED,
  EXIT_VIOLATIONS,
  findViolations,
  main,
  parseMigrations,
  pendingValidations,
  readMigrations,
  report,
  violationQueries,
} from './validated-keys.mjs';

// A disposable database; each test builds its own schema, never DATABASE_URL.
const connectionString = process.env.KNOWLEDGE_TEST_DATABASE_URL;
const migrationsDirectory = fileURLToPath(
  new URL('../migrations', import.meta.url),
);

const KEY_MIGRATION = `
-- A comment naming ALTER TABLE "decoy" ADD CONSTRAINT "decoy_fkey" is ignored.
ALTER TABLE "post_links"
  DROP CONSTRAINT IF EXISTS "post_links_postId_fkey";
ALTER TABLE "post_links"
  ADD CONSTRAINT "post_links_post_org_fkey"
    FOREIGN KEY ("postId", "organizationId")
    REFERENCES "posts" ("id", "organizationId")
    ON DELETE CASCADE NOT VALID,
  ADD CONSTRAINT "post_links_media_org_fkey"
    FOREIGN KEY ("mediaId", "organizationId")
    REFERENCES "media" ("id", "organizationId")
    NOT VALID;
`;
const VALIDATE_MIGRATION = `
ALTER TABLE "post_links" VALIDATE CONSTRAINT "post_links_post_org_fkey";
ALTER TABLE "post_links" VALIDATE CONSTRAINT "post_links_media_org_fkey";
ALTER TABLE "post_links" VALIDATE CONSTRAINT "post_links_check";
`;
const migrations = [
  { name: '20270101000000_add_keys', sql: KEY_MIGRATION },
  { name: '20270102000000_validate_keys', sql: VALIDATE_MIGRATION },
];

describe('validated key preflight', () => {
  it('reads the keys a migration adds, even several in one ALTER TABLE', () => {
    const { keys } = parseMigrations(migrations);
    expect([...keys.keys()]).toEqual([
      'post_links_post_org_fkey',
      'post_links_media_org_fkey',
    ]);
    expect(keys.get('post_links_media_org_fkey')).toEqual({
      columns: ['mediaId', 'organizationId'],
      migration: '20270101000000_add_keys',
      parentColumns: ['id', 'organizationId'],
      parentTable: 'media',
      table: 'post_links',
    });
  });

  it('lists only the validations of migrations the database has not applied', () => {
    const parsed = parseMigrations(migrations);
    expect(pendingValidations(parsed, [])).toHaveLength(3);
    expect(
      pendingValidations(parsed, ['20270102000000_validate_keys']),
    ).toHaveLength(0);
  });

  it('checks a row only when every key column is set, like MATCH SIMPLE', () => {
    const { keys } = parseMigrations(migrations);
    const key = keys.get('post_links_post_org_fkey');
    if (!key) throw new Error('post_links_post_org_fkey is not parsed');
    const { count } = violationQueries(key);
    expect(count).toContain('child."postId" IS NOT NULL');
    expect(count).toContain('child."organizationId" IS NOT NULL');
  });

  it('knows the definition of every foreign key the real migrations validate', () => {
    const parsed = parseMigrations(readMigrations(migrationsDirectory));
    const unknown = parsed.validations
      .filter(({ constraint }) => !parsed.keys.has(constraint))
      .map(({ constraint }) => constraint);
    // CHECK constraints are the only validations the foreign-key check skips
    // (reported as unsupported). A foreign key it cannot read would pass the
    // preflight unchecked; extend the parser instead of letting it through.
    expect(unknown.filter((name) => !name.endsWith('_check'))).toEqual([]);
  });

  it('covers the 40 keys validated by 20261129150000', () => {
    const parsed = parseMigrations(readMigrations(migrationsDirectory));
    const validated = parsed.validations.filter(
      ({ migration }) =>
        migration === '20261129150000_validate_organization_scope_keys',
    );
    expect(validated).toHaveLength(40);
    expect(
      validated.filter(({ constraint }) => !parsed.keys.has(constraint)),
    ).toEqual([]);
  });

  it('exits unchecked, without failing the upgrade, when it cannot connect', async () => {
    const lines: string[] = [];
    const code = await main({
      connectionString: 'postgresql://127.0.0.1:1/none',
      directory: migrationsDirectory,
      log: (line: string) => lines.push(line),
    });
    expect(code).toBe(EXIT_UNCHECKED);
    expect(lines.join('\n')).toContain('could not run');
  });

  it('exits unchecked when DATABASE_URL is not set', async () => {
    const lines: string[] = [];
    const code = await main({
      connectionString: '',
      directory: migrationsDirectory,
      log: (line: string) => lines.push(line),
    });
    expect(code).toBe(EXIT_UNCHECKED);
  });
});

async function inSchema(run: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  const schema = `preflight_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await run(client);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    client.release();
    await pool.end();
  }
}

const tables = `
  CREATE TABLE "posts" ("id" text, "organizationId" text);
  CREATE TABLE "media" ("id" text, "organizationId" text);
  CREATE TABLE "post_links" (
    "id" text PRIMARY KEY, "postId" text, "mediaId" text, "organizationId" text
  );
  INSERT INTO "posts" VALUES ('p1', 'org-a'), ('p2', 'org-b');
  INSERT INTO "media" VALUES ('m1', 'org-a');
`;

describe.skipIf(!connectionString)(
  'validated key preflight on PostgreSQL',
  () => {
    it('lists the rows that break a key and leaves the others alone', async () => {
      await inSchema(async (client) => {
        await client.query(tables);
        await client.query(`
        INSERT INTO "post_links" VALUES
          ('ok', 'p1', 'm1', 'org-a'),
          ('across-orgs', 'p2', 'm1', 'org-a'),
          ('missing-post', 'gone', 'm1', 'org-a'),
          ('no-org', 'p2', 'm1', NULL),
          ('no-media', 'p1', NULL, 'org-a');
      `);
        const results = await findViolations({ client, migrations });
        const post = results.find(
          (r) => r.constraint === 'post_links_post_org_fkey',
        );
        expect(post.status).toBe('violations');
        expect(post.count).toBe(2);
        expect(post.rows.map((row: { id: string }) => row.id)).toEqual([
          'across-orgs',
          'missing-post',
        ]);
        expect(
          results.find((r) => r.constraint === 'post_links_media_org_fkey')
            .status,
        ).toBe('clean');
        expect(
          results.find((r) => r.constraint === 'post_links_check').status,
        ).toBe('unsupported');
        const text = report(results);
        expect(text).toContain('post_links_post_org_fkey');
        expect(text).toContain('across-orgs');
        expect(text).toContain('docs/deployment-data-upgrades.md');
      });
    });

    it('reports a clean database', async () => {
      await inSchema(async (client) => {
        await client.query(tables);
        await client.query(
          `INSERT INTO "post_links" VALUES ('ok','p1','m1','org-a')`,
        );
        const results = await findViolations({ client, migrations });
        expect(results.filter((r) => r.status === 'violations')).toEqual([]);
        expect(report(results)).toContain('No row breaks a key');
      });
    });

    it('skips a table that a pending migration has yet to create', async () => {
      await inSchema(async (client) => {
        const results = await findViolations({ client, migrations });
        expect(results.map((r) => r.status)).toEqual([
          'not-yet-created',
          'not-yet-created',
          'unsupported',
        ]);
      });
    });

    it('skips a validation that was already applied', async () => {
      await inSchema(async (client) => {
        await client.query(tables);
        await client.query(`
        INSERT INTO "post_links" VALUES ('bad', 'p2', 'm1', 'org-a');
        CREATE TABLE "_prisma_migrations" (
          "migration_name" text, "finished_at" timestamptz, "rolled_back_at" timestamptz
        );
        INSERT INTO "_prisma_migrations" VALUES ('20270102000000_validate_keys', now(), NULL);
      `);
        expect(await findViolations({ client, migrations })).toEqual([]);
        // A migration that failed (no finished_at) is pending again.
        await client.query(
          `UPDATE "_prisma_migrations" SET "finished_at" = NULL`,
        );
        expect(
          (await findViolations({ client, migrations })).some(
            (r) => r.status === 'violations',
          ),
        ).toBe(true);
      });
    });

    it('exits 2 for rows that break a key and 0 once they are repaired', async () => {
      const pool = new Pool({ connectionString, max: 1 });
      const client = await pool.connect();
      const schema = `preflight_${randomUUID().replaceAll('-', '')}`;
      try {
        await client.query(`CREATE SCHEMA "${schema}"`);
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(tables);
        await client.query(
          `INSERT INTO "post_links" VALUES ('bad','p2','m1','org-a')`,
        );
        const url = new URL(connectionString ?? '');
        url.searchParams.set('options', `-c search_path=${schema}`);
        const run = (directory: string) =>
          main({ connectionString: url.toString(), directory, log: () => {} });
        const { mkdtempSync, mkdirSync, writeFileSync } = await import(
          'node:fs'
        );
        const { tmpdir } = await import('node:os');
        const { join } = await import('node:path');
        const directory = mkdtempSync(join(tmpdir(), 'preflight-'));
        for (const { name, sql } of migrations) {
          mkdirSync(join(directory, name));
          writeFileSync(join(directory, name, 'migration.sql'), sql);
        }
        expect(await run(directory)).toBe(EXIT_VIOLATIONS);
        await client.query(`DELETE FROM "post_links"`);
        expect(await run(directory)).toBe(EXIT_CLEAN);
      } finally {
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        client.release();
        await pool.end();
      }
    });
  },
);
