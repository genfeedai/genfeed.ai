import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

const readMigration = (name: string): string =>
  readFileSync(
    fileURLToPath(
      new URL(`./migrations/${name}/migration.sql`, import.meta.url),
    ),
    'utf8',
  );
const telegramMigration = readMigration(
  '20261228090000_organization_telegram_on_by_default',
);
const brandLimitMigration = readMigration(
  '20261228090100_reset_organization_brand_limit',
);
const databaseUrl = process.env.DATABASE_URL;
const describePostgres = databaseUrl ? describe : describe.skip;

async function withSettings(
  run: (client: PoolClient) => Promise<void>,
): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      CREATE TEMP TABLE "organization_settings" (
        "id" text PRIMARY KEY,
        "isNotificationsTelegramEnabled" boolean NOT NULL DEFAULT false,
        "isNotificationsEmailEnabled" boolean NOT NULL DEFAULT true,
        "brandsLimit" integer NOT NULL DEFAULT 0,
        "seatsLimit" integer NOT NULL DEFAULT 1
      ) ON COMMIT DROP;
      SET LOCAL search_path TO pg_temp, public;
      INSERT INTO "organization_settings" VALUES
        ('old-default', false, false, 5, 3),
        ('already-current', true, true, 0, 1),
        ('other-number', false, true, 12, 1);
    `);
    await run(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
}

const readRows = async (client: PoolClient) =>
  (await client.query('SELECT * FROM "organization_settings" ORDER BY "id"'))
    .rows;

describePostgres('organization setting defaults on PostgreSQL', () => {
  it('turns Telegram on for every organization and for new rows, and nothing else', async () => {
    await withSettings(async (client) => {
      const before = await readRows(client);

      await client.query(telegramMigration);

      const after = await readRows(client);
      expect(after).toEqual(
        before.map((row) => ({ ...row, isNotificationsTelegramEnabled: true })),
      );
      await client.query(
        `INSERT INTO "organization_settings" ("id") VALUES ('new')`,
      );
      const added = await client.query(
        `SELECT "isNotificationsTelegramEnabled" FROM "organization_settings" WHERE "id" = 'new'`,
      );
      expect(added.rows).toEqual([{ isNotificationsTelegramEnabled: true }]);
    });
  });

  it('clears every stored brand limit, and nothing else', async () => {
    await withSettings(async (client) => {
      const before = await readRows(client);

      await client.query(brandLimitMigration);

      expect(await readRows(client)).toEqual(
        before.map((row) => ({ ...row, brandsLimit: 0 })),
      );
    });
  });

  it('changes nothing when run again', async () => {
    await withSettings(async (client) => {
      await client.query(telegramMigration);
      await client.query(brandLimitMigration);
      const first = await readRows(client);

      await client.query(telegramMigration);
      await client.query(brandLimitMigration);

      expect(await readRows(client)).toEqual(first);
    });
  });
});
