import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const migrationSource = readFileSync(
  join(
    prismaDir,
    'migrations/20261220150000_hide_model_picker_for_existing_accounts/migration.sql',
  ),
  'utf8',
);

describe('hide model picker migration (#13961)', () => {
  it('changes only the picker setting', () => {
    const statements = migrationSource.replace(/^--.*$/gm, '').trim();
    expect(statements).toBe(
      'UPDATE "settings" SET "isAdvancedMode" = false WHERE "isAdvancedMode" = true;',
    );
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('hide model picker migration on PostgreSQL', () => {
  it('turns the setting off for everyone and leaves the rest of the row', async () => {
    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    const client = await pool.connect();

    try {
      await client.query('BEGIN');
      await client.query(`
        CREATE TEMP TABLE "settings" (
          "id" text PRIMARY KEY,
          "isAdvancedMode" boolean NOT NULL DEFAULT false,
          "isMenuCollapsed" boolean NOT NULL DEFAULT false,
          "updatedAt" text NOT NULL
        ) ON COMMIT DROP;
        INSERT INTO "settings" VALUES
          ('on', true, true, 'before'),
          ('off', false, true, 'before');
      `);

      await client.query(migrationSource);

      const saved = await client.query(
        'SELECT * FROM "settings" ORDER BY "id"',
      );
      expect(saved.rows).toEqual([
        {
          id: 'off',
          isAdvancedMode: false,
          isMenuCollapsed: true,
          updatedAt: 'before',
        },
        {
          id: 'on',
          isAdvancedMode: false,
          isMenuCollapsed: true,
          updatedAt: 'before',
        },
      ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await pool.end();
    }
  });
});
