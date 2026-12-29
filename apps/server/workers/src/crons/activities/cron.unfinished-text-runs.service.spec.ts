import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { CronUnfinishedTextRunsService } from '@workers/crons/activities/cron.unfinished-text-runs.service';
import { beforeEach, describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-29T12:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The sweep and the recording API are real, over in-memory rows. */
describe('CronUnfinishedTextRunsService', () => {
  let tables: ReturnType<typeof createInMemoryTables>;
  let service: CronUnfinishedTextRunsService;
  let recorder: ActivityRecorderService;
  /** Entries whose update the database refuses. */
  let refused: Set<string>;

  beforeEach(() => {
    refused = new Set();
    tables = createInMemoryTables({
      relations: {
        member: { user: { from: 'userId', table: 'user', to: 'id' } },
      },
    });
    const prisma = createInMemoryPrisma(tables, {
      methods: { $executeRaw: async () => 0 },
      onQuery: (statement, args) => {
        const id = (args.where as Row | undefined)?.id;
        if (statement === 'activity.update' && refused.has(String(id)))
          throw new Error('Database unavailable');
      },
    }) as PrismaService;
    const logger = createMockLogger();
    recorder = new ActivityRecorderService(
      prisma,
      {
        enqueue: async () => {},
      } as unknown as WorkflowNotificationQueueService,
      {
        publishInboxUpdate: async () => {},
      } as unknown as NotificationsPublisherService,
      logger,
    );
    service = new CronUnfinishedTextRunsService(recorder, logger, prisma);
    tables.insert('user', { id: 'user-1', isDeleted: false });
    tables.insert('member', {
      id: 'member-1',
      isActive: true,
      isDeleted: false,
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  const entry = (
    id: string,
    action: ActivityKey,
    ageMs: number,
    source: ActivitySource,
    organizationId = 'org-1',
  ) =>
    tables.insert('activity', {
      action,
      brandId: 'brand-1',
      createdAt: new Date(NOW.getTime() - ageMs),
      data: { key: action, source, value: JSON.stringify({ promptId: 'p-1' }) },
      entityId: null,
      entityModel: null,
      foldedIntoId: null,
      id,
      isDeleted: false,
      organizationId,
      userId: 'user-1',
    });
  const read = (id: string) => {
    const row = tables.table('activity').find((item) => item.id === id);
    return {
      action: row?.action,
      ...(JSON.parse(String((row?.data as Row | undefined)?.value)) as Row),
    };
  };
  const TIMED_OUT = {
    error: 'The run stopped before it finished. Please try again.',
    promptId: 'p-1',
  };

  it.each([
    [
      ActivityKey.ARTICLE_PROCESSING,
      ActivitySource.ARTICLE_GENERATION,
      ActivityKey.ARTICLE_FAILED,
    ],
    [
      ActivityKey.POST_PROCESSING,
      ActivitySource.POST_GENERATION,
      ActivityKey.POST_FAILED,
    ],
    [
      ActivityKey.PROMPT_ENHANCE_PROCESSING,
      ActivitySource.PROMPT_ENHANCEMENT,
      ActivityKey.PROMPT_ENHANCE_FAILED,
    ],
    [
      ActivityKey.PROMPT_REMIX_PROCESSING,
      ActivitySource.PROMPT_REMIX,
      ActivityKey.PROMPT_REMIX_FAILED,
    ],
  ])('fails a %s entry its run never closed', async (key, source, failed) => {
    entry('stopped', key, 3 * HOUR, source);

    await expect(service.failUnfinishedRuns(NOW)).resolves.toBe(1);

    expect(read('stopped')).toEqual({ action: failed, ...TIMED_OUT });
    await expect(service.failUnfinishedRuns(NOW)).resolves.toBe(0);
  });

  it.each([
    [
      'a run that may still be working',
      ActivityKey.ARTICLE_PROCESSING,
      110 * MINUTE,
      ActivitySource.ARTICLE_GENERATION,
    ],
    [
      'a Turbo rewrite, which is a queued job',
      ActivityKey.POST_PROCESSING,
      3 * HOUR,
      ActivitySource.POST_ENHANCEMENT,
    ],
    [
      'a finished run',
      ActivityKey.ARTICLE_GENERATED,
      3 * HOUR,
      ActivitySource.ARTICLE_GENERATION,
    ],
  ])('leaves %s alone', async (_name, key, ageMs, source) => {
    entry('kept', key, ageMs, source);

    await expect(service.failUnfinishedRuns(NOW)).resolves.toBe(0);

    expect(read('kept').action).toBe(key);
  });

  it('tells the member about a recent run, and corrects an old one silently', async () => {
    const article = ActivityKey.ARTICLE_PROCESSING;
    entry('recent', article, 3 * HOUR, ActivitySource.ARTICLE_GENERATION);
    entry('old', article, 3 * DAY, ActivitySource.ARTICLE_GENERATION);

    await service.failUnfinishedRuns(NOW);

    expect(read('old').action).toBe(ActivityKey.ARTICLE_FAILED);
    const events = tables.table('notificationEvent');
    expect(
      tables
        .table('notificationDelivery')
        .map(
          ({ eventId }) => events.find(({ id }) => id === eventId)?.activityId,
        ),
    ).toEqual(['recent']);
  });

  it('lets a run that finishes after all replace the failure', async () => {
    entry(
      'late',
      ActivityKey.ARTICLE_PROCESSING,
      3 * HOUR,
      ActivitySource.ARTICLE_GENERATION,
    );
    await service.failUnfinishedRuns(NOW);

    await recorder.update(
      { id: 'late', organizationId: 'org-1' },
      { key: ActivityKey.ARTICLE_GENERATED },
    );

    expect(read('late').action).toBe(ActivityKey.ARTICLE_GENERATED);
  });

  it('closes every entry past one page, and the rest when one cannot be updated', async () => {
    for (let index = 0; index < 101; index++)
      entry(
        `run-${String(index).padStart(3, '0')}`,
        ActivityKey.ARTICLE_PROCESSING,
        3 * HOUR,
        ActivitySource.ARTICLE_GENERATION,
      );
    refused.add('run-000');

    await expect(service.failUnfinishedRuns(NOW)).resolves.toBe(100);

    expect(read('run-000').action).toBe(ActivityKey.ARTICLE_PROCESSING);
    expect(read('run-100').action).toBe(ActivityKey.ARTICLE_FAILED);
  });
});
