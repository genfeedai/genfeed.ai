import {
  isTrendRefreshDay,
  TREND_REFRESH_WINDOW_MS,
} from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import {
  buildScopedTrendsRefreshWorkflowDefinition,
  buildScopedTrendTaskWorkflowDefinition,
  buildTrendDatasetTaskWorkflowDefinition,
  buildTrendsRefreshWorkflowDefinition,
  SCOPED_REFRESH_START_DELAY_MS,
  type ScopedTrendRefreshTask,
  TRENDS_MAINTENANCE_ACTION_IDS,
  type TrendDatasetTask,
  type TrendsMaintenanceRequest,
} from '@api/collections/trends/services/trends-maintenance-workflow-definition';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import {
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { runWithApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import {
  fromPrismaCredentialPlatform,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { CredentialPlatform as PrismaCredentialPlatform } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@workers/config/config.service';
import { TrendIngestionHealthService } from '@workers/services/trend-ingestion-health.service';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';
const REFRESH_WINDOW_MS = TREND_REFRESH_WINDOW_MS;

@Injectable()
export class CronTrendsService implements OnModuleInit {
  private readonly context = 'CronTrendsService';

  constructor(
    private readonly trendsService: TrendsService,
    private readonly prisma: PrismaService,
    private readonly loggerService: LoggerService,
    private readonly configService: ConfigService,
    private readonly workflowQueue: WorkflowExecutionQueueService,
    private readonly workflowRunner: SystemWorkflowRunnerService,
    private readonly ingestionHealth: TrendIngestionHealthService,
  ) {}

  onModuleInit(): void {
    this.registerActions();
    this.workflowRunner.registerWorkflow(
      buildTrendDatasetTaskWorkflowDefinition(),
    );
    this.workflowRunner.registerWorkflow(
      buildTrendsRefreshWorkflowDefinition(),
    );
    this.workflowRunner.registerWorkflow(
      buildScopedTrendTaskWorkflowDefinition(),
    );
    this.workflowRunner.registerWorkflow(
      buildScopedTrendsRefreshWorkflowDefinition(),
    );
  }

  /**
   * The platform schedule fires at 00:15 UTC every day; the refresh and its
   * health check run only on every third UTC day (#11564), counted from the
   * Unix epoch, so the gap is exactly 3 days across month and year ends. On
   * the other days nothing is queued and no window closes, so no incident is
   * raised for a day without a scheduled run.
   */
  async refreshGlobalTrends(now = new Date()): Promise<void> {
    if (!this.configService.isDevSchedulersEnabled) return;
    if (!isTrendRefreshDay(now)) return;
    try {
      await this.ingestionHealth.checkMissedWindows(now);
    } catch (error: unknown) {
      this.loggerService.error('Trend ingestion health check failed', error);
    }
    const windowId = Math.floor(now.getTime() / REFRESH_WINDOW_MS);
    await Promise.all([
      this.enqueue(
        buildTrendsRefreshWorkflowDefinition(),
        'scheduled-trends-refresh',
        `trends-refresh-${windowId}`,
        now,
      ),
      this.enqueue(
        buildScopedTrendsRefreshWorkflowDefinition(),
        'scheduled-scoped-native-trends-refresh',
        `trends-scoped-refresh-${windowId}`,
        now,
        SCOPED_REFRESH_START_DELAY_MS,
      ),
    ]);
  }

  private registerActions(): void {
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_TRENDS,
      () =>
        this.countResult(this.trendsService.markExpiredTrendsAsHistorical()),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_VIDEOS,
      () =>
        this.countResult(this.trendsService.markExpiredVideosAsHistorical()),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_HASHTAGS,
      () =>
        this.countResult(this.trendsService.markExpiredHashtagsAsHistorical()),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.EXPIRE_SOUNDS,
      () =>
        this.countResult(this.trendsService.markExpiredSoundsAsHistorical()),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_GLOBAL,
      () =>
        runWithApifyCaller('trends.fetch-global', async () => {
          const trends = await this.trendsService.fetchAndCacheTrends();
          // X hashtags come from the X trends just stored; nothing is bought.
          await this.trendsService.deriveAndCacheTwitterHashtags();
          return { count: trends.length };
        }),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_DATASET,
      ({ input }) =>
        runWithApifyCaller('trends.fetch-dataset', () =>
          this.fetchDataset(input.task as TrendDatasetTask),
        ),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SOUNDS,
      () =>
        runWithApifyCaller('trends.fetch-sounds', () =>
          this.countResult(this.trendsService.fetchAndCacheSounds()),
        ),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.PRECOMPUTE_PREVIEW,
      () => this.trendsService.precomputeGlobalTrendSourcePreview(),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.DISCOVER_SCOPED,
      () => this.discoverScopedTrendTasks(),
    );
    this.workflowRunner.registerAction(
      TRENDS_MAINTENANCE_ACTION_IDS.FETCH_SCOPED,
      ({ input }) =>
        runWithApifyCaller('trends.fetch-scoped', () =>
          this.fetchScopedTrendTask(input.task as ScopedTrendRefreshTask),
        ),
    );
  }

  private async countResult(
    result: Promise<number>,
  ): Promise<{ count: number }> {
    return { count: await result };
  }

  private async fetchDataset(task: TrendDatasetTask): Promise<{
    count: number;
    dataset: TrendDatasetTask['dataset'];
    platform: string;
  }> {
    if (!task || !['hashtags', 'videos'].includes(task.dataset)) {
      throw new BadRequestException('Trend dataset task is invalid');
    }
    const count =
      task.dataset === 'videos'
        ? await this.trendsService.fetchAndCacheViralVideos(task.platform)
        : await this.trendsService.fetchAndCacheHashtags(task.platform);
    return {
      count,
      dataset: task.dataset,
      platform: task.platform,
    };
  }

  private async discoverScopedTrendTasks(): Promise<{
    items: ScopedTrendRefreshTask[];
  }> {
    const [credentials, preferences] = await Promise.all([
      this.prisma.credential.findMany({
        distinct: ['organizationId', 'brandId', 'platform'],
        select: { brandId: true, organizationId: true, platform: true },
        where: {
          brandId: { not: null },
          isConnected: true,
          isDeleted: false,
          organizationId: { not: null },
          platform: {
            in: [
              PrismaCredentialPlatform.INSTAGRAM,
              PrismaCredentialPlatform.LINKEDIN,
              PrismaCredentialPlatform.PINTEREST,
              PrismaCredentialPlatform.REDDIT,
              PrismaCredentialPlatform.TIKTOK,
              PrismaCredentialPlatform.TWITTER,
              PrismaCredentialPlatform.YOUTUBE,
            ],
          },
        },
      }),
      // tenant-scope-ignore: trend preferences are read for every organization to plan one platform-wide search
      this.prisma.trendPreferences.findMany({
        select: { brandId: true, config: true, organizationId: true },
        where: { brandId: { not: null }, isDeleted: false },
      }),
    ]);

    // A brand is searched on TikTok when it set niche keywords, hashtags or
    // categories, or has a connected TikTok account (then its description
    // supplies the query). Never every brand: each run is billed.
    const nicheBrands = new Map<string, ScopedTrendRefreshTask>();
    for (const preference of preferences) {
      if (
        preference.brandId &&
        preference.organizationId &&
        this.hasNicheSignals(preference.config)
      ) {
        nicheBrands.set(preference.brandId, {
          brandId: preference.brandId,
          dataset: 'niche-videos',
          organizationId: preference.organizationId,
          platform: 'tiktok',
        });
      }
    }
    for (const credential of credentials) {
      if (
        credential.platform === PrismaCredentialPlatform.TIKTOK &&
        credential.brandId &&
        credential.organizationId &&
        !nicheBrands.has(credential.brandId)
      ) {
        nicheBrands.set(credential.brandId, {
          brandId: credential.brandId,
          dataset: 'niche-videos',
          organizationId: credential.organizationId,
          platform: 'tiktok',
        });
      }
    }

    // The search is billed per run, so only a brand that read its trends in the
    // last seven days keeps it. The first read of any other brand starts one
    // search (TrendsService.noteBrandRead), so an idle brand costs nothing.
    const unreadNicheBrands = (
      await Promise.all(
        [...nicheBrands.values()].map(async (task) =>
          (await this.trendsService.hasBrandReadRecently(
            task.organizationId,
            task.brandId,
          ))
            ? null
            : task.brandId,
        ),
      )
    ).filter((brandId): brandId is string => brandId !== null);
    for (const brandId of unreadNicheBrands) nicheBrands.delete(brandId);

    // A platform missing from this line was never scheduled; compare it with
    // the connected scopes the missed-window check counts for that platform.
    const scheduledByPlatform: Record<string, number> = {};
    for (const credential of credentials) {
      const platform = fromPrismaCredentialPlatform(credential.platform);
      if (platform) {
        scheduledByPlatform[platform] =
          (scheduledByPlatform[platform] ?? 0) + 1;
      }
    }
    this.loggerService.log('Discovered scoped trend refresh tasks', {
      context: this.context,
      nicheVideoBrands: nicheBrands.size,
      nicheVideoBrandsSkippedUnread: unreadNicheBrands.length,
      scheduledByPlatform,
    });

    return {
      items: [
        ...credentials.flatMap((credential) => {
          const platform = fromPrismaCredentialPlatform(credential.platform);
          return credential.organizationId && credential.brandId && platform
            ? [
                {
                  brandId: credential.brandId,
                  organizationId: credential.organizationId,
                  platform,
                },
              ]
            : [];
        }),
        ...nicheBrands.values(),
      ],
    };
  }

  private hasNicheSignals(config: unknown): boolean {
    if (typeof config !== 'object' || config === null) return false;
    const record = config as Record<string, unknown>;
    return ['categories', 'hashtags', 'keywords'].some((key) => {
      const value = record[key];
      return (
        Array.isArray(value) &&
        value.some((item) => typeof item === 'string' && item.trim())
      );
    });
  }

  private async fetchScopedTrendTask(
    task: ScopedTrendRefreshTask,
  ): Promise<{ count: number; platform: string }> {
    if (!task?.organizationId || !task.brandId || !task.platform) {
      throw new BadRequestException('Scoped trend refresh task is invalid');
    }

    if (task.dataset === 'niche-videos') {
      return {
        count: await this.trendsService.fetchAndCacheBrandNicheVideos(
          task.organizationId,
          task.brandId,
        ),
        platform: task.platform,
      };
    }

    const trends = await this.trendsService.fetchAndCachePlatformTrends(
      task.platform,
      task.organizationId,
      task.brandId,
      { allowApifyFallback: false },
    );
    return { count: trends.length, platform: task.platform };
  }

  private async enqueue(
    definition: SystemWorkflowGraphDefinition,
    source: string,
    jobId: string,
    now: Date,
    delayMs?: number,
  ): Promise<string> {
    const request: TrendsMaintenanceRequest = {
      requestedAt: now.toISOString(),
      source,
    };
    const queued = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source,
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      jobId,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        ...(delayMs ? { delayMs } : {}),
      },
    );
    this.loggerService.log('Queued trend maintenance workflow', {
      context: this.context,
      jobId: queued,
      workflowId: definition.canonicalId,
    });
    return queued;
  }
}
