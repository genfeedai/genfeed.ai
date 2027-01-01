import { randomUUID } from 'node:crypto';
import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

const TABLES = [
  'Credential',
  'Trend',
  'TrendingVideo',
  'TrendSourceReference',
  'TrendSourceReferenceLink',
  'TrendSourceReferenceSnapshot',
  'User',
];

const NOW = new Date('2027-01-31T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe.skipIf(!connection)('old YouTube trend data (PostgreSQL)', () => {
  const schema = `youtube_trend_data_${randomUUID().replaceAll('-', '')}`;
  let pool: Pool;
  let prisma: PrismaClient;

  beforeAll(async () => {
    if (
      !connection ||
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connection).hostname,
      )
    ) {
      throw new Error('Dedicated loopback PostgreSQL fixture is mandatory');
    }
    pool = new Pool({ connectionString: connection, max: 2 });
    const setup = await pool.connect();
    try {
      await setup.query(`CREATE SCHEMA "${schema}"`);
      await setup.query(`SET search_path TO "${schema}"`);
      await createFixtureTables(
        { query: setup.query.bind(setup) },
        new Set(TABLES),
      );
    } finally {
      setup.release();
    }
    const url = new URL(connection);
    url.searchParams.set('options', `-c search_path=${schema}`);
    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: url.toString(), max: 2 },
        { schema },
      ),
    });
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool?.end();
  });

  const ids = (rows: { id: string }[]) => rows.map(({ id }) => id).sort();

  it('goes 28 days after it was last read, and nothing else does', async () => {
    const old = { createdAt: daysAgo(29) };
    await prisma.trend.createMany({
      data: [
        { ...old, id: 'old', isCurrent: false, platform: 'youtube' },
        {
          ...old,
          id: 'old-tenant',
          organizationId: 'org-1',
          platform: 'youtube',
        },
        { ...old, id: 'old-hidden', isDeleted: true, platform: 'youtube' },
        { createdAt: daysAgo(27), id: 'recent', platform: 'youtube' },
        { ...old, id: 'tiktok', platform: 'tiktok' },
      ],
    });
    await prisma.trendingVideo.createMany({
      data: [
        { id: 'old', lastSeenAt: daysAgo(29), platform: 'youtube' },
        { id: 'still-trending', lastSeenAt: daysAgo(1), platform: 'youtube' },
        { id: 'tiktok', lastSeenAt: daysAgo(29), platform: 'tiktok' },
      ].map(({ lastSeenAt, ...row }) => ({
        ...row,
        createdAt: daysAgo(40),
        data: { lastSeenAt: lastSeenAt.toISOString(), platform: row.platform },
      })),
    });
    await prisma.trendSourceReference.createMany({
      data: [
        { id: 'old', lastSeenAt: daysAgo(29), platform: 'youtube' },
        { id: 'never-seen', lastSeenAt: null, platform: 'youtube' },
        { id: 'still-trending', lastSeenAt: daysAgo(1), platform: 'youtube' },
        { id: 'tiktok', lastSeenAt: daysAgo(29), platform: 'tiktok' },
      ].map((row) => ({ ...row, createdAt: daysAgo(40) })),
    });
    const link = (trendId: string, sourceReferenceId: string) => ({
      id: `${trendId}/${sourceReferenceId}`,
      sourceReferenceId,
      trendId,
    });
    await prisma.trendSourceReferenceLink.createMany({
      data: [
        link('old', 'still-trending'),
        link('recent', 'old'),
        link('recent', 'still-trending'),
        link('tiktok', 'tiktok'),
      ],
    });
    const snapshot = (sourceReferenceId: string, days: number) => ({
      createdAt: daysAgo(days),
      id: `${sourceReferenceId}/${days}`,
      sourceReferenceId,
    });
    await prisma.trendSourceReferenceSnapshot.createMany({
      data: [
        snapshot('old', 29),
        snapshot('still-trending', 29),
        snapshot('still-trending', 1),
        snapshot('tiktok', 29),
      ],
    });

    await new YoutubeDataRetentionService(
      prisma as never,
      { dispatch: vi.fn() } as never,
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      { get: () => undefined } as never,
      { deleteStoredObject: vi.fn() } as never,
    ).sweep(NOW);

    expect({
      links: ids(await prisma.trendSourceReferenceLink.findMany()),
      references: ids(await prisma.trendSourceReference.findMany()),
      snapshots: ids(await prisma.trendSourceReferenceSnapshot.findMany()),
      trends: ids(await prisma.trend.findMany()),
      videos: ids(await prisma.trendingVideo.findMany()),
    }).toEqual({
      links: ['recent/still-trending', 'tiktok/tiktok'],
      references: ['still-trending', 'tiktok'],
      snapshots: ['still-trending/1', 'tiktok/29'],
      trends: ['recent', 'tiktok'],
      videos: ['still-trending', 'tiktok'],
    });
  });
});
