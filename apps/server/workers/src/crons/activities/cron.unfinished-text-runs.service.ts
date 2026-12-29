import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Well past the longest of these runs, which end in minutes. A run that still
 * finishes later writes its own result over the failure.
 */
const TIMEOUT_MS = 2 * HOUR_MS;

/** An entry found later than this is old news: it is corrected silently. */
const ALERT_WINDOW_MS = 24 * HOUR_MS;

/** Keeps the scan on the creation date index. */
const LOOKBACK_MS = 30 * 24 * HOUR_MS;

const BATCH_SIZE = 100;

const TIMEOUT_ERROR = 'The run stopped before it finished. Please try again.';

const FAILED_KEYS = new Map<string, ActivityKey>([
  [ActivityKey.ARTICLE_PROCESSING, ActivityKey.ARTICLE_FAILED],
  [ActivityKey.POST_PROCESSING, ActivityKey.POST_FAILED],
  [ActivityKey.PROMPT_ENHANCE_PROCESSING, ActivityKey.PROMPT_ENHANCE_FAILED],
  [ActivityKey.PROMPT_REMIX_PROCESSING, ActivityKey.PROMPT_REMIX_FAILED],
]);

/** Text runs inside the API process, which close their own entry. */
const TEXT_RUN_FILTER = {
  OR: [
    {
      action: {
        in: [
          ActivityKey.ARTICLE_PROCESSING,
          ActivityKey.PROMPT_ENHANCE_PROCESSING,
          ActivityKey.PROMPT_REMIX_PROCESSING,
        ],
      },
    },
    {
      // A Turbo rewrite shares this key, but it is a queued job: a stopped
      // worker has it delivered again.
      action: ActivityKey.POST_PROCESSING,
      data: { equals: ActivitySource.POST_GENERATION, path: ['source'] },
    },
  ],
};

type UnfinishedRun = {
  action: string | null;
  createdAt: Date;
  data: unknown;
  id: string;
  organizationId: string | null;
};

/**
 * Fails the activity entry of an article, post or prompt run whose process
 * stopped before it could close the entry itself (#14867).
 */
@Injectable()
export class CronUnfinishedTextRunsService {
  private readonly context = CronUnfinishedTextRunsService.name;

  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async failUnfinishedRuns(now = new Date()): Promise<number> {
    let failedCount = 0;
    let afterId: string | undefined;
    for (;;) {
      // tenant-scope-ignore: a platform-wide timeout; each entry is then updated within its own organization
      const runs: UnfinishedRun[] = await this.prisma.activity.findMany({
        orderBy: { id: 'asc' },
        select: {
          action: true,
          createdAt: true,
          data: true,
          id: true,
          organizationId: true,
        },
        take: BATCH_SIZE,
        where: {
          ...TEXT_RUN_FILTER,
          createdAt: {
            gte: new Date(now.getTime() - LOOKBACK_MS),
            lt: new Date(now.getTime() - TIMEOUT_MS),
          },
          isDeleted: false,
          ...(afterId ? { id: { gt: afterId } } : {}),
        },
      });
      for (const run of runs) if (await this.fail(run, now)) failedCount++;
      afterId = runs.at(-1)?.id;
      if (runs.length < BATCH_SIZE) break;
    }
    if (failedCount > 0)
      this.logger.warn('Text runs stopped before they finished', {
        context: this.context,
        failedCount,
      });
    return failedCount;
  }

  /** One entry that cannot be updated must not keep the others open. */
  private async fail(run: UnfinishedRun, now: Date): Promise<boolean> {
    const key = FAILED_KEYS.get(run.action ?? '');
    if (!key) return false;
    const isRecent = now.getTime() - run.createdAt.getTime() < ALERT_WINDOW_MS;
    try {
      const updated = await this.activityRecorder.update(run, {
        alert: { channels: isRecent ? ['in_app'] : [] },
        key,
        value: JSON.stringify({
          ...readDetails(run.data),
          error: TIMEOUT_ERROR,
        }),
      });
      return updated !== null;
    } catch (error: unknown) {
      this.logger.error('Failed to close an unfinished text run', error, {
        activityId: run.id,
        context: this.context,
      });
      return false;
    }
  }
}

/** What the run stored about itself, such as its prompt or original post. */
function readDetails(data: unknown): Record<string, unknown> {
  const value = (data as { value?: unknown } | null)?.value;
  if (typeof value !== 'string') return {};
  try {
    const details: unknown = JSON.parse(value);
    return typeof details === 'object' && details !== null
      ? { ...details }
      : {};
  } catch {
    return {};
  }
}
