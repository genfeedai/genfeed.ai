import { YoutubeDataRetentionService } from '@api/collections/credentials/services/youtube-data-retention.service';
import { YoutubeDataRetentionModule } from '@api/collections/credentials/youtube-data-retention.module';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { FilesClientModule } from '@api/services/files-microservice/client/files-client.module';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2027-01-06T12:00:00.000Z');
const AVATAR_KEY = 'ingredients/social-avatars/channel.jpg';

/** A channel past its deletion date, and one of the same brand that stays. */
function createWorld(deleteFile: () => void = () => undefined) {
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
    asPrismaService(createInMemoryPrisma(tables) as object),
    {
      dispatch: vi.fn(),
    } as Partial<ActivityRecorderService> as ActivityRecorderService,
    createMockLogger(),
    { get: () => undefined } as Partial<ConfigService> as ConfigService,
    files as FilesClientService,
  );
  const channel = (id: string) =>
    tables.table('credential').find((row) => row.id === id);
  const baselines = () =>
    tables.table('outlierBaselineSnapshot').map((row) => row.id);
  return { baselines, channel, deletedFiles, service };
}

describe('YoutubeDataRetentionService', () => {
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
