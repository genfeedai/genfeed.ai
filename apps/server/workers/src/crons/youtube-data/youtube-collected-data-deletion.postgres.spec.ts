import { randomUUID } from 'node:crypto';
import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { SocialSourceType } from '@genfeedai/contracts';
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
  'ListeningEvidence',
  'ListeningThemeEvidence',
  'SocialSource',
  'SourcePost',
  'SourcePostNativeAction',
  'Trend',
  'TrendingVideo',
  'TrendSourceReference',
  'TrendSourceReferenceLink',
  'TrendSourceReferenceSnapshot',
  'User',
];

const NOW = new Date('2027-01-31T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe.skipIf(!connection)('old collected YouTube data (PostgreSQL)', () => {
  const schema = `youtube_collected_${randomUUID().replaceAll('-', '')}`;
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

  const sweep = () =>
    new YoutubeDataRetentionService(
      prisma as never,
      { dispatch: vi.fn() } as never,
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      { get: () => undefined } as never,
      { deleteStoredObject: vi.fn() } as never,
    ).sweep(NOW);

  const tenant = { brandId: 'brand-1', organizationId: 'org-1' };
  const post = (
    id: string,
    sourceId: string,
    collected: number,
    updated: number,
    data = {},
  ) => ({
    ...tenant,
    authorDisplayName: 'Creator',
    collectedAt: daysAgo(collected),
    contentType: 'video',
    externalId: `video-${id}`,
    id,
    metrics: { views: 5 },
    platform: 'youtube',
    sourceId,
    sourceUrl: 'https://www.youtube.com/watch?v=video',
    text: 'Title',
    updatedAt: daysAgo(updated),
    ...data,
  });

  it('is emptied 28 days after the last read, and nothing else is', async () => {
    await prisma.socialSource.createMany({
      data: [
        { id: 'followed', sourceType: SocialSourceType.ACCOUNT },
        { id: 'feed', sourceType: SocialSourceType.TIMELINE },
        { id: 'own', sourceType: SocialSourceType.OWN_ACCOUNT },
        { id: 'fresh', sourceType: SocialSourceType.ACCOUNT },
      ].map((row) => ({
        ...tenant,
        ...row,
        handle: row.id,
        lastPostExternalId: 'video-latest',
        platform: 'youtube',
        userId: 'user-1',
      })),
    });
    await prisma.sourcePost.createMany({
      data: [
        post('old', 'followed', 29, 29),
        post('read-again', 'fresh', 60, 1),
        post('recent', 'followed', 27, 27),
        post('old-hidden-later', 'feed', 29, 5, { isDeleted: true }),
        post('own', 'own', 60, 60),
        post('tiktok', 'followed', 60, 60, { platform: 'tiktok' }),
      ],
    });
    await prisma.sourcePostNativeAction.create({
      data: {
        ...tenant,
        action: 'reply',
        credentialId: 'credential-1',
        id: 'reply-1',
        idempotencyKey: 'key-1',
        message: 'What the member wrote',
        postId: 'old',
        requestHash: 'hash',
        userId: 'user-1',
      },
    });
    const evidence = (id: string, collected: number, platform = 'youtube') => ({
      ...tenant,
      authorHandle: 'creator',
      collectedAt: daysAgo(collected),
      contentExcerpt: 'Title',
      eventType: 'post',
      externalId: `video-${id}`,
      freshnessExpiresAt: NOW,
      id,
      metrics: { views: 5 },
      occurredAt: daysAgo(collected),
      platform,
      sourcePostId: 'old',
      sourceUrl: 'https://www.youtube.com/watch?v=video',
      topicId: 'topic-1',
      topicSourceId: 'topic-source-1',
    });
    await prisma.listeningEvidence.createMany({
      data: [
        evidence('old', 29),
        evidence('recent', 27),
        evidence('tiktok', 60, 'tiktok'),
      ],
    });
    await prisma.listeningThemeEvidence.create({
      data: {
        ...tenant,
        evidenceId: 'old',
        themeId: 'theme-1',
        topicId: 'topic-1',
      },
    });

    await sweep();
    await sweep();

    const posts = await prisma.sourcePost.findMany({ orderBy: { id: 'asc' } });
    expect(
      posts.filter(({ text }) => text === null).map(({ id }) => id),
    ).toEqual(['old', 'old-hidden-later']);
    expect(posts.find(({ id }) => id === 'old')).toMatchObject({
      authorDisplayName: null,
      externalId: 'deleted:old',
      isDeleted: true,
      metrics: {},
      sourceUrl: null,
    });
    expect(
      await prisma.sourcePostNativeAction.findFirst({
        where: { postId: 'old' },
      }),
    ).toMatchObject({ isDeleted: false, message: 'What the member wrote' });

    const kept = await prisma.listeningEvidence.findMany({
      orderBy: { id: 'asc' },
    });
    expect(kept.map(({ contentExcerpt, id }) => [id, contentExcerpt])).toEqual([
      ['old', null],
      ['recent', 'Title'],
      ['tiktok', 'Title'],
    ]);
    expect(kept[0]).toMatchObject({
      authorHandle: null,
      externalId: 'deleted:old',
      isDeleted: true,
      metrics: {},
      sourceUrl: null,
    });
    expect(await prisma.listeningThemeEvidence.count()).toBe(1);

    const sources = await prisma.socialSource.findMany({
      orderBy: { id: 'asc' },
    });
    expect(
      sources.map(({ id, lastPostExternalId }) => [id, lastPostExternalId]),
    ).toEqual([
      ['feed', null],
      ['followed', null],
      ['fresh', 'video-latest'],
      ['own', 'video-latest'],
    ]);
  });
});
