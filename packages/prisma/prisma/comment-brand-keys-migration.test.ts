import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

// A disposable database; the test builds its own schema, never DATABASE_URL.
const connectionString = process.env.KNOWLEDGE_TEST_DATABASE_URL;

const migrationsUrl = new URL('./migrations/', import.meta.url);
const names = readdirSync(migrationsUrl)
  .filter((name) => name >= '20261227000000' && name < '20261227000301')
  .sort();
const GUARD = '20261227000150_require_valid_comment_keys';
const read = (name: string) =>
  readFileSync(new URL(`${name}/migration.sql`, migrationsUrl), 'utf8');

const TABLES = [
  { key: 'externalMessageId', table: 'social_messages' },
  { key: 'externalConversationId', table: 'social_conversations' },
] as const;
// A concurrent build waits for every open transaction in the database, and
// other migration tests hold some.
const TIMEOUT_MS = 60_000;

async function inSchema(run: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  const schema = `comment_keys_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    for (const { key, table } of TABLES) {
      await client.query(`
        CREATE TABLE "${table}" (
          "id" text PRIMARY KEY, "organizationId" text NOT NULL, "brandId" text,
          "platform" text NOT NULL, "${key}" text,
          "direction" text NOT NULL DEFAULT 'outbound',
          "isInboxVisible" boolean NOT NULL DEFAULT false
        );
        CREATE UNIQUE INDEX "${table}_organizationId_platform_${key}_key"
          ON "${table}" ("organizationId", "platform", "${key}");
        CREATE UNIQUE INDEX "${table}_brand_external_key"
          ON "${table}" ("organizationId", "brandId", "platform", "${key}");
      `);
    }
    await run(client);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    client.release();
    await pool.end();
  }
}

describe('comment brand key migrations (#13110)', () => {
  it('changes one index at a time, online', () => {
    const indexChanges = names.filter((name) => name !== GUARD);
    expect(indexChanges).toHaveLength(6);
    for (const name of indexChanges) {
      expect(read(name)).toContain('INDEX CONCURRENTLY');
      expect(read(name).match(/;/g)).toHaveLength(1);
    }
  });
});

describe.skipIf(!connectionString)(
  'comment brand key migrations on PostgreSQL (#13110)',
  () => {
    it.each(TABLES)(
      'scopes $table to the brand and never lets one repeat',
      async ({ key, table }) => {
        await inSchema(async (client) => {
          const insert = (brandId: string | null) =>
            client.query(
              `INSERT INTO "${table}" ("id", "organizationId", "brandId", "platform", "${key}")
             VALUES ($1, 'org-a', $2, 'twitter', '100')`,
              [randomUUID(), brandId],
            );
          const duplicate = { code: '23505' };
          await insert('brand-a');
          await expect(insert('brand-b')).rejects.toMatchObject(duplicate);

          // Applied twice: an interrupted deploy runs them again.
          for (const name of [...names, ...names])
            await client.query(read(name));

          await insert('brand-b');
          await insert(null);
          for (const brandId of ['brand-a', 'brand-b', null])
            await expect(insert(brandId)).rejects.toMatchObject(duplicate);
        });
      },
      TIMEOUT_MS,
    );

    it.each(TABLES)(
      'never lets two brands both receive one row of $table, at any step',
      async ({ key, table }) => {
        await inSchema(async (client) => {
          const receive = (brandId: string | null) =>
            client.query(
              `INSERT INTO "${table}" ("id", "organizationId", "brandId", "platform", "${key}", "direction", "isInboxVisible")
             VALUES ($1, 'org-a', $2, 'twitter', '100', 'inbound', true)`,
              [randomUUID(), brandId],
            );
          await receive('brand-a');
          // The previous release keeps running between any two steps.
          for (const name of names) {
            await client.query(read(name));
            for (const brandId of ['brand-a', 'brand-b', null])
              await expect(receive(brandId)).rejects.toMatchObject({
                code: '23505',
              });
          }
        });
      },
      TIMEOUT_MS,
    );

    it.each(TABLES)(
      'stops before the old $table key goes when a build was interrupted',
      async ({ key, table }) => {
        await inSchema(async (client) => {
          const builds = names.filter((name) => name < GUARD);
          const index = `${table}_unbranded_external_key`;
          // Building over duplicates fails and leaves the invalid index behind,
          // just like a build that was cut off.
          await client.query(
            `DROP INDEX "${table}_organizationId_platform_${key}_key"`,
          );
          await client.query(
            `INSERT INTO "${table}" ("id", "organizationId", "platform", "${key}")
             VALUES ('one', 'org-a', 'twitter', '100'), ('two', 'org-a', 'twitter', '100')`,
          );
          const build = builds.find((name) => name.includes(index)) ?? '';
          await expect(client.query(read(build))).rejects.toMatchObject({
            code: '23505',
          });
          await client.query(`DELETE FROM "${table}" WHERE "id" = 'two'`);

          for (const name of builds) await client.query(read(name));
          await expect(client.query(read(GUARD))).rejects.toThrow(
            `Missing or invalid unique indexes: ${index}`,
          );

          await client.query(`DROP INDEX CONCURRENTLY "${index}"`);
          await client.query(read(build));
          await client.query(read(GUARD));
        });
      },
      TIMEOUT_MS,
    );
  },
);
