import { randomUUID } from 'node:crypto';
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
    // Session-scoped, not one transaction: the migrations commit their own.
    await client.query(`
      CREATE TEMP TABLE "organization_settings" (
        "id" text PRIMARY KEY,
        "isNotificationsTelegramEnabled" boolean NOT NULL DEFAULT false,
        "isNotificationsEmailEnabled" boolean NOT NULL DEFAULT true,
        "brandsLimit" integer NOT NULL DEFAULT 0,
        "seatsLimit" integer NOT NULL DEFAULT 1
      );
      SET search_path TO pg_temp, public;
      INSERT INTO "organization_settings" VALUES
        ('old-default', false, false, 5, 3),
        ('already-current', true, true, 0, 1),
        ('other-number', false, true, 12, 1);
    `);
    await run(client);
  } finally {
    client.release(true);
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

  it.each([
    ['Telegram default', telegramMigration],
    ['brand limit', brandLimitMigration],
  ])(
    'stops the %s cleanly while another session holds the table, and completes later',
    async (_, migration) => {
      const pool = new Pool({ connectionString: databaseUrl, max: 2 });
      const schema = `setting_defaults_${randomUUID().replaceAll('-', '')}`;
      const migrator = await pool.connect();
      const writer = await pool.connect();
      try {
        await migrator.query(`
          CREATE SCHEMA ${schema};
          CREATE TABLE ${schema}."organization_settings" (
            "id" text PRIMARY KEY,
            "isNotificationsTelegramEnabled" boolean NOT NULL DEFAULT false,
            "brandsLimit" integer NOT NULL DEFAULT 5
          );
          INSERT INTO ${schema}."organization_settings" ("id") VALUES ('org');
          SET search_path TO ${schema};
        `);
        await writer.query(
          `BEGIN; UPDATE ${schema}."organization_settings" SET "id" = 'org'`,
        );

        await expect(
          migrator.query(migration.replaceAll("'5s'", "'100ms'")),
        ).rejects.toMatchObject({ code: '55P03' });
        await migrator.query('ROLLBACK');
        await writer.query('COMMIT');

        await migrator.query(migration);
        const { rows } = await migrator.query(
          `SELECT "isNotificationsTelegramEnabled" AS telegram, "brandsLimit" AS brands FROM "organization_settings"`,
        );
        expect(rows).toEqual([
          migration === telegramMigration
            ? { brands: 5, telegram: true }
            : { brands: 0, telegram: false },
        ]);
      } finally {
        await writer.query('ROLLBACK');
        await migrator.query(`ROLLBACK; DROP SCHEMA ${schema} CASCADE`);
        migrator.release(true);
        writer.release(true);
        await pool.end();
      }
    },
  );
});
