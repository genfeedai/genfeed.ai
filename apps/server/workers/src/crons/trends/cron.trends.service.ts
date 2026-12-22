import {
  isTrendRefreshDay,
  TREND_REFRESH_WINDOW_MS,
} from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import {
  buildNicheTrendsRefreshWorkflowDefinition,
  buildScopedTrendsRefreshWorkflowDefinition,
  buildScopedTrendTaskWorkflowDefinition,
  buildTrendDatasetTaskWorkflowDefinition,
  buildTrendsRefreshWorkflowDefinition,
  NICHE_REFRESH_START_DELAY_MS,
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
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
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
import {
  nextSweepCursor,
  SWEEP_PAGE_SIZE,
} from '@workers/scheduling/read-sweep-pages.util';
import { TrendIngestionHealthService } from '@workers/services/trend-ingestion-health.service';
import { findOrganizationsRefusedTrendRefresh } from '@workers/services/trend-refresh-admission.util';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';
const REFRESH_WINDOW_MS = TREND_REFRESH_WINDOW_MS;
/** Gap between two discovery pages, so their tasks do not all run at once (#5961). */
const DISCOVERY_PAGE_DELAY_MS = 15 * 60 * 1000;

const NATIVE_TREND_PLATFORMS: PrismaCredentialPlatform[] = [
  PrismaCredentialPlatform.INSTAGRAM,
  PrismaCredentialPlatform.LINKEDIN,
  PrismaCredentialPlatform.PINTEREST,
  PrismaCredentialPlatform.REDDIT,
  PrismaCredentialPlatform.TIKTOK,
  PrismaCredentialPlatform.TWITTER,
  PrismaCredentialPlatform.YOUTUBE,
];

type ScopedDiscoveryRequest = TrendsMaintenanceRequest & {
  /** Id of the last row of the previous page. */
  after?: string;
  /** Niche discovery reads connected accounts first, then trend preferences. */
  from?: 'preferences';
};

type BrandScope = {
  brandId: string | null;
  organizationId: string | null;
};

function nicheRefreshJobId(now: Date): string {
  return `trends-niche-refresh-${now.toISOString().slice(0, 10)}`;
}

function scopedRefreshJobId(now: Date): string {
  return `trends-scoped-refresh-${Math.floor(now.getTime() / REFRESH_WINDOW_MS)}`;
}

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
    private readonly moduleAccess: OrganizationModuleAccessService,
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
    this.workflowRunner.registerWorkflow(
      buildNicheTrendsRefreshWorkflowDefinition(),
    );
  }

  /**
   * The platform schedule fires at 00:15 UTC every day and the brand niche
   * search runs on each of them (#13149). The shared corpus, the native trends
   * and their health check run only on every third UTC day (#11564), counted
   * from the Unix epoch, so the gap is exactly 3 days across month and year
   * ends. No health window closes on the other days, so no incident is raised
   * for a day without a scheduled run.
   */
  async refreshGlobalTrends(now = new Date()): Promise<void> {
    if (!this.configService.isDevSchedulersEnabled) return;
    const requestedAt = now.toISOString();
    await this.enqueue(
      buildNicheTrendsRefreshWorkflowDefinition(),
      { requestedAt, source: 'scheduled-niche-trends-refresh' },
      nicheRefreshJobId(now),
      NICHE_REFRESH_START_DELAY_MS,
    );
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
        { requestedAt, source: 'scheduled-trends-refresh' },
        `trends-refresh-${windowId}`,
      ),
      this.enqueue(
        buildScopedTrendsRefreshWorkflowDefinition(),
        { requestedAt, source: 'scheduled-scoped-native-trends-refresh' },
        scopedRefreshJobId(now),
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
      ({ input }) => {
        const request = input.request as ScopedDiscoveryRequest;
        return input.dataset === 'niche-videos'
          ? this.discoverNicheVideoTasks(request)
          : this.discoverNativeTrendTasks(request);
      },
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

  /**
   * One page of connected accounts per execution. The next page is queued before
   * this one is filtered or refreshed, so a tenant that keeps failing cannot
   * keep the pages after it from running.
   */
  private async discoverNativeTrendTasks(
    request: ScopedDiscoveryRequest,
  ): Promise<{
    items: ScopedTrendRefreshTask[];
  }> {
    const { after, scopes: connected } = await this.readConnectedBrandPage(
      NATIVE_TREND_PLATFORMS,
      request.after,
    );
    if (after) {
      await this.enqueueDiscoveryPage(
        buildScopedTrendsRefreshWorkflowDefinition(),
        scopedRefreshJobId(new Date(request.requestedAt)),
        { ...request, after },
      );
    }

    const credentials = await this.withoutRefusedOrganizations(connected);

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
      scheduledByPlatform,
      skippedWithoutDiscovery: connected.length - credentials.length,
    });

    return {
      items: credentials.flatMap((credential) => {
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
    };
  }

  /**
   * A brand is searched on TikTok when it set niche keywords, hashtags or
   * categories, or has a connected TikTok account (then its description
   * supplies the query). Never every brand: each run is billed. One page per
   * execution: connected accounts first, then trend preferences.
   */
  private async discoverNicheVideoTasks(
    request: ScopedDiscoveryRequest,
  ): Promise<{
    items: ScopedTrendRefreshTask[];
  }> {
    const { brands, next } =
      request.from === 'preferences'
        ? await this.readNicheSignalPage(request.after)
        : await this.readTikTokBrandPage(request.after);
    if (next) {
      await this.enqueueDiscoveryPage(
        buildNicheTrendsRefreshWorkflowDefinition(),
        nicheRefreshJobId(new Date(request.requestedAt)),
        {
          requestedAt: request.requestedAt,
          source: request.source,
          ...next,
        },
      );
    }

    const nicheBrands = new Map<string, ScopedTrendRefreshTask>();
    for (const { brandId, organizationId } of brands) {
      if (brandId && organizationId) {
        nicheBrands.set(brandId, {
          brandId,
          dataset: 'niche-videos',
          organizationId,
          platform: 'tiktok',
        });
      }
    }

    // The search is billed per run, so only a brand that read its trends in the
    // last seven days keeps it. The first read of any other brand starts one
    // search (TrendsService.noteBrandRead), so an idle brand costs nothing.
    const tasks = await this.withoutRefusedOrganizations([
      ...nicheBrands.values(),
    ]);
    const isRead = await Promise.all(
      tasks.map((task) =>
        this.trendsService.hasBrandReadRecently(
          task.organizationId,
          task.brandId,
        ),
      ),
    );
    const items = tasks.filter((_task, index) => isRead[index]);
    this.loggerService.log('Discovered brand niche refresh tasks', {
      context: this.context,
      nicheVideoBrands: items.length,
      nicheVideoBrandsSkippedUnread: tasks.length - items.length,
    });

    return { items };
  }

  /** Drops work the runner would refuse before its first step. */
  private async withoutRefusedOrganizations<
    T extends { organizationId: string | null },
  >(rows: T[]): Promise<T[]> {
    const refused = await findOrganizationsRefusedTrendRefresh(
      this.moduleAccess,
      rows.flatMap(({ organizationId }) => organizationId ?? []),
    );
    return rows.filter(
      ({ organizationId }) => !organizationId || !refused.has(organizationId),
    );
  }

  /**
   * One page of connected accounts as organization, brand and platform scopes,
   * without the scopes an earlier page already covered.
   */
  private async readConnectedBrandPage(
    platforms: PrismaCredentialPlatform[],
    after: string | undefined,
  ) {
    const rows = await this.prisma.credential.findMany({
      orderBy: { id: 'asc' },
      select: {
        brandId: true,
        id: true,
        organizationId: true,
        platform: true,
      },
      take: SWEEP_PAGE_SIZE,
      where: {
        brandId: { not: null },
        // Undefined on the first page, which Prisma reads as no filter.
        id: after ? { gt: after } : undefined,
        isConnected: true,
        isDeleted: false,
        organizationId: { not: null },
        platform: { in: platforms },
      },
    });
    const earlier =
      after && rows.length > 0
        ? await this.prisma.credential.findMany({
            select: { brandId: true, organizationId: true, platform: true },
            where: {
              brandId: { in: rows.flatMap(({ brandId }) => brandId ?? []) },
              id: { lte: after },
              isConnected: true,
              isDeleted: false,
              organizationId: { not: null },
              platform: { in: platforms },
            },
          })
        : [];
    const keyOf = (row: BrandScope & { platform: string }) =>
      `${row.organizationId}:${row.brandId}:${row.platform}`;
    const covered = new Set(earlier.map(keyOf));
    const scopes = new Map(
      rows
        .filter((row) => !covered.has(keyOf(row)))
        .map((row) => [keyOf(row), row]),
    );
    return {
      after: nextSweepCursor(rows, ({ id }) => id),
      scopes: [...scopes.values()],
    };
  }

  private async readTikTokBrandPage(after: string | undefined) {
    const page = await this.readConnectedBrandPage(
      [PrismaCredentialPlatform.TIKTOK],
      after,
    );
    const next: Pick<ScopedDiscoveryRequest, 'after' | 'from'> = page.after
      ? { after: page.after }
      : { from: 'preferences' };
    return { brands: page.scopes, next };
  }

  /**
   * Brands with niche signals in one page of trend preferences. A brand with a
   * connected TikTok account, or one an earlier page listed, is left out.
   */
  private async readNicheSignalPage(after: string | undefined) {
    // tenant-scope-ignore: trend preferences are read for every organization to plan one platform-wide search
    const rows = await this.prisma.trendPreferences.findMany({
      orderBy: { id: 'asc' },
      select: {
        brandId: true,
        config: true,
        id: true,
        organizationId: true,
      },
      take: SWEEP_PAGE_SIZE,
      where: {
        brandId: { not: null },
        isDeleted: false,
        ...(after ? { id: { gt: after } } : {}),
      },
    });
    const signalled = rows.filter(({ config }) => this.hasNicheSignals(config));
    const brandIds = signalled.flatMap(({ brandId }) => brandId ?? []);
    const [connected, earlier] = await Promise.all([
      brandIds.length > 0
        ? this.prisma.credential.findMany({
            select: { brandId: true },
            where: {
              brandId: { in: brandIds },
              isConnected: true,
              isDeleted: false,
              organizationId: { not: null },
              platform: { in: [PrismaCredentialPlatform.TIKTOK] },
            },
          })
        : [],
      after && brandIds.length > 0
        ? this.readEarlierPreferences(brandIds, after)
        : [],
    ]);
    const covered = new Set([
      ...connected.map(({ brandId }) => brandId),
      ...earlier
        .filter(({ config }) => this.hasNicheSignals(config))
        .map(({ brandId }) => brandId),
    ]);
    const cursor = nextSweepCursor(rows, ({ id }) => id);
    const next: Pick<ScopedDiscoveryRequest, 'after' | 'from'> | undefined =
      cursor ? { after: cursor, from: 'preferences' } : undefined;
    return {
      brands: signalled.filter(({ brandId }) => !covered.has(brandId)),
      next,
    };
  }

  /** The preferences of these brands that earlier pages already read. */
  private readEarlierPreferences(brandIds: string[], after: string) {
    // tenant-scope-ignore: same platform-wide plan, limited to the brands of one page
    return this.prisma.trendPreferences.findMany({
      select: { brandId: true, config: true },
      where: {
        brandId: { in: brandIds },
        id: { lte: after },
        isDeleted: false,
      },
    });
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
      // A retried refresh, or a search the first read already started, must not
      // buy the same brand twice.
      const isClaimed = await this.trendsService.claimBrandNicheRefresh(
        task.organizationId,
        task.brandId,
      );
      if (!isClaimed) return { count: 0, platform: task.platform };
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

  private async enqueueDiscoveryPage(
    definition: SystemWorkflowGraphDefinition,
    baseJobId: string,
    request: ScopedDiscoveryRequest,
  ): Promise<void> {
    await this.enqueue(
      definition,
      request,
      `${baseJobId}-${request.from ?? 'accounts'}-after-${request.after ?? 'start'}`,
      DISCOVERY_PAGE_DELAY_MS,
    );
  }

  private async enqueue(
    definition: SystemWorkflowGraphDefinition,
    request: ScopedDiscoveryRequest,
    jobId: string,
    delayMs?: number,
  ): Promise<string> {
    const queued = await this.workflowQueue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: request.source,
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
