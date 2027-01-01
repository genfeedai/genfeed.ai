import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { YoutubeDataRetentionModule } from '@api/collections/credentials/youtube-data-retention.module';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2027-01-06T12:00:00.000Z');
const AVATAR_KEY = 'ingredients/social-avatars/channel.jpg';

/** A channel past its deletion date, and one of the same brand that stays. */
function createWorld(
  deleteFile: () => void = () => undefined,
  setting?: string,
) {
  const post = {
    from: 'postId',
    table: 'post',
    to: 'id',
  };
  const tables = createInMemoryTables({
    relations: {
      contentPerformance: { post },
      listeningEvidence: {
        sourcePost: { from: 'sourcePostId', table: 'sourcePost', to: 'id' },
      },
      postAnalytics: { post },
      socialConversation: {
        messages: { from: 'id', table: 'socialMessage', to: 'conversationId' },
        sourcePost: { from: 'sourcePostId', table: 'sourcePost', to: 'id' },
      },
      socialMessage: {
        conversation: {
          from: 'conversationId',
          table: 'socialConversation',
          to: 'id',
        },
        sourcePost: { from: 'sourcePostId', table: 'sourcePost', to: 'id' },
      },
      socialMessageAnalytics: {
        socialMessage: {
          from: 'socialMessageId',
          table: 'socialMessage',
          to: 'id',
        },
      },
    },
  });
  for (const [id, dataDeletionDueAt] of [
    ['due', new Date('2027-01-06T11:59:00.000Z')],
    ['kept', null],
  ] as const) {
    tables.insert('credential', {
      brandId: 'brand-1',
      dataDeletionDueAt,
      externalAvatar: `https://cdn.example.com/${AVATAR_KEY}`,
      externalId: `channel-${id}`,
      id,
      isConnected: dataDeletionDueAt === null,
      organizationId: 'org-1',
      platform: 'YOUTUBE',
    });
    tables.insert('outlierBaselineSnapshot', {
      accountId: id,
      id: `baseline-${id}`,
      organizationId: 'org-1',
    });
  }
  const deletedFiles: string[] = [];
  const files: Partial<FilesClientService> = {
    deleteStoredObject: async (key: string) => {
      deleteFile();
      deletedFiles.push(key);
    },
  };
  const service = new YoutubeDataRetentionService(
    asPrismaService(
      createInMemoryPrisma(tables, { onQuery: guardTenant }) as object,
    ),
    {
      dispatch: vi.fn(),
    } as Partial<ActivityRecorderService> as ActivityRecorderService,
    createMockLogger(),
    { get: () => setting } as Partial<ConfigService> as ConfigService,
    files as FilesClientService,
  );
  const channel = (id: string) =>
    tables.table('credential').find((row) => row.id === id);
  const baselines = () =>
    tables.table('outlierBaselineSnapshot').map((row) => row.id);
  return { baselines, channel, deletedFiles, service, tables };
}

describe('YoutubeDataRetentionService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Twelve channels, each with its own token; the last one is healthy. */
  function seedTokens(
    { tables }: ReturnType<typeof createWorld>,
    data: Record<string, unknown>,
  ) {
    const ids = Array.from({ length: 12 }, (_, index) => `waiting-${index}`);
    for (const [index, id] of ids.entries())
      tables.insert('credential', {
        accessToken: null,
        brandId: 'brand-1',
        dataDeletionDueAt: null,
        externalId: id,
        id,
        isConnected: false,
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'YOUTUBE',
        refreshToken: id,
        createdAt: NOW,
        updatedAt: new Date(NOW.getTime() + index),
        ...data,
      });
    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => {
      if (value !== 'waiting-11') throw new Error('unreadable token');
      return value;
    });
  }

  it('revokes a channel behind ten whose token cannot be read', async () => {
    const world = createWorld();
    const dataDeletionDueAt = new Date('2027-01-12T12:00:00.000Z');
    seedTokens(world, { dataDeletionDueAt });
    vi.stubGlobal('fetch', async () => new Response('{}'));

    await world.service.revokeWaiting(NOW);

    expect(world.channel('waiting-0')?.refreshToken).toBe('waiting-0');
    expect(world.channel('waiting-11')?.refreshToken).toBeNull();
  });

  it('asks Google about a channel behind ten whose token cannot be read', async () => {
    const world = createWorld(undefined, 'configured');
    seedTokens(world, {});
    vi.stubGlobal(
      'fetch',
      async () => new Response('{"error":"invalid_grant"}', { status: 400 }),
    );

    await world.service.checkConnections(NOW);

    expect(world.channel('waiting-0')?.dataDeletionDueAt).toBeNull();
    expect(world.channel('waiting-11')?.dataDeletionDueAt).toEqual(
      new Date('2027-01-31T12:00:00.000Z'),
    );
  });

  it('stops asking while Google is down', async () => {
    const world = createWorld();
    seedTokens(world, { dataDeletionDueAt: NOW });
    vi.mocked(EncryptionUtil.decrypt).mockImplementation((value) => value);
    const google = vi.fn(async () => new Response('{}', { status: 503 }));
    vi.stubGlobal('fetch', google);

    await world.service.revokeWaiting(NOW);

    expect(google).toHaveBeenCalledTimes(10);
  });

  it('does not revoke a channel that reconnected during the sweep', async () => {
    const world = createWorld();
    seedTokens(world, { dataDeletionDueAt: NOW });
    vi.mocked(EncryptionUtil.decrypt).mockImplementation((value) => value);
    const revoked: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      revoked.push((init.body as URLSearchParams).get('token'));
      const next = world.channel('waiting-1');
      if (next)
        Object.assign(next, {
          dataDeletionDueAt: null,
          isConnected: true,
          refreshToken: 'fresh',
        });
      return new Response('{}');
    });

    await world.service.revokeWaiting(NOW);

    expect(revoked).toContain('waiting-0');
    expect(revoked).not.toContain('waiting-1');
    expect(world.channel('waiting-1')).toMatchObject({
      isConnected: true,
      refreshToken: 'fresh',
    });
  });

  it('deletes the baselines and mirrored picture of a channel past its date only', async () => {
    const { baselines, channel, deletedFiles, service } = createWorld();

    await service.deleteDueData(NOW);

    expect(baselines()).toEqual(['baseline-kept']);
    expect(deletedFiles).toEqual([AVATAR_KEY]);
    expect(channel('due')).toMatchObject({
      dataDeletionDueAt: null,
      externalAvatar: null,
      externalId: null,
      isDeleted: true,
    });
    expect(channel('kept')).toMatchObject({
      externalId: 'channel-kept',
      isConnected: true,
    });
  });

  it('removes the video id from the listening evidence of a deleted channel only', async () => {
    const { service, tables } = createWorld();
    for (const id of ['due', 'kept']) {
      tables.insert('socialSource', {
        credentialId: id,
        id: `source-${id}`,
        organizationId: 'org-1',
      });
      tables.insert('sourcePost', {
        id: `post-${id}`,
        organizationId: 'org-1',
        sourceId: `source-${id}`,
      });
      tables.insert('listeningEvidence', {
        contentExcerpt: 'A comment',
        externalId: `video-${id}`,
        id: `evidence-${id}`,
        isDeleted: false,
        organizationId: 'org-1',
        sourcePostId: `post-${id}`,
      });
    }

    await service.deleteDueData(NOW);

    expect(tables.table('listeningEvidence')).toMatchObject([
      {
        contentExcerpt: null,
        externalId: 'deleted:evidence-due',
        isDeleted: true,
      },
      {
        contentExcerpt: 'A comment',
        externalId: 'video-kept',
        isDeleted: false,
      },
    ]);
  });

  it('keeps the link of what was sent from Genfeed and stops reading its numbers', async () => {
    const { service, tables } = createWorld();
    const sent = {
      externalId: 'video-1',
      externalShortcode: 'video-1',
      url: 'https://youtube.com/watch?v=video-1',
    };
    tables.insert('post', {
      ...sent,
      analyticsCollectionState: 'ready',
      credentialId: 'due',
      id: 'post-1',
      isAnalyticsEnabled: true,
      organizationId: 'org-1',
      platform: 'youtube',
    });
    tables.insert('socialConversation', {
      credentialId: 'due',
      id: 'thread-1',
      isDeleted: false,
      organizationId: 'org-1',
      participantName: 'A viewer',
    });
    for (const [id, direction, origin] of [
      ['comment', 'inbound', 'SYNC'],
      ['reply', 'outbound', 'INBOX'],
    ])
      tables.insert('socialMessage', {
        body: id,
        conversationId: 'thread-1',
        credentialId: 'due',
        direction,
        externalMessageId: `youtube-${id}`,
        id,
        isDeleted: false,
        organizationId: 'org-1',
        origin,
      });

    await service.deleteDueData(NOW);

    expect(tables.table('post')).toMatchObject([
      {
        ...sent,
        analyticsCollectionState: 'unavailable',
        isAnalyticsEnabled: false,
      },
    ]);
    expect(tables.table('socialMessage')).toMatchObject([
      { body: '', externalMessageId: null, isDeleted: true },
      { body: 'reply', externalMessageId: 'youtube-reply', isDeleted: false },
    ]);
    expect(tables.table('socialConversation')).toMatchObject([
      { isDeleted: false, participantName: null },
    ]);
  });

  it('keeps the date and the rows when the picture cannot be deleted', async () => {
    const { baselines, channel, service } = createWorld(() => {
      throw new Error('storage is down');
    });

    await service.deleteDueData(NOW);

    expect(baselines()).toEqual(['baseline-due', 'baseline-kept']);
    expect(channel('due')).toMatchObject({
      dataDeletionDueAt: new Date('2027-01-06T11:59:00.000Z'),
      externalId: 'channel-due',
    });
  });

  it('gets the files client from its module', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, YoutubeDataRetentionModule),
    ).toContain(FilesClientModule);
  });
});
