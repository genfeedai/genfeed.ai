import { randomUUID } from 'node:crypto';
import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { PrismaClient } from '@genfeedai/prisma';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { PrismaPg } from '@prisma/adapter-pg';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

const TABLES = [
  'AccountAnalyticsSnapshot',
  'BotActivity',
  'ContentPerformance',
  'Credential',
  'Post',
  'PostAnalytics',
  'PostExposureObservation',
  'SocialConversation',
  'SocialMessage',
  'SocialMessageAnalytics',
  'SocialSource',
  'SourcePost',
  'SourcePostNativeAction',
  'User',
];

describe.skipIf(!connection)('YouTube data retention (PostgreSQL)', () => {
  const schema = `youtube_retention_${randomUUID().replaceAll('-', '')}`;
  const now = new Date('2026-12-31T12:00:00.000Z');
  const inDays = (days: number) =>
    new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const organizationId = 'org-1';
  const brandId = 'brand-1';
  const dispatch = vi.fn();
  const fetchMock = vi.fn();
  let pool: Pool;
  let prisma: PrismaClient;
  let service: YoutubeDataRetentionService;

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
    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => value);
    vi.stubGlobal('fetch', fetchMock);
    service = new YoutubeDataRetentionService(
      prisma as never,
      { dispatch } as never,
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      { get: () => 'configured' } as never,
    );
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await prisma?.$disconnect();
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await pool?.end();
  });

  beforeEach(async () => {
    dispatch.mockReset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    await prisma.credential.deleteMany({});
    await prisma.post.deleteMany({});
    await prisma.postAnalytics.deleteMany({});
    await prisma.socialSource.deleteMany({});
    await prisma.sourcePost.deleteMany({});
    await prisma.socialConversation.deleteMany({});
    await prisma.socialMessage.deleteMany({});
  });

  const seedCredential = (id: string, data: Record<string, unknown> = {}) =>
    prisma.credential.create({
      data: {
        brandId,
        externalHandle: '@channel',
        externalId: 'channel-1',
        id,
        isConnected: true,
        organizationId,
        platform: 'YOUTUBE',
        refreshToken: `refresh-${id}`,
        ...data,
      } as never,
    });

  const seedChannelData = async (credentialId: string) => {
    await prisma.post.create({
      data: {
        brandId,
        credentialId,
        description: 'Written in Genfeed',
        externalId: 'video-1',
        id: 'post-1',
        label: 'Launch',
        organizationId,
        platform: 'youtube',
        url: 'https://youtube.com/watch?v=video-1',
        userId: 'user-1',
      } as never,
    });
    await prisma.postAnalytics.create({
      data: {
        brandId,
        credentialId,
        date: now,
        id: 'analytics-1',
        organizationId,
        platform: 'YOUTUBE',
        postId: 'post-1',
        userId: 'user-1',
      } as never,
    });
    await prisma.socialSource.create({
      data: {
        brandId,
        credentialId,
        handle: '@channel',
        id: 'source-1',
        organizationId,
        platform: 'youtube',
        userId: 'user-1',
      } as never,
    });
    await prisma.sourcePost.create({
      data: {
        brandId,
        contentType: 'video',
        externalId: 'video-0',
        id: 'source-post-1',
        organizationId,
        platform: 'youtube',
        sourceId: 'source-1',
        text: 'An older video',
      } as never,
    });
    await prisma.socialConversation.create({
      data: {
        brandId,
        credentialId,
        externalConversationId: 'thread-1',
        id: 'conversation-1',
        organizationId,
        platform: 'youtube',
      } as never,
    });
    await prisma.socialMessage.create({
      data: {
        brandId,
        conversationId: 'conversation-1',
        credentialId,
        externalMessageId: 'comment-1',
        body: 'Great video',
        direction: 'inbound',
        id: 'message-1',
        organizationId,
        platform: 'youtube',
      } as never,
    });
  };

  const dueDate = async (id: string) =>
    (await prisma.credential.findUnique({ where: { id } }))?.dataDeletionDueAt;

  it('revokes at once and dates the deletion on day 6', async () => {
    await seedCredential('credential-1');

    await service.prepareDisconnect({ credentialId: 'credential-1' }, now);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://oauth2.googleapis.com/revoke',
    );
    expect(await dueDate('credential-1')).toEqual(inDays(6));
  });

  it('keeps the grant while the channel is connected elsewhere', async () => {
    await seedCredential('credential-1');
    await seedCredential('credential-2', { brandId: 'brand-2' });

    await service.prepareDisconnect({ credentialId: 'credential-1' }, now);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await dueDate('credential-2')).toBeNull();
  });

  it('changes nothing and alerts when Google cannot be told', async () => {
    await seedCredential('credential-1');
    fetchMock.mockResolvedValue(new Response('{}', { status: 500 }));
    await prisma.user.deleteMany({});

    await expect(
      service.prepareDisconnect({ credentialId: 'credential-1' }, now),
    ).rejects.toThrow('Try again');
    expect(await dueDate('credential-1')).toBeNull();
  });

  it('deletes what YouTube gave on the due date and keeps the written post', async () => {
    await seedCredential('credential-1', {
      dataDeletionDueAt: now,
      isConnected: false,
      isDeleted: true,
    });
    await seedChannelData('credential-1');

    await service.deleteDueData(now);

    expect(await prisma.postAnalytics.count()).toBe(0);
    expect(await prisma.socialMessage.count()).toBe(0);
    expect(await prisma.socialConversation.count()).toBe(0);
    expect(
      await prisma.sourcePost.findUnique({ where: { id: 'source-post-1' } }),
    ).toMatchObject({ isDeleted: true, text: null });
    expect(
      await prisma.post.findUnique({ where: { id: 'post-1' } }),
    ).toMatchObject({
      description: 'Written in Genfeed',
      externalId: null,
      url: null,
    });
    expect(
      await prisma.credential.findUnique({ where: { id: 'credential-1' } }),
    ).toMatchObject({
      dataDeletionDueAt: null,
      externalHandle: null,
      externalId: null,
    });
  });

  it('cancels the deletion when the channel was reconnected', async () => {
    await seedCredential('credential-1', {
      dataDeletionDueAt: now,
      isConnected: false,
      isDeleted: true,
    });
    await seedChannelData('credential-1');
    await seedCredential('credential-2');

    await service.deleteDueData(now);

    expect(await prisma.socialMessage.count()).toBe(1);
    expect(await dueDate('credential-1')).toBeNull();
  });

  it('dates the deletion when Google says access was removed', async () => {
    await seedCredential('credential-1', { isConnected: false });
    fetchMock.mockResolvedValue(
      new Response('{"error":"invalid_grant"}', { status: 400 }),
    );

    await service.checkLostConnections(now);

    expect(await dueDate('credential-1')).toEqual(inDays(25));
  });

  it('deletes nothing when the check itself fails', async () => {
    await seedCredential('credential-1', { isConnected: false });
    fetchMock.mockResolvedValue(
      new Response('{"error":"invalid_client"}', { status: 401 }),
    );

    await service.checkLostConnections(now);

    expect(await dueDate('credential-1')).toBeNull();
  });
});
