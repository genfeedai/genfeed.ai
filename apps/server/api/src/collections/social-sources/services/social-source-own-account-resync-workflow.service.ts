import {
  buildSocialSourceOwnAccountResyncItemWorkflowDefinition,
  buildSocialSourceOwnAccountResyncSweepWorkflowDefinition,
  SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_ACTION_IDS,
  SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_WORKFLOW_ID,
} from '@api/collections/social-sources/services/social-source-own-account-resync-workflow-definition';
import { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { scopedWhere } from '@api/index';
import { isHandledSourceSyncRejection } from '@api/services/source-collector/source-collection-failed.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  isStreamerChannel,
  SocialSourcePlatform,
  SocialSourceType,
  STREAMER_CHANNELS,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';
const RESYNC_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** Upper bound on sources discovered (and thus scheduled) per sweep run. */
export const SOCIAL_OWN_ACCOUNT_RESYNC_MAX_SOURCES_PER_RUN = 200;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface SocialSourceOwnAccountResyncItem {
  brandId: string;
  organizationId: string;
  sourceId: string;
  userId: string;
}

interface SocialSourceOwnAccountResyncRunResult {
  /** Set when every collector rejected the read; the source keeps its last posts. */
  failure?: string;
  importedCount: number;
  provider: string | null;
  rejectedCount: number;
  sourceId: string;
}

/**
 * Executes the own-account resync sweep: a discovery action that lists due
 * own-account sources across every tenant, fanned out through
 * `workflow.for-each-tenant` to a per-source child workflow. Registered in
 * the API and worker processes alike, mirroring
 * `SocialSourceHistoryImportWorkflowService`.
 */
@Traced()
@Injectable()
export class SocialSourceOwnAccountResyncWorkflowService
  implements OnModuleInit
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly socialSourcesService: SocialSourcesService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly runner: SystemWorkflowRunnerService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_ACTION_IDS.DISCOVER,
      () => this.discoverDueSources(),
    );
    this.runner.registerAction(
      SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_ACTION_IDS.RUN,
      ({ input }) =>
        this.runResync(input.request as SocialSourceOwnAccountResyncItem),
    );
    this.runner.registerWorkflow(
      buildSocialSourceOwnAccountResyncSweepWorkflowDefinition(),
    );
    this.runner.registerWorkflow(
      buildSocialSourceOwnAccountResyncItemWorkflowDefinition(),
    );
  }

  /**
   * Queues the sweep workflow, or returns `null` without persisting an
   * execution row when no eligible source is due (#5634).
   */
  async enqueueSweep(now = new Date()): Promise<string | null> {
    const { items } = await this.discoverDueSources(now);
    if (items.length === 0) {
      return null;
    }
    return this.queue.queueSystemWorkflow(
      {
        actionType: SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_WORKFLOW_ID,
        canonicalId: SOCIAL_SOURCE_OWN_ACCOUNT_RESYNC_WORKFLOW_ID,
        inputValues: {},
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'social_source_own_account_resync_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `social-source-own-account-resync-${Math.floor(now.getTime() / RESYNC_SWEEP_INTERVAL_MS)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
  }

  /**
   * Followed streamer channels are eligible hourly. Connected accounts use
   * the tiers below. The combined sweep is bounded to
   * `SOCIAL_OWN_ACCOUNT_RESYNC_MAX_SOURCES_PER_RUN` sources per run so one
   * sweep can never balloon:
   *
   * - Sources connected less than 7 days ago resync every 6 hours (metrics
   *   move fastest right after an account is connected).
   * - Sources connected 7-30 days ago resync once a day.
   * - Sources connected more than 30 days ago resync once a week.
   *
   * A source that has never synced (`lastSyncedAt` is null) is always due.
   * This runs hourly (see `RESYNC_SWEEP_INTERVAL_MS`) purely to keep the
   * discovery window tight; the tiers above are what actually throttle how
   * often any one source is re-collected.
   */
  async discoverDueSources(
    now = new Date(),
  ): Promise<{ items: SocialSourceOwnAccountResyncItem[] }> {
    const sixHoursAgo = new Date(now.getTime() - 6 * HOUR_MS);
    const oneDayAgo = new Date(now.getTime() - DAY_MS);
    const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS);

    // tenant-scope-ignore: platform sweep intentionally spans organizations so each eligible source can schedule its own tenant-scoped resync
    const sources = await this.prisma.socialSource.findMany({
      orderBy: [{ lastSyncedAt: 'asc' }, { id: 'asc' }],
      select: {
        brandId: true,
        id: true,
        organizationId: true,
        userId: true,
      },
      take: SOCIAL_OWN_ACCOUNT_RESYNC_MAX_SOURCES_PER_RUN,
      where: {
        brand: { is: { isDeleted: false } },
        isActive: true,
        isDeleted: false,
        OR: [
          {
            platform: SocialSourcePlatform.YOUTUBE,
            sourceType: SocialSourceType.ACCOUNT,
            handle: { in: STREAMER_CHANNELS.map((channel) => channel.id) },
            OR: [
              { lastSyncedAt: null },
              { lastSyncedAt: { lte: new Date(now.getTime() - HOUR_MS) } },
            ],
          },
          {
            // Deleting a login keeps its source. Reading it would spend the
            // app's own quota on posts that can no longer be saved. A dated
            // login lost its access, which a public read would go around.
            credential: { is: { dataDeletionDueAt: null, isDeleted: false } },
            sourceType: SocialSourceType.OWN_ACCOUNT,
            OR: [
              { lastSyncedAt: null },
              {
                createdAt: { gte: sevenDaysAgo },
                lastSyncedAt: { lte: sixHoursAgo },
              },
              {
                createdAt: { gte: thirtyDaysAgo, lt: sevenDaysAgo },
                lastSyncedAt: { lte: oneDayAgo },
              },
              {
                createdAt: { lt: thirtyDaysAgo },
                lastSyncedAt: { lte: sevenDaysAgo },
              },
            ],
          },
        ],
      },
    });

    return {
      items: sources.map((source) => ({
        brandId: source.brandId,
        organizationId: source.organizationId,
        sourceId: source.id,
        userId: source.userId,
      })),
    };
  }

  private async runResync(
    request: SocialSourceOwnAccountResyncItem,
  ): Promise<SocialSourceOwnAccountResyncRunResult> {
    const source = await this.prisma.socialSource.findFirst({
      where: scopedWhere(request.organizationId, {
        brandId: request.brandId,
        id: request.sourceId,
        isActive: true,
      }),
    });
    if (!source) {
      throw new Error(
        `Own-account source ${request.sourceId} is not available for resync`,
      );
    }

    let result: Awaited<ReturnType<SocialSourcesService['resyncOwnAccount']>>;
    try {
      result = isStreamerChannel(source)
        ? await this.socialSourcesService.syncSource(source.id, request, {
            limit: 25,
          })
        : await this.socialSourcesService.resyncOwnAccount(source);
    } catch (error: unknown) {
      // Every collector rejecting the read (no OAuth credential, quota,
      // private handle) or the account behind the source being gone is an
      // expected state. `importHistory` already stored
      // it on the source as `lastSyncError`, and the next sweep tries again,
      // so it must not fail the workflow node and reach Sentry.
      if (isHandledSourceSyncRejection(error)) {
        this.logger.warn('Social account own-account resync skipped', {
          error: error.message,
          sourceId: source.id,
        });
        return {
          failure: error.message,
          importedCount: 0,
          provider: null,
          rejectedCount: 0,
          sourceId: source.id,
        };
      }
      throw error;
    }
    this.logger.log('Social account own-account resync completed', {
      importedCount: result.count,
      provider: result.provider,
      sourceId: source.id,
    });
    return {
      importedCount: result.count,
      provider: result.provider ?? null,
      rejectedCount: result.rejectedCount,
      sourceId: source.id,
    };
  }
}
