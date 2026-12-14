import {
  buildListeningTopicCollectionItemWorkflowDefinition,
  buildListeningTopicCollectionSweepWorkflowDefinition,
  LISTENING_TOPIC_COLLECTION_ACTION_IDS,
  LISTENING_TOPIC_COLLECTION_WORKFLOW_ID,
} from '@api/collections/listening-topics/services/listening-topic-collection-workflow-definition';
import { ListeningTopicCollectorService } from '@api/collections/listening-topics/services/listening-topic-collector.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { SystemWorkflowRunnerService } from '@api/collections/workflows/system-workflow-runner.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

const SYSTEM_MAINTENANCE_PRINCIPAL_ID = 'genfeed-public-tools';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * A source read less than this long ago is not due. Under a day, so a source
 * read late in one daily sweep is due again in the next.
 */
const COLLECTION_INTERVAL_MS = 20 * HOUR_MS;

/**
 * Platform-wide ceiling on paid reads: at most 40 sources a day with 10 posts
 * each. Sources past the cap are the first of the next sweep.
 */
export const LISTENING_COLLECTION_MAX_SOURCES_PER_RUN = 40;
export const LISTENING_COLLECTION_POSTS_PER_SOURCE = 10;

export interface ListeningTopicCollectionItem {
  brandId: string;
  organizationId: string;
  topicId: string;
  topicSourceIds: string[];
  userId: string;
}

interface ListeningTopicCollectionRunResult {
  /** Sources whose read failed; the reason is stored on each of them. */
  failedSourceCount: number;
  sourceCount: number;
  topicId: string;
}

/**
 * Reads listening topics once a day: a discovery action lists the sources due
 * across every tenant, fanned out through `workflow.for-each-tenant` to one
 * child workflow per topic.
 */
@Traced()
@Injectable()
export class ListeningTopicCollectionWorkflowService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly collector: ListeningTopicCollectorService,
    private readonly queue: WorkflowExecutionQueueService,
    private readonly runner: SystemWorkflowRunnerService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      LISTENING_TOPIC_COLLECTION_ACTION_IDS.DISCOVER,
      () => this.discoverDueTopics(),
    );
    this.runner.registerAction(
      LISTENING_TOPIC_COLLECTION_ACTION_IDS.RUN,
      ({ input }) =>
        this.runCollection(input.request as ListeningTopicCollectionItem),
    );
    this.runner.registerWorkflow(
      buildListeningTopicCollectionSweepWorkflowDefinition(),
    );
    this.runner.registerWorkflow(
      buildListeningTopicCollectionItemWorkflowDefinition(),
    );
  }

  /** Queues one sweep per UTC day, or returns `null` when nothing is due. */
  async enqueueSweep(now = new Date()): Promise<string | null> {
    const { items } = await this.discoverDueTopics(now);
    if (items.length === 0) {
      return null;
    }
    return this.queue.queueSystemWorkflow(
      {
        actionType: LISTENING_TOPIC_COLLECTION_WORKFLOW_ID,
        canonicalId: LISTENING_TOPIC_COLLECTION_WORKFLOW_ID,
        inputValues: {},
        organizationId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
        source: 'listening_topic_collection_sweep',
        trigger: WorkflowExecutionTrigger.SCHEDULED,
        userId: SYSTEM_MAINTENANCE_PRINCIPAL_ID,
      },
      `listening-topic-collection-${Math.floor(now.getTime() / DAY_MS)}`,
      {
        attempts: 3,
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
      },
    );
  }

  /**
   * Sources due for a read, grouped by topic. Every read, failed ones too,
   * touches `updatedAt`, so a source that keeps failing waits its turn like
   * the others instead of being retried first.
   */
  async discoverDueTopics(
    now = new Date(),
  ): Promise<{ items: ListeningTopicCollectionItem[] }> {
    const dueBefore = new Date(now.getTime() - COLLECTION_INTERVAL_MS);

    // tenant-scope-ignore: platform sweep intentionally spans organizations so every active listening topic can schedule its own tenant-scoped read
    const topicSources = await this.prisma.listeningTopicSource.findMany({
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      select: {
        brandId: true,
        id: true,
        organizationId: true,
        topic: { select: { userId: true } },
        topicId: true,
      },
      take: LISTENING_COLLECTION_MAX_SOURCES_PER_RUN,
      where: {
        brand: { is: { isDeleted: false } },
        isDeleted: false,
        OR: [{ collectionState: 'pending' }, { updatedAt: { lte: dueBefore } }],
        organization: { is: { isDeleted: false } },
        source: { is: { isActive: true, isDeleted: false } },
        topic: { is: { isActive: true, isDeleted: false } },
      },
    });

    const items = new Map<string, ListeningTopicCollectionItem>();
    for (const topicSource of topicSources) {
      const item = items.get(topicSource.topicId);
      if (item) {
        item.topicSourceIds.push(topicSource.id);
        continue;
      }
      items.set(topicSource.topicId, {
        brandId: topicSource.brandId,
        organizationId: topicSource.organizationId,
        topicId: topicSource.topicId,
        topicSourceIds: [topicSource.id],
        userId: topicSource.topic.userId,
      });
    }
    return { items: [...items.values()] };
  }

  private async runCollection(
    request: ListeningTopicCollectionItem,
  ): Promise<ListeningTopicCollectionRunResult> {
    const topic = await this.collector.collectScoped(
      request.topicId,
      { limit: LISTENING_COLLECTION_POSTS_PER_SOURCE },
      {
        brandId: request.brandId,
        organizationId: request.organizationId,
        userId: request.userId,
      },
      request.topicSourceIds,
    );
    const failedSourceCount = (topic.sources ?? []).filter(
      (source) =>
        request.topicSourceIds.includes(source.id) &&
        (source.collectionState === 'failed' ||
          source.collectionState === 'rate_limited'),
    ).length;
    const result = {
      failedSourceCount,
      sourceCount: request.topicSourceIds.length,
      topicId: request.topicId,
    };
    this.logger.log('Listening topic collection completed', { ...result });
    return result;
  }
}
