import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { classifySourcePostPublication } from '../../helpers/src/content/source-post-publication.helper';

// A disposable database; each test builds its own schema, never DATABASE_URL.
const connectionString = process.env.KNOWLEDGE_TEST_DATABASE_URL;

const migrationsUrl = new URL('./migrations/', import.meta.url);
const names = readdirSync(migrationsUrl)
  .filter((name) => name >= '20261226150000' && name < '20261226151001')
  .sort();
const read = (name: string) =>
  readFileSync(new URL(`${name}/migration.sql`, migrationsUrl), 'utf8');
const backfillName = '20261226151000_backfill_source_post_kind';
const schemaNames = names.filter((name) => name !== backfillName);

const KIND = {
  post: 'POST',
  reply: 'REPLY',
  thread_segment: 'THREAD_SEGMENT',
  unknown: null,
} as const;

/** One row per shape a collector has stored, including the malformed ones. */
const ITEMS = [
  { id: 'x-post', platform: 'twitter', raw: { inReplyToId: null } },
  {
    id: 'x-reply',
    platform: 'twitter',
    raw: { authorId: '1', inReplyToId: '2' },
  },
  {
    id: 'x-thread',
    platform: 'twitter',
    raw: { authorId: '1', inReplyToId: '1' },
  },
  {
    id: 'x-thread-number',
    platform: 'X',
    raw: { authorId: 1, inReplyToId: ' 1 ' },
  },
  { id: 'x-reply-no-author', platform: ' Twitter ', raw: { inReplyToId: '2' } },
  { id: 'x-blank-reply', platform: 'twitter', raw: { inReplyToId: '  ' } },
  {
    id: 'x-old-mention',
    platform: 'twitter',
    raw: {},
    text: ' \n@someone yes',
  },
  { id: 'x-old', platform: 'twitter', raw: {}, text: 'thanks @someone' },
  {
    id: 'x-old-no-text',
    platform: 'x',
    raw: { provenance: 'native-following' },
  },
  { id: 'x-array', platform: 'twitter', raw: ['inReplyToId'], text: 'hello' },
  {
    id: 'x-object-reply',
    platform: 'twitter',
    raw: { inReplyToId: { id: '2' } },
  },
  { id: 'ig-mention', platform: 'instagram', raw: {}, text: '@someone' },
  { id: 'ig-null', platform: 'instagram', raw: null },
];

async function inSchema(run: (client: PoolClient) => Promise<void>) {
  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  const schema = `comment_schema_${randomUUID().replaceAll('-', '')}`;
  try {
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET search_path TO "${schema}"`);
    await client.query(`
      CREATE TABLE "data_backfills" (
        "id" text PRIMARY KEY,
        "report" jsonb NOT NULL,
        "completedAt" timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE "organizations" ("id" text PRIMARY KEY);
      CREATE TABLE "brands" (
        "id" text PRIMARY KEY, "organizationId" text NOT NULL,
        UNIQUE ("id", "organizationId")
      );
      CREATE TABLE "credentials" (LIKE "brands" INCLUDING ALL);
      CREATE TABLE "source_posts" (
        "id" text PRIMARY KEY, "organizationId" text NOT NULL,
        "platform" text NOT NULL, "text" text, "raw" jsonb NOT NULL
      );
      CREATE TABLE "social_conversations" (
        "id" text PRIMARY KEY, "organizationId" text NOT NULL, "brandId" text,
        "platform" text NOT NULL, "externalConversationId" text
      );
      CREATE TABLE "social_messages" (
        "id" text PRIMARY KEY, "organizationId" text NOT NULL, "brandId" text,
        "platform" text NOT NULL, "externalMessageId" text
      );
      CREATE TABLE "bot_activities" (
        "id" text PRIMARY KEY, "organizationId" text NOT NULL
      );
      INSERT INTO "organizations" VALUES ('org-a'), ('org-b');
      INSERT INTO "brands" VALUES ('brand-a', 'org-a');
      INSERT INTO "social_messages" VALUES
        ('old', 'org-a', 'brand-a', 'twitter', '100');
      INSERT INTO "social_conversations" VALUES
        ('thread', 'org-a', 'brand-a', 'twitter', '100');
    `);
    await run(client);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    client.release();
    await pool.end();
  }
}

async function applySchema(client: PoolClient) {
  for (const name of schemaNames) await client.query(read(name));
}

async function insertItems(client: PoolClient) {
  for (const item of ITEMS) {
    await client.query(
      `INSERT INTO "source_posts" ("id", "organizationId", "platform", "text", "raw")
       VALUES ($1, 'org-a', $2, $3, $4::jsonb)`,
      [item.id, item.platform, item.text ?? null, JSON.stringify(item.raw)],
    );
  }
}

describe('comment schema migrations (#13109)', () => {
  it('only adds: nothing is dropped, retyped or made required', () => {
    expect(names).toHaveLength(11);
    for (const name of names) {
      expect(read(name)).not.toMatch(
        /\b(DROP|DELETE FROM|TRUNCATE|SET NOT NULL|ALTER COLUMN|RENAME)\b/,
      );
    }
  });

  it('builds each index on a live table online and alone', () => {
    const online = names.filter((name) => read(name).includes('CONCURRENTLY'));
    expect(online).toHaveLength(8);
    for (const name of online) {
      expect(read(name).match(/;/g)).toHaveLength(1);
    }
  });
});

describe.skipIf(!connectionString)(
  'comment schema migrations on PostgreSQL (#13109)',
  () => {
    it('keeps stored comments in the inbox with no invented origin', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        const { rows } = await client.query(
          `SELECT "origin", "isInboxVisible", "sourcePostId", "parentMessageId", "publishedAt"
           FROM "social_messages" WHERE "id" = 'old'`,
        );
        expect(rows).toEqual([
          {
            isInboxVisible: true,
            origin: null,
            parentMessageId: null,
            publishedAt: null,
            sourcePostId: null,
          },
        ]);
        const threads = await client.query(
          `SELECT "isInboxVisible" FROM "social_conversations"`,
        );
        expect(threads.rows).toEqual([{ isInboxVisible: true }]);
      });
    });

    it('gives up on a busy table, changes nothing and can run again', async () => {
      await inSchema(async (client) => {
        const { rows } = await client.query<{ name: string }>(
          'SELECT current_schema() AS "name"',
        );
        const blocker = new Pool({ connectionString, max: 1 });
        const busy = await blocker.connect();
        try {
          await busy.query('BEGIN');
          // The last table the first migration changes, so the others came first.
          await busy.query(
            `LOCK TABLE "${rows[0]?.name}"."bot_activities" IN ACCESS SHARE MODE`,
          );
          const columns = read('20261226150000_comment_columns');
          await expect(client.query(columns)).rejects.toMatchObject({
            code: '55P03',
          });
          const { rows: added } = await client.query(
            `SELECT "column_name" FROM "information_schema"."columns"
             WHERE "table_schema" = current_schema() AND "column_name" = 'isInboxVisible'`,
          );
          expect(added).toEqual([]);
          const { rows: setting } = await client.query('SHOW lock_timeout');
          expect(setting).toEqual([{ lock_timeout: '0' }]);
          await busy.query('ROLLBACK');
          await applySchema(client);
        } finally {
          busy.release();
          await blocker.end();
        }
      });
    }, 20_000);

    it('refuses links and metrics that cross organizations', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        await client.query(
          `INSERT INTO "source_posts" ("id", "organizationId", "platform", "raw")
           VALUES ('post-a', 'org-a', 'twitter', '{}')`,
        );
        const crossing = [
          `INSERT INTO "social_messages" ("id", "organizationId", "platform", "sourcePostId")
           VALUES ('m', 'org-b', 'twitter', 'post-a')`,
          `INSERT INTO "social_messages" ("id", "organizationId", "platform", "parentMessageId")
           VALUES ('reply', 'org-b', 'twitter', 'old')`,
          `INSERT INTO "social_conversations" ("id", "organizationId", "platform", "sourcePostId")
           VALUES ('c', 'org-b', 'twitter', 'post-a')`,
          `INSERT INTO "bot_activities" ("id", "organizationId", "socialMessageId")
           VALUES ('b', 'org-b', 'old')`,
          `INSERT INTO "social_message_analytics"
             ("id", "socialMessageId", "organizationId", "brandId", "platform", "date", "updatedAt")
           VALUES ('s', 'old', 'org-b', 'brand-a', 'twitter', now(), now())`,
        ];
        for (const sql of crossing) {
          await expect(client.query(sql)).rejects.toMatchObject({
            code: '23503',
          });
          await client.query(sql.replaceAll("'org-b'", "'org-a'"));
        }
      });
    });

    it('lets two brands hold one platform comment, but never one brand twice', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        const insert = (id: string, brandId: string) =>
          client.query(
            `INSERT INTO "social_messages" ("id", "organizationId", "brandId", "platform", "externalMessageId")
             VALUES ($1, 'org-a', $2, 'twitter', '100')`,
            [id, brandId],
          );
        await insert('other-brand', 'brand-b');
        await expect(insert('again', 'brand-a')).rejects.toMatchObject({
          code: '23505',
        });
      });
    });

    it('keeps one metrics snapshot per comment and day', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        const insert = (id: string, date: string) =>
          client.query(
            `INSERT INTO "social_message_analytics"
               ("id", "socialMessageId", "organizationId", "brandId", "platform", "date", "updatedAt")
             VALUES ($1, 'old', 'org-a', 'brand-a', 'twitter', $2, now())`,
            [id, date],
          );
        await insert('day-1', '2026-12-01');
        await insert('day-2', '2026-12-02');
        await expect(insert('day-1-again', '2026-12-01')).rejects.toMatchObject(
          { code: '23505' },
        );
      });
    });

    it('classifies like the application, counts the unknown and can run again', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        await insertItems(client);
        const expected = Object.fromEntries(
          ITEMS.map((item) => [
            item.id,
            KIND[classifySourcePostPublication(item)],
          ]),
        );
        // Guard the fixture: every outcome must be present.
        expect(new Set(Object.values(expected))).toEqual(
          new Set(Object.values(KIND)),
        );
        for (let run = 0; run < 2; run += 1) {
          await client.query(read(backfillName));
          const { rows } = await client.query<{
            id: string;
            kind: string | null;
          }>(`SELECT "id", "kind" FROM "source_posts"`);
          expect(
            Object.fromEntries(rows.map((row) => [row.id, row.kind])),
          ).toEqual(expected);
          const count = (kind: string | null) =>
            Object.values(expected).filter((value) => value === kind).length;
          const { rows: reports } = await client.query(
            `SELECT "report" FROM "data_backfills" WHERE "id" = 'source_post_kind_20261226'`,
          );
          expect(reports).toEqual([
            {
              report: {
                posts: count('POST'),
                replies: count('REPLY'),
                threadSegments: count('THREAD_SEGMENT'),
                unclassified: count(null),
              },
            },
          ]);
        }
        // `raw` holds an account id, so no replied-to post is claimed.
        const { rows: linked } = await client.query(
          `SELECT "id" FROM "source_posts"
           WHERE "inReplyToExternalId" IS NOT NULL OR "quotedExternalId" IS NOT NULL`,
        );
        expect(linked).toEqual([]);
      });
    });

    it('classifies past one batch and leaves a kind already set alone', async () => {
      await inSchema(async (client) => {
        await applySchema(client);
        await client.query(`
          INSERT INTO "source_posts" ("id", "organizationId", "platform", "raw", "kind")
          SELECT 'p' || n, 'org-a', 'twitter', '{"inReplyToId": null}',
            CASE WHEN n = 1 THEN 'QUOTE'::"SourcePostKind" END
          FROM generate_series(1, 4500) AS n`);
        await client.query(read(backfillName));
        const { rows } = await client.query(
          `SELECT "kind", count(*)::int AS "count" FROM "source_posts"
           GROUP BY "kind" ORDER BY "kind"`,
        );
        expect(rows).toEqual([
          { count: 4499, kind: 'POST' },
          { count: 1, kind: 'QUOTE' },
        ]);
      });
    });
  },
);
