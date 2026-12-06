import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const migrationSource = readFileSync(
  join(
    prismaDir,
    'migrations/20261205100000_org_model_overrides/migration.sql',
  ),
  'utf8',
);

describe('organization model overrides migration (#12318)', () => {
  it('adds both override lists and keeps the old column for one release', () => {
    expect(migrationSource).toContain(
      'ADD COLUMN "disabledModelKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]',
    );
    expect(migrationSource).toContain(
      'ADD COLUMN "enabledModelKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[]',
    );
    expect(migrationSource).not.toMatch(/DROP COLUMN/);
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('organization model overrides migration on PostgreSQL', () => {
  it('converts each full list into what the organization changed', async () => {
    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    const client = await pool.connect();
    const schemaName = `org_model_overrides_${process.pid}_${Date.now()}`;

    try {
      await client.query(`CREATE SCHEMA "${schemaName}"`);
      await client.query('BEGIN');
      await client.query(`SET LOCAL search_path TO "${schemaName}", public`);
      await client.query(`
          CREATE TABLE "models" (
            "id" text PRIMARY KEY,
            "key" text NOT NULL,
            "organizationId" text,
            "isActive" boolean NOT NULL DEFAULT true,
            "isDeleted" boolean NOT NULL DEFAULT false,
            "isProviderVariant" boolean NOT NULL DEFAULT false,
            "isPublic" boolean NOT NULL DEFAULT true,
            "lifecycle" text NOT NULL DEFAULT 'AVAILABLE'
          );
          CREATE TABLE "organization_settings" (
            "id" text PRIMARY KEY,
            "organizationId" text NOT NULL,
            "enabledModelIds" text[] NOT NULL DEFAULT ARRAY[]::text[]
          );

          INSERT INTO "models" ("id", "key", "organizationId", "isActive", "isProviderVariant", "isPublic", "lifecycle") VALUES
            ('m_a', 'p/a', NULL, true, false, true, 'RECOMMENDED'),
            ('m_b', 'p/b', NULL, true, false, true, 'AVAILABLE'),
            ('m_c', 'p/c', NULL, true, false, true, 'AVAILABLE'),
            ('m_legacy', 'p/legacy', NULL, true, false, true, 'LEGACY'),
            ('m_hidden', 'p/hidden', NULL, true, false, false, 'AVAILABLE'),
            ('m_retired', 'p/retired', NULL, false, false, true, 'RETIRED'),
            ('m_off', 'p/off', NULL, false, false, true, 'AVAILABLE'),
            ('m_variant', 'kie/a', NULL, true, true, true, 'AVAILABLE'),
            ('m_own', 'genfeedai/org-mixed/face', 'org_mixed', true, false, false, 'AVAILABLE'),
            ('m_foreign', 'genfeedai/org-other/face', 'org_other', true, false, false, 'AVAILABLE');

          INSERT INTO "organization_settings" ("id", "organizationId", "enabledModelIds") VALUES
            -- Ids and keys mixed, plus entries that never count again.
            ('s_mixed', 'org_mixed', ARRAY['m_a', 'p/b', 'm_legacy', 'p/hidden', 'm_retired', 'm_off', 'kie/a', 'm_own', 'm_foreign']),
            ('s_empty', 'org_empty', ARRAY[]::text[]),
            ('s_retired_only', 'org_retired', ARRAY['m_retired', 'p/retired']),
            ('s_foreign_only', 'org_foreign', ARRAY['m_foreign']),
            ('s_everything', 'org_everything', ARRAY['m_a', 'm_b', 'p/c']);
      `);

      await client.query(migrationSource);

      const settings = await client.query<{
        disabledModelKeys: string[];
        enabledModelKeys: string[];
        id: string;
      }>(`
          SELECT "id", "disabledModelKeys", "enabledModelKeys"
          FROM "organization_settings"
          ORDER BY "id"
      `);

      expect(settings.rows).toEqual([
        { disabledModelKeys: [], enabledModelKeys: [], id: 's_empty' },
        { disabledModelKeys: [], enabledModelKeys: [], id: 's_everything' },
        { disabledModelKeys: [], enabledModelKeys: [], id: 's_foreign_only' },
        {
          // p/c was in the catalog but not on the list: it stays off.
          disabledModelKeys: ['p/c'],
          // Listed models outside the catalog stay on; retired, inactive,
          // variant and other-organization entries are dropped.
          enabledModelKeys: ['p/hidden', 'p/legacy'],
          id: 's_mixed',
        },
        { disabledModelKeys: [], enabledModelKeys: [], id: 's_retired_only' },
      ]);
      await client.query('COMMIT');
    } finally {
      await client.query('ROLLBACK');
      await client.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
      client.release();
      await pool.end();
    }
  });
});
