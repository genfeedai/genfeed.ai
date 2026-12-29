import {
  type RssItemClaim,
  type RssItemRelease,
  type RssItemWorkflowRequest,
  RssSourcesService,
  type RssSourceWorkflowRequest,
} from '@api/collections/rss-sources/services/rss-sources.service';
import {
  buildRssItemWorkflowDefinition,
  buildRssSourceWorkflowDefinition,
  buildRssSweepWorkflowDefinition,
  RSS_SWEEP_ACTION_IDS,
} from '@api/collections/rss-sources/services/rss-sweep-workflow-definition';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';
const RSS_SWEEP_INTERVAL_MS = 15 * 60 * 1000;

type RssSweepRequest = {
  /** The last feed of the page before; absent on the first page. */
  afterId?: string;
  requestedAt: string;
};

@Traced()
@Injectable()
export class RssSourceWorkflowService implements OnModuleInit {
  constructor(
    private readonly rssSources: RssSourcesService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly runner: SystemWorkflowRunnerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      RSS_SWEEP_ACTION_IDS.DISCOVER_SOURCES,
      ({ input }) => this.discoverSources(input.request as RssSweepRequest),
    );
    this.runner.registerAction(RSS_SWEEP_ACTION_IDS.FETCH_ITEMS, ({ input }) =>
      this.rssSources.fetchWorkflowItems(
        input.request as RssSourceWorkflowRequest,
      ),
    );
    this.runner.registerAction(RSS_SWEEP_ACTION_IDS.CLAIM_ITEM, ({ input }) =>
      this.rssSources.claimWorkflowItem(
        input.request as RssItemWorkflowRequest,
      ),
    );
    this.runner.registerAction(
      RSS_SWEEP_ACTION_IDS.CREATE_RELEASE,
      ({ input }) =>
        this.rssSources.createWorkflowRelease(
          this.unwrapBranch<RssItemClaim>(input.claim),
        ),
    );
    this.runner.registerAction(RSS_SWEEP_ACTION_IDS.PUBLISH_ITEM, ({ input }) =>
      this.rssSources.publishWorkflowRelease(
        this.unwrapBranch<RssItemRelease>(input.release),
      ),
    );
    this.runner.registerAction(
      RSS_SWEEP_ACTION_IDS.FINALIZE_ITEM,
      ({ input }) =>
        this.rssSources.finalizeWorkflowItem(
          input.request as RssItemWorkflowRequest,
          this.optionalOutcome(input.outcome),
          input.failure,
        ),
    );
    this.runner.registerAction(
      RSS_SWEEP_ACTION_IDS.FINALIZE_SOURCE,
      ({ input }) =>
        this.rssSources.finalizeWorkflowSource(
          input.request as RssSourceWorkflowRequest,
          input.results,
          input.failure,
        ),
    );
    this.runner.registerWorkflow(buildRssSweepWorkflowDefinition());
    this.runner.registerWorkflow(buildRssSourceWorkflowDefinition());
    this.runner.registerWorkflow(buildRssItemWorkflowDefinition());
  }

  /**
   * Queues the sweep workflow, or returns `null` without persisting an
   * execution row when no enabled source exists (#5634).
   */
  async enqueueSweep(now = new Date()): Promise<string | null> {
    if (!(await this.rssSources.hasEnabledForSweep())) {
      return null;
    }
    const definition = buildRssSweepWorkflowDefinition();
    return this.queue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request: { requestedAt: now.toISOString() } },
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'rss_autopost_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `rss-sweep-${Math.floor(now.getTime() / RSS_SWEEP_INTERVAL_MS)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
  }

  async enqueueSource(request: RssSourceWorkflowRequest): Promise<string> {
    const definition = buildRssSourceWorkflowDefinition();
    return this.queue.queueSystemWorkflow(
      {
        actionType: definition.canonicalId,
        canonicalId: definition.canonicalId,
        inputValues: { request },
        organizationId: request.organizationId,
        source: 'rss_manual_poll',
        trigger: WorkflowExecutionTrigger.API,
        userId: request.userId,
      },
      `rss-source-${request.sourceId}-${Date.now()}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.INTERACTIVE,
      },
    );
  }

  /**
   * One page of feeds, and the request for the page after it when there is one.
   * That page is a sweep run of its own, so no number of feeds stops a sweep.
   */
  private async discoverSources({
    afterId,
    requestedAt,
  }: RssSweepRequest): Promise<{
    continuations: RssSweepRequest[];
    items: RssSourceWorkflowRequest[];
  }> {
    const { nextAfterId, sources } =
      await this.rssSources.listEnabledForSweep(afterId);
    return {
      continuations: nextAfterId ? [{ afterId: nextAfterId, requestedAt }] : [],
      items: sources.map((source) => ({
        ...(source.brandId ? { brandId: source.brandId } : {}),
        organizationId: source.organizationId,
        sourceId: source.id,
        userId: source.userId,
      })),
    };
  }

  private optionalOutcome(
    value: unknown,
  ): RssItemClaim | RssItemRelease | undefined {
    if (value === undefined) return undefined;
    return this.unwrapBranch<RssItemClaim | RssItemRelease>(value);
  }

  private unwrapBranch<T>(value: unknown): T {
    if (value && typeof value === 'object' && 'data' in value) {
      return (value as { data: T }).data;
    }
    return value as T;
  }
}
