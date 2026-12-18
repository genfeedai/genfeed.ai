import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

const prismaDir = fileURLToPath(new URL('./', import.meta.url));
const migrationSource = readFileSync(
  join(
    prismaDir,
    'migrations/20261215100000_saved_text_model_keys/migration.sql',
  ),
  'utf8',
);

describe('saved text model keys migration (#13301)', () => {
  it('only rewrites saved values', () => {
    expect(migrationSource).not.toMatch(/ALTER TABLE|DROP TABLE|DELETE FROM/);
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

describePostgres('saved text model keys migration on PostgreSQL', () => {
  it('turns saved ids into keys and clears what cannot write text', async () => {
    const pool = new Pool({ connectionString: databaseUrl, max: 1 });
    const client = await pool.connect();
    const schemaName = `saved_text_model_keys_${process.pid}_${Date.now()}`;

    try {
      await client.query(`CREATE SCHEMA "${schemaName}"`);
      await client.query('BEGIN');
      await client.query(`SET LOCAL search_path TO "${schemaName}", public`);
      await client.query(`
          CREATE TABLE "models" (
            "id" text PRIMARY KEY,
            "key" text NOT NULL UNIQUE,
            "category" text NOT NULL,
            "organizationId" text,
            "isDeleted" boolean NOT NULL DEFAULT false
          );
          CREATE TABLE "organization_settings" (
            "id" text PRIMARY KEY,
            "organizationId" text NOT NULL,
            "defaultModel" text,
            "defaultModelReview" text,
            "defaultModelUpdate" text
          );
          CREATE TABLE "brands" (
            "id" text PRIMARY KEY,
            "organizationId" text NOT NULL,
            "agentConfig" jsonb NOT NULL DEFAULT '{}'
          );

          INSERT INTO "models" ("id", "key", "category", "organizationId", "isDeleted") VALUES
            ('m_text', 'p/text', 'text', NULL, false),
            ('m_image', 'p/image', 'image', NULL, false),
            ('m_deleted', 'p/deleted', 'text', NULL, true),
            ('m_foreign', 'p/foreign', 'text', 'org_other', false);

          INSERT INTO "organization_settings" VALUES
            ('s_ids', 'org', 'm_text', 'm_image', 'gone'),
            ('s_keys', 'org2', 'p/text', 'p/image', 'vendor/unlisted'),
            ('s_other', 'org3', 'm_deleted', 'm_foreign', ''),
            ('s_unset', 'org4', NULL, NULL, NULL);

          INSERT INTO "brands" VALUES
            ('b_bare', 'org', '{}'),
            ('b_cleared', 'org', '{"defaultModel":"","voice":{"tone":null}}'),
            ('b_ids', 'org', '{"defaultModel":"m_text","voice":{"tone":"dry"},"platformOverrides":{"linkedin":{"defaultModel":"gone","persona":"x"},"tiktok":{"persona":"y"},"twitter":{"defaultModel":"m_text"}}}'),
            ('b_no_overrides', 'org', '{"defaultModel":"p/text","platformOverrides":{}}');
      `);

      await client.query(migrationSource);

      const settings = await client.query(
        'SELECT "id", "defaultModel", "defaultModelReview", "defaultModelUpdate" FROM "organization_settings" ORDER BY "id"',
      );
      expect(settings.rows).toEqual([
        {
          defaultModel: 'p/text',
          defaultModelReview: null,
          defaultModelUpdate: null,
          id: 's_ids',
        },
        {
          defaultModel: 'p/text',
          defaultModelReview: null,
          defaultModelUpdate: 'vendor/unlisted',
          id: 's_keys',
        },
        {
          defaultModel: null,
          defaultModelReview: null,
          defaultModelUpdate: null,
          id: 's_other',
        },
        {
          defaultModel: null,
          defaultModelReview: null,
          defaultModelUpdate: null,
          id: 's_unset',
        },
      ]);

      const brands = await client.query(
        'SELECT "id", "agentConfig" FROM "brands" ORDER BY "id"',
      );
      expect(brands.rows).toEqual([
        { agentConfig: {}, id: 'b_bare' },
        { agentConfig: { voice: { tone: null } }, id: 'b_cleared' },
        {
          agentConfig: {
            defaultModel: 'p/text',
            platformOverrides: {
              linkedin: { persona: 'x' },
              tiktok: { persona: 'y' },
              twitter: { defaultModel: 'p/text' },
            },
            voice: { tone: 'dry' },
          },
          id: 'b_ids',
        },
        {
          agentConfig: { defaultModel: 'p/text', platformOverrides: {} },
          id: 'b_no_overrides',
        },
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
