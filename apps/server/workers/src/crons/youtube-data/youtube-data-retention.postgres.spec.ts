import { randomUUID } from 'node:crypto';
import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import {
  dateYoutubeDeletion,
  keepReauthorizedYoutubeData,
  scheduleYoutubeDataDeletion,
} from '@api/collections/credentials/utils/youtube-data-deletion-schedule.util';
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
  'BreakoutBaselineReceipt',
  'BreakoutResponse',
  'ContentLearningBaseline',
  'ContentLearningCheckpoint',
  'ContentLearningReward',
  'ContentPerformance',
  'Credential',
  'ListeningEvidence',
  'NotificationEvent',
  'OutlierBaselineSnapshot',
  'OutlierPostPerformance',
  'Post',
  'PostAnalytics',
  'PostExposureObservation',
  'SocialConversation',
  'SocialMessage',
  'SocialMessageAnalytics',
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

describe.skipIf(!connection)('YouTube data retention (PostgreSQL)', () => {
  const schema = `youtube_retention_${randomUUID().replaceAll('-', '')}`;
  const now = new Date('2026-12-31T12:00:00.000Z');
  const inDays = (days: number) =>
    new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const organizationId = 'org-1';
  const brandId = 'brand-1';
  const dispatch = vi.fn();
  const fetchMock = vi.fn();
  const logError = vi.fn();
  const deleteStoredObject = vi.fn();
  const settings = { isConfigured: true };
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
    vi.spyOn(EncryptionUtil, 'encrypt').mockImplementation((value) => value);
    vi.stubGlobal('fetch', fetchMock);
    service = new YoutubeDataRetentionService(
      prisma as never,
      { dispatch } as never,
      { error: logError, log: vi.fn(), warn: vi.fn() } as never,
      {
        get: () => (settings.isConfigured ? 'configured' : undefined),
      } as never,
      { deleteStoredObject } as never,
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
    logError.mockReset();
    await prisma.notificationEvent.deleteMany({});
    deleteStoredObject.mockReset();
    settings.isConfigured = true;
    google({});
    await prisma.user.deleteMany({});
    await prisma.user.create({
      data: {
        email: 'operator@example.test',
        handle: 'operator',
        id: 'operator-1',
        platformRole: 'SUPERADMIN',
      } as never,
    });
    await prisma.outlierPostPerformance.deleteMany({});
    await prisma.outlierBaselineSnapshot.deleteMany({});
    await prisma.contentLearningBaseline.deleteMany({});
    await prisma.credential.deleteMany({});
    await prisma.post.deleteMany({});
    await prisma.postAnalytics.deleteMany({});
    await prisma.socialSource.deleteMany({});
    await prisma.listeningEvidence.deleteMany({});
    await prisma.sourcePost.deleteMany({});
    await prisma.socialConversation.deleteMany({});
    await prisma.socialMessage.deleteMany({});
    await prisma.sourcePostNativeAction.deleteMany({});
  });

  /** What Google answers, by token; anything else is accepted. */
  function google(answers: Record<string, 'down' | 'removed' | 'refused'>) {
    fetchMock.mockReset();
    fetchMock.mockImplementation(
      async (url: string, init: { body: URLSearchParams }) => {
        const token =
          init.body.get('token') ?? init.body.get('refresh_token') ?? '';
        const answer = answers[token] ?? answers['*'];
        if (answer === 'down') return new Response('{}', { status: 503 });
        if (answer === 'refused')
          return new Response('{"error":"invalid_client"}', { status: 401 });
        if (answer === 'removed')
          return new Response(
            url.endsWith('/revoke')
              ? '{"error":"invalid_token"}'
              : '{"error":"invalid_grant"}',
            { status: 400 },
          );
        return new Response('{"access_token":"fresh"}', { status: 200 });
      },
    );
  }

  const revokedTokens = () =>
    fetchMock.mock.calls
      .filter(([url]) => String(url).endsWith('/revoke'))
      .map(([, init]) => init.body.get('token'));

  const alertKeys = () =>
    dispatch.mock.calls.map(([call]) => String(call.deduplicationKey));

  const credential = (id: string) =>
    prisma.credential.findUniqueOrThrow({ where: { id } });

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
        userId: 'user-1',
        ...data,
      } as never,
    });

  /** What removing a credential leaves behind. */
  const disconnect = async (id: string) => {
    const channel = await prisma.credential.update({
      data: { isConnected: false, isDeleted: true },
      where: { id },
    });
    await dateYoutubeDeletion(prisma, channel, inDays(6));
  };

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

  describe('a disconnect in Genfeed', () => {
    it('is revoked by the next sweep, a day inside the limit', async () => {
      await seedCredential('credential-1');

      await disconnect('credential-1');
      await service.sweep(now);

      expect(revokedTokens()).toEqual(['refresh-credential-1']);
      expect(await credential('credential-1')).toMatchObject({
        dataDeletionDueAt: inDays(6),
        refreshToken: null,
      });
    });

    it('is revoked by a later sweep when Google cannot be told', async () => {
      await seedCredential('credential-1');
      google({ '*': 'down' });

      await disconnect('credential-1');
      await service.sweep(inDays(0.5));
      expect(await credential('credential-1')).toMatchObject({
        refreshToken: 'refresh-credential-1',
      });

      google({});
      await service.sweep(inDays(1));
      expect(revokedTokens()).toEqual(['refresh-credential-1']);
      expect(await credential('credential-1')).toMatchObject({
        dataDeletionDueAt: inDays(6),
        refreshToken: null,
      });
    });

    it('does not push back the date of an earlier disconnect in the brand', async () => {
      await seedCredential('credential-1', {
        dataDeletionDueAt: inDays(1),
        isConnected: false,
        isDeleted: true,
        refreshToken: null,
      });
      await seedCredential('credential-2', { userId: 'user-2' });

      await disconnect('credential-2');

      expect(await dueDate('credential-1')).toEqual(inDays(1));
      expect(await dueDate('credential-2')).toEqual(inDays(6));
    });
  });

  describe('sweeps that are late, missed or failing', () => {
    const seedDisconnected = async () => {
      await seedCredential('credential-1');
      await disconnect('credential-1');
      await seedChannelData('credential-1');
    };

    it('keeps the data until the date, then deletes it on the next sweep', async () => {
      await seedDisconnected();

      await service.sweep(inDays(5.99));
      expect(await prisma.postAnalytics.count()).toBe(1);

      await service.sweep(inDays(6.01));
      expect(await prisma.postAnalytics.count()).toBe(0);
    });

    it('is inside seven days when most of the sweeps after it were missed', async () => {
      await seedDisconnected();

      await service.sweep(inDays(6.9));

      expect(await prisma.postAnalytics.count()).toBe(0);
    });

    it('tries a failed deletion again and escalates before the limit', async () => {
      await seedDisconnected();
      await prisma.credential.update({
        data: {
          externalAvatar: '/local/ingredients/social-avatars/credential-1-9',
        },
        where: { id: 'credential-1' },
      });
      deleteStoredObject.mockRejectedValue(new Error('storage is down'));

      await service.sweep(inDays(6));
      expect(await prisma.postAnalytics.count()).toBe(1);
      expect(await dueDate('credential-1')).toEqual(inDays(6));
      expect(alertKeys()).toEqual([
        'youtube-deletion-failed/credential-1/2027-01-06',
      ]);

      await service.sweep(inDays(6.25));
      expect(alertKeys()).toContain('youtube-deletion-overdue/2027-01-06');

      deleteStoredObject.mockResolvedValue(undefined);
      await service.sweep(inDays(6.3));
      expect(await prisma.postAnalytics.count()).toBe(0);
    });
  });

  describe('access removed at Google', () => {
    const acceptedAt = (days: number) =>
      new Date(inDays(days).getTime() + 60 * 60 * 1000);

    it('gives 25 days to reconnect when the removal was found within days', async () => {
      await seedCredential('credential-1', {
        accessTokenExpiry: acceptedAt(-1),
        isConnected: false,
      });
      google({ '*': 'removed' });

      await service.checkConnections(now);

      expect(await dueDate('credential-1')).toEqual(inDays(25));
    });

    it('counts from the last accepted token, not from a late check', async () => {
      await seedCredential('credential-1', {
        accessTokenExpiry: acceptedAt(-24),
        isConnected: false,
      });
      google({ '*': 'removed' });

      await service.checkConnections(now);

      expect(await dueDate('credential-1')).toEqual(inDays(4));
    });

    it('deletes within a day when the removal may already be a month old', async () => {
      await seedCredential('credential-1', {
        accessTokenExpiry: acceptedAt(-40),
        isConnected: false,
      });
      await seedChannelData('credential-1');
      google({ '*': 'removed' });

      await service.sweep(now);
      expect(await dueDate('credential-1')).toEqual(inDays(1));

      await service.sweep(inDays(1));
      expect(await prisma.postAnalytics.count()).toBe(0);
    });

    it('finds the removal on a connected channel nobody has used', async () => {
      await seedCredential('credential-1', {
        accessTokenExpiry: acceptedAt(-2),
      });
      google({ '*': 'removed' });

      await service.sweep(now);

      expect(await credential('credential-1')).toMatchObject({
        dataDeletionDueAt: inDays(25),
        isConnected: false,
      });
    });

    it('records that an idle channel is still allowed and asks once a day', async () => {
      await seedCredential('credential-1', {
        accessTokenExpiry: acceptedAt(-2),
      });

      await service.sweep(now);
      await service.sweep(inDays(0.5));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await credential('credential-1')).toMatchObject({
        accessToken: 'fresh',
        accessTokenExpiry: acceptedAt(0),
        dataDeletionDueAt: null,
        isConnected: true,
      });
    });

    it('logs a channel Google still accepts once, not on every sweep', async () => {
      // What the recorder stores for the email, which is sent once per key.
      dispatch.mockImplementation(async ({ deduplicationKey, source }) => {
        await prisma.notificationEvent.create({
          data: {
            deduplicationKey,
            eventKey: 'message.email.send_email',
            occurredAt: now,
            payload: {},
            sourceId: source.id,
            sourceType: source.type,
          },
        });
      });
      await seedCredential('credential-1', { isConnected: false });
      await service.sweep(now);
      await service.sweep(inDays(0.01));
      expect(logError).toHaveBeenCalledTimes(1);

      await seedCredential('credential-2', { isConnected: false });
      await service.sweep(inDays(0.02));
      expect(
        logError.mock.calls.map(([, details]) => details.deduplicationKey),
      ).toEqual([
        'youtube-connection-check-failed/credential-1',
        'youtube-connection-check-failed/credential-2',
      ]);
    });

    it('logs again while the alert could not be sent', async () => {
      dispatch.mockRejectedValue(new Error('outbox down'));
      await seedCredential('credential-1', { isConnected: false });
      await service.sweep(now);
      logError.mockClear();
      await service.sweep(inDays(0.01));

      expect(logError).toHaveBeenCalledWith(
        'A YouTube channel is disconnected for an unknown reason',
        expect.anything(),
      );
    });

    it('dates nothing without a refresh token to ask Google with', async () => {
      await seedCredential('credential-1', {
        isConnected: false,
        refreshToken: null,
      });

      await service.sweep(now);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(await dueDate('credential-1')).toBeNull();
    });

    it('dates nothing when the Google client is not configured', async () => {
      await seedCredential('credential-1', { isConnected: false });
      google({ '*': 'removed' });
      settings.isConfigured = false;

      await service.sweep(now);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(await dueDate('credential-1')).toBeNull();
    });

    it.each(['down', 'refused'] as const)(
      'deletes nothing when Google is %s, and escalates before 30 days',
      async (answer) => {
        await seedCredential('credential-1', {
          accessTokenExpiry: acceptedAt(-2),
        });
        google({ '*': answer });

        await service.sweep(now);
        expect(alertKeys()).toEqual([]);

        await service.sweep(inDays(20));
        expect(alertKeys()).toEqual([
          'youtube-access-unconfirmed/credential-1/2027-01-20',
        ]);
        expect(await dueDate('credential-1')).toBeNull();
      },
    );
  });

  it('does not revoke while the channel is connected somewhere else', async () => {
    await seedCredential('credential-1');
    await seedCredential('credential-2', {
      brandId: 'brand-2',
      organizationId: 'org-2',
    });

    await disconnect('credential-1');
    await service.sweep(now);

    expect(revokedTokens()).toEqual([]);
    expect(await dueDate('credential-1')).toEqual(inDays(6));
    expect(await dueDate('credential-2')).toBeNull();
  });

  describe('a reconnect', () => {
    const reconnect = (
      data: Partial<Parameters<typeof keepReauthorizedYoutubeData>[1]> = {},
    ) =>
      keepReauthorizedYoutubeData(prisma as never, {
        brandId,
        externalId: 'channel-1',
        id: 'credential-2',
        organizationId,
        userId: 'user-1',
        ...data,
      });

    beforeEach(async () => {
      await seedCredential('credential-1', {
        dataDeletionDueAt: now,
        isConnected: false,
        isDeleted: true,
        refreshToken: null,
      });
      await seedChannelData('credential-1');
    });

    it('by the same person, in the same brand, keeps the data', async () => {
      await reconnect();
      await service.deleteDueData(now);

      expect(
        await prisma.socialMessage.count({ where: { isDeleted: false } }),
      ).toBe(1);
      expect(await dueDate('credential-1')).toBeNull();
    });

    it.each([
      ['another person', { userId: 'user-2' }],
      ['a person nobody recorded', { userId: null }],
      ['another brand', { brandId: 'brand-2' }],
      ['another organization', { organizationId: 'org-2' }],
      ['another channel', { externalId: 'channel-2' }],
    ])('by %s does not save it', async (_name, data) => {
      await reconnect(data);
      await seedCredential('credential-2', data);
      await service.deleteDueData(now);

      expect(
        await prisma.socialMessage.count({ where: { isDeleted: false } }),
      ).toBe(0);
      expect(await credential('credential-2')).toMatchObject({
        isConnected: true,
      });
    });
  });

  it('revokes and deletes the channels of a deleted brand only', async () => {
    await seedCredential('credential-1');
    await seedChannelData('credential-1');
    await seedCredential('credential-2', {
      brandId: 'brand-2',
      externalId: 'channel-2',
    });

    await scheduleYoutubeDataDeletion(
      prisma as never,
      { brandId, organizationId },
      now,
    );
    await service.sweep(now);

    expect(revokedTokens()).toEqual(['refresh-credential-1']);
    expect(await dueDate('credential-1')).toEqual(inDays(6));
    expect(await dueDate('credential-2')).toBeNull();

    await service.sweep(inDays(6));
    expect(await prisma.postAnalytics.count()).toBe(0);
  });

  it('brings a later date forward when the brand is deleted, and keeps an earlier one', async () => {
    await seedCredential('credential-1', { dataDeletionDueAt: inDays(25) });
    await seedCredential('credential-2', {
      dataDeletionDueAt: inDays(1),
      externalId: 'channel-2',
    });

    await scheduleYoutubeDataDeletion(
      prisma as never,
      { brandId, organizationId },
      now,
    );

    expect(await dueDate('credential-1')).toEqual(inDays(6));
    expect(await dueDate('credential-2')).toEqual(inDays(1));
  });

  it('deletes what YouTube gave, the picture and what was calculated, and keeps what was sent from Genfeed', async () => {
    await seedCredential('credential-1', {
      dataDeletionDueAt: now,
      externalAvatar:
        'https://cdn.example.test/ingredients/social-avatars/credential-1-9',
      isConnected: false,
      isDeleted: true,
      refreshToken: null,
    });
    await seedChannelData('credential-1');
    const derived = {
      brandId,
      organizationId,
      platform: 'youtube',
      contentType: 'video',
      accountType: 'owned',
    };
    for (const accountId of ['credential-1', 'credential-of-instagram']) {
      await prisma.outlierBaselineSnapshot.create({
        data: {
          ...derived,
          accountId,
          breakoutThreshold: 5,
          computedAt: now,
          exclusions: {},
          id: `snapshot-${accountId}`,
          idempotencyKey: accountId,
          inputFingerprint: accountId,
          maturityMs: 1,
          medianViews: 100,
          minimumSampleSize: 5,
          outlierThreshold: 2,
          sampleSize: 9,
          status: 'ready',
          unknownEligibility: {},
          windowSize: 20,
        },
      });
    }
    await prisma.contentLearningBaseline.create({
      data: {
        brandId,
        configVersion: 'v1',
        count: 3,
        credentialId: 'credential-1',
        cutoff: now,
        fingerprint: 'baseline-1',
        id: 'baseline-1',
        medianExposure: 500,
        organizationId,
        samples: [500],
        scopeKey: 'scope',
        validity: 'valid',
      } as never,
    });

    await prisma.listeningEvidence.create({
      data: {
        brandId,
        eventType: 'post',
        externalId: 'video-0',
        freshnessExpiresAt: now,
        id: 'evidence-1',
        occurredAt: now,
        organizationId,
        platform: 'youtube',
        sourcePostId: 'source-post-1',
        topicId: 'topic-1',
        topicSourceId: 'topic-source-1',
      },
    });

    const reply = {
      body: 'Thanks for watching',
      brandId,
      conversationId: 'conversation-1',
      credentialId: 'credential-1',
      direction: 'outbound',
      organizationId,
      parentMessageId: 'message-1',
      platform: 'youtube',
      status: 'sent',
    };
    for (const [id, origin] of [
      ['sent-from-inbox', 'INBOX'],
      ['sent-from-extension', 'EXTENSION'],
      ['sent-before-origins', null],
      ['written-on-youtube', 'NATIVE'],
      ['read-by-sync', 'SYNC'],
    ] as const) {
      await prisma.socialMessage.create({
        data: {
          ...reply,
          externalMessageId: `comment-${id}`,
          id,
          origin,
          sourceUrl: `https://youtube.com/watch?v=video-1&lc=${id}`,
        } as never,
      });
    }
    const like = {
      action: 'like',
      brandId,
      credentialId: 'credential-1',
      id: 'like-1',
      messageId: 'message-1',
      status: 'completed',
    };
    await prisma.sourcePostNativeAction.create({
      data: {
        ...like,
        idempotencyKey: 'like-1',
        organizationId,
        requestHash: 'hash',
        userId: 'user-1',
      } as never,
    });
    await prisma.socialConversation.create({
      data: {
        brandId,
        credentialId: 'credential-1',
        id: 'conversation-without-reply',
        organizationId,
        participantName: 'A viewer',
        platform: 'youtube',
      } as never,
    });

    await service.deleteDueData(now);

    expect(await prisma.listeningEvidence.findFirst()).toMatchObject({
      externalId: 'deleted:evidence-1',
      isDeleted: true,
    });
    expect(deleteStoredObject).toHaveBeenCalledExactlyOnceWith(
      'ingredients/social-avatars/credential-1-9',
    );
    expect(
      (await prisma.outlierBaselineSnapshot.findMany()).map(({ id }) => id),
    ).toEqual(['snapshot-credential-of-instagram']);
    expect(await prisma.contentLearningBaseline.findFirst()).toMatchObject({
      isDeleted: true,
      medianExposure: 0,
      samples: [],
    });
    expect(await prisma.postAnalytics.count()).toBe(0);
    const messages = await prisma.socialMessage.findMany({
      orderBy: { id: 'asc' },
    });
    expect(
      messages.filter(({ isDeleted }) => !isDeleted).map(({ id }) => id),
    ).toEqual([
      'sent-before-origins',
      'sent-from-extension',
      'sent-from-inbox',
    ]);
    for (const message of messages) {
      expect(message).toMatchObject(
        message.isDeleted
          ? { body: '', externalMessageId: null, sourceUrl: null }
          : {
              ...reply,
              externalMessageId: `comment-${message.id}`,
              sourceUrl: `https://youtube.com/watch?v=video-1&lc=${message.id}`,
            },
      );
    }
    expect(await prisma.sourcePostNativeAction.findFirst()).toMatchObject(like);
    expect(
      await prisma.socialConversation.findMany({ orderBy: { id: 'asc' } }),
    ).toMatchObject([
      {
        externalConversationId: null,
        id: 'conversation-1',
        isDeleted: false,
      },
      {
        id: 'conversation-without-reply',
        isDeleted: true,
        participantName: null,
      },
    ]);
    expect(
      await prisma.sourcePost.findUnique({ where: { id: 'source-post-1' } }),
    ).toMatchObject({ isDeleted: true, text: null });
    expect(
      await prisma.post.findUnique({ where: { id: 'post-1' } }),
    ).toMatchObject({
      description: 'Written in Genfeed',
      externalId: 'video-1',
      isAnalyticsEnabled: false,
      url: 'https://youtube.com/watch?v=video-1',
    });
    expect(await credential('credential-1')).toMatchObject({
      dataDeletionDueAt: null,
      externalAvatar: null,
      externalHandle: null,
      externalId: null,
    });
  });
});
