vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import {
  LISTENING_COLLECTION_MAX_SOURCES_PER_RUN,
  LISTENING_COLLECTION_POSTS_PER_SOURCE,
  ListeningTopicCollectionWorkflowService,
} from '@api/collections/listening-topics/services/listening-topic-collection-workflow.service';
import { LISTENING_TOPIC_COLLECTION_ACTION_IDS } from '@api/collections/listening-topics/services/listening-topic-collection-workflow-definition';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { LoggerService } from '@libs/logger/logger.service';

const now = new Date('2026-12-14T04:50:00.000Z');

function topicSource(id: string, topicId: string, tenant = '1') {
  return {
    brandId: `brand-${tenant}`,
    id,
    organizationId: `org-${tenant}`,
    topic: { userId: `user-${tenant}` },
    topicId,
  };
}

describe('ListeningTopicCollectionWorkflowService', () => {
  const logger = { log: vi.fn() } as unknown as LoggerService;
  const queue = { queueSystemWorkflow: vi.fn() };
  const runner = { registerAction: vi.fn(), registerWorkflow: vi.fn() };
  const listeningTopicSource = { findMany: vi.fn() };
  const collector = { collectScoped: vi.fn() };

  let service: ListeningTopicCollectionWorkflowService;

  beforeEach(() => {
    vi.clearAllMocks();
    queue.queueSystemWorkflow.mockResolvedValue('job-1');
    service = new ListeningTopicCollectionWorkflowService(
      { listeningTopicSource } as unknown as PrismaService,
      collector as never,
      queue as never,
      runner as never,
      logger,
    );
  });

  describe('discoverDueTopics', () => {
    it('takes a bounded number of active sources not read in the last 20 hours', async () => {
      listeningTopicSource.findMany.mockResolvedValue([]);

      await service.discoverDueTopics(now);

      expect(listeningTopicSource.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
          take: LISTENING_COLLECTION_MAX_SOURCES_PER_RUN,
          where: {
            brand: { is: { isDeleted: false } },
            isDeleted: false,
            OR: [
              { collectionState: 'pending' },
              { updatedAt: { lte: new Date('2026-12-13T08:50:00.000Z') } },
            ],
            organization: { is: { isDeleted: false } },
            source: { is: { isActive: true, isDeleted: false } },
            topic: { is: { isActive: true, isDeleted: false } },
          },
        }),
      );
    });

    it('groups the due sources by topic and keeps each tenant apart', async () => {
      listeningTopicSource.findMany.mockResolvedValue([
        topicSource('link-1', 'topic-1'),
        topicSource('link-2', 'topic-2', '2'),
        topicSource('link-3', 'topic-1'),
      ]);

      await expect(service.discoverDueTopics(now)).resolves.toEqual({
        items: [
          {
            brandId: 'brand-1',
            organizationId: 'org-1',
            topicId: 'topic-1',
            topicSourceIds: ['link-1', 'link-3'],
            userId: 'user-1',
          },
          {
            brandId: 'brand-2',
            organizationId: 'org-2',
            topicId: 'topic-2',
            topicSourceIds: ['link-2'],
            userId: 'user-2',
          },
        ],
      });
    });
  });

  describe('enqueueSweep', () => {
    it('queues nothing when no source is due', async () => {
      listeningTopicSource.findMany.mockResolvedValue([]);

      await expect(service.enqueueSweep(now)).resolves.toBeNull();
      expect(queue.queueSystemWorkflow).not.toHaveBeenCalled();
    });

    it('uses one job id per UTC day, so a repeated tick reads nothing twice', async () => {
      listeningTopicSource.findMany.mockResolvedValue([
        topicSource('link-1', 'topic-1'),
      ]);

      await service.enqueueSweep(now);
      await service.enqueueSweep(new Date('2026-12-14T23:59:00.000Z'));
      await service.enqueueSweep(new Date('2026-12-15T04:50:00.000Z'));

      const jobIds = queue.queueSystemWorkflow.mock.calls.map(
        ([, jobId]) => jobId,
      );
      expect(jobIds[0]).toBe(jobIds[1]);
      expect(jobIds[2]).not.toBe(jobIds[0]);
      expect(queue.queueSystemWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          canonicalId: 'listening-topic.collection',
          trigger: 'scheduled',
        }),
        expect.any(String),
        expect.any(Object),
      );
    });
  });

  describe('registered run action', () => {
    function runAction(request: Record<string, unknown>) {
      service.onModuleInit();
      const call = runner.registerAction.mock.calls.find(
        ([actionId]) => actionId === LISTENING_TOPIC_COLLECTION_ACTION_IDS.RUN,
      );
      if (!call) {
        throw new Error('Listening collection run action was not registered');
      }
      const handler = call[1] as (params: {
        input: Record<string, unknown>;
      }) => Promise<unknown>;
      return handler({ input: { request } });
    }

    const request = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      topicId: 'topic-1',
      topicSourceIds: ['link-1', 'link-3'],
      userId: 'user-1',
    };

    it('reads only the due sources, inside the topic’s own tenant', async () => {
      collector.collectScoped.mockResolvedValue({
        sources: [
          { collectionState: 'failed', id: 'link-1' },
          { collectionState: 'failed', id: 'link-not-requested' },
          { collectionState: 'success', id: 'link-3' },
        ],
      });

      await expect(runAction(request)).resolves.toEqual({
        failedSourceCount: 1,
        sourceCount: 2,
        topicId: 'topic-1',
      });
      expect(collector.collectScoped).toHaveBeenCalledWith(
        'topic-1',
        { limit: LISTENING_COLLECTION_POSTS_PER_SOURCE },
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        ['link-1', 'link-3'],
      );
    });

    it('surfaces the failure of a topic that went away', async () => {
      collector.collectScoped.mockRejectedValue(
        new Error('Listening topic not found'),
      );

      await expect(runAction(request)).rejects.toThrow(
        'Listening topic not found',
      );
    });
  });
});
