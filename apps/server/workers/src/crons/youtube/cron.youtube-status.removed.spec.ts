import { PostAnalyticsCollectionStateService } from '@api/analytics/services/post-analytics-collection-state.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import { TargetExecutionState } from '@genfeedai/contracts';
import { CronYoutubeStatusService } from '@workers/crons/youtube/cron.youtube-status.service';
import { YOUTUBE_MAINTENANCE_ACTION_IDS } from '@workers/crons/youtube/youtube-maintenance-workflow-definition';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const FIRST_DAY = new Date('2026-12-01T01:00:00.000Z');
const NEXT_DAY = new Date('2026-12-02T01:00:00.000Z');

/** One private video on the second channel of a brand with two channels. */
function createWorld() {
  const tables = createInMemoryTables({});
  for (const id of ['first-channel', 'second-channel'])
    tables.insert('credential', {
      brandId: 'brand-1',
      externalId: id,
      id,
      isConnected: true,
      isDeleted: false,
      organizationId: 'org-1',
      platform: 'YOUTUBE',
    });
  tables.insert('post', {
    brandId: 'brand-1',
    credentialId: 'second-channel',
    externalId: 'video-1',
    id: 'post-1',
    isDeleted: false,
    missingFromPlatformSince: null,
    organizationId: 'org-1',
    platform: 'youtube',
    removedFromPlatformAt: null,
    targetExecutionState: TargetExecutionState.PUBLISHED,
    visibility: 'private',
  });
  const youtube = {
    isReadable: true,
    visibleTo: new Set<string | undefined>(['second-channel']),
  };
  const post = () => tables.table('post')[0];
  const prisma = createInMemoryPrisma(tables) as never;
  let reconcile: (request: unknown) => Promise<unknown> = async () => undefined;
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const service = new CronYoutubeStatusService(
    logger as never,
    {
      findOne: async () => ({ ...post() }),
      patch: async (_id: string, data: object) =>
        Object.assign(post() ?? {}, data),
    } as never,
    {
      // YouTube hides a private video from every channel but its own.
      getVideoStatus: async (
        _organizationId: string,
        _brandId: string,
        _videoId: string,
        credentialId?: string,
      ) => {
        if (!youtube.visibleTo.has(credentialId))
          throw new Error('Video not found or status not available');
        return { privacyStatus: 'private' };
      },
      isAccountReadable: async () => youtube.isReadable,
    } as never,
    {
      registerAction: (id: string, action: typeof reconcile) => {
        if (id === YOUTUBE_MAINTENANCE_ACTION_IDS.RECONCILE_STATUS)
          reconcile = action;
      },
      registerWorkflow: () => undefined,
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    prisma,
    new PostAnalyticsCollectionStateService(prisma),
  );
  service.onModuleInit();
  const checkAt = (at: Date) => {
    vi.setSystemTime(at);
    return reconcile({
      input: { request: { organizationId: 'org-1', postId: 'post-1' } },
      provenance: { executionId: 'run', workflowId: 'w', workflowLabel: 'w' },
    });
  };
  return { checkAt, post, tables, youtube };
}

describe('YouTube status check of a video YouTube does not find', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks as the channel of the post, not the first channel of the brand', async () => {
    const { checkAt, post } = createWorld();

    await checkAt(FIRST_DAY);
    await checkAt(NEXT_DAY);

    expect(post()).toMatchObject({
      isDeleted: false,
      missingFromPlatformSince: null,
      removedFromPlatformAt: null,
    });
  });

  it('asks as the new connection when the channel was connected again', async () => {
    const { checkAt, post, tables, youtube } = createWorld();
    youtube.visibleTo = new Set(['reconnected']);
    const [, old] = tables.table('credential');
    Object.assign(old ?? {}, { isConnected: false, isDeleted: true });
    tables.insert('credential', {
      ...old,
      id: 'reconnected',
      isConnected: true,
      isDeleted: false,
    });

    await checkAt(FIRST_DAY);

    expect(post()).toMatchObject({ missingFromPlatformSince: null });
  });

  it('keeps the post and marks it as removed on the second day', async () => {
    const { checkAt, post, youtube } = createWorld();
    youtube.visibleTo.clear();

    await checkAt(FIRST_DAY);
    expect(post()).toMatchObject({
      isDeleted: false,
      missingFromPlatformSince: FIRST_DAY,
      removedFromPlatformAt: null,
    });

    await checkAt(NEXT_DAY);
    expect(post()).toMatchObject({
      externalId: 'video-1',
      isDeleted: false,
      removedFromPlatformAt: NEXT_DAY,
    });
  });

  it('marks nothing while the channel itself cannot be read', async () => {
    const { checkAt, post, youtube } = createWorld();
    youtube.visibleTo.clear();
    youtube.isReadable = false;

    await checkAt(FIRST_DAY);
    await checkAt(NEXT_DAY);

    expect(post()).toMatchObject({
      isDeleted: false,
      removedFromPlatformAt: null,
    });
  });

  it('forgets a first miss when YouTube finds the video again', async () => {
    const { checkAt, post, youtube } = createWorld();
    youtube.visibleTo.clear();
    await checkAt(FIRST_DAY);
    youtube.visibleTo.add('second-channel');

    await checkAt(NEXT_DAY);

    expect(post()).toMatchObject({ missingFromPlatformSince: null });
  });
});
