import { SocialSourceHistoryImportService } from '@api/collections/social-sources/services/social-source-history-import.service';
import { SocialSourceHistoryImportWorkflowService } from '@api/collections/social-sources/services/social-source-history-import-workflow.service';
import { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { SourceCollectorService } from '@api/services/source-collector/source-collector.service';
import type {
  CollectedSourcePost,
  SourceCollectContext,
} from '@api/services/source-collector/source-collector.types';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  type SocialPostUrlReference,
  SocialSourcePlatform,
} from '@genfeedai/contracts';
import type { SocialSourceHistoryImportWorkflowInput } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type Job = { request: SocialSourceHistoryImportWorkflowInput; state: string };
type QueueArgs = ConstructorParameters<typeof WorkflowExecutionQueueService>;
type CollectorArgs = ConstructorParameters<typeof SourceCollectorService>;
type PostsArgs = ConstructorParameters<typeof SourcePostsService>;
type RecorderArgs = ConstructorParameters<typeof ActivityRecorderService>;
type RunArgs = ConstructorParameters<
  typeof SocialSourceHistoryImportWorkflowService
>;

/**
 * One brand and its Instagram login, with the real source, post, collector,
 * import, queue and activity services. The platforms, the tables, the job
 * transport and the notification transport are fake.
 */
export function createSocialSourcesWorld() {
  const tables = createInMemoryTables({
    defaults: {
      socialSource: { isActive: true, metadata: {}, sourceType: 'account' },
    },
    relations: {
      member: { user: { from: 'userId', table: 'user', to: 'id' } },
      sourcePost: {
        source: { from: 'sourceId', table: 'socialSource', to: 'id' },
      },
    },
    unique: {
      socialSource: {
        columns: ['brandId', 'platform', 'sourceType', 'handle'],
        where: { isDeleted: false },
      },
      sourcePost: ['sourceId', 'externalId'],
    },
  });
  for (const id of ['user-1', 'user-2']) {
    tables.insert('user', { id });
    tables.insert('member', {
      id: `member ${id}`,
      isActive: true,
      organizationId: 'org-1',
      userId: id,
    });
  }
  tables.insert('brand', { id: 'brand-1', organizationId: 'org-1' });
  const credential = tables.insert('credential', {
    brandId: 'brand-1',
    externalAvatar: 'https://cdn.example.com/avatar.png',
    externalHandle: '@BrandHandle',
    externalId: 'ig-123',
    externalName: 'Brand',
    id: 'credential-1',
    isHistoryImportRequested: true,
    organizationId: 'org-1',
    platform: 'INSTAGRAM',
    userId: 'user-1',
    username: null,
  });
  const world = {
    /** What the platform answers the next reads with; throw to refuse them. */
    collect: async (): Promise<Partial<CollectedSourcePost>[]> => [],
    jobs: new Map<string, Job>(),
    /** Runs before each query; throw to make it fail. */
    onQuery: (_statement: string): void => {},
    /** The name X shows for a list, or null for a list it hides. */
    listName: 'Founders' as string | null,
    /** The collector that serves accounts and posts. */
    provider: 'brand-oauth',
    /** Every read a platform was asked for. */
    reads: [] as {
      context: SourceCollectContext;
      handle: string;
      kind: 'list' | 'post' | 'search' | 'timeline';
      platform: string;
    }[],
  };
  const faults = { error: [] as string[], warn: [] as string[] };
  const logger = createMockLogger({
    error: (message: string) => {
      faults.error.push(message);
    },
    warn: (message: string) => {
      faults.warn.push(message);
    },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $executeRaw: async () => 0,
        // Replies are comments, read with SQL; no source here has collected any.
        $queryRaw: async () => [],
      },
      onQuery: (statement) => world.onQuery(statement),
    }) as object,
  );

  const jobOf = (jobId: string, job: Job) => ({
    getState: async () => job.state,
    id: jobId,
    remove: async () => world.jobs.delete(jobId),
  });
  const otherQueue = {} as unknown as QueueArgs[0];
  const queue = new WorkflowExecutionQueueService(
    {
      // As in BullMQ, adding a known id gives the old job back.
      add: async (
        _name: string,
        data: { systemRun: { input: { inputValues: Pick<Job, 'request'> } } },
        { jobId }: { jobId: string },
      ) => {
        const job = world.jobs.get(jobId) ?? {
          request: data.systemRun.input.inputValues.request,
          state: 'waiting',
        };
        world.jobs.set(jobId, job);
        return jobOf(jobId, job);
      },
      getJob: async (jobId: string) => {
        const job = world.jobs.get(jobId);
        return job && jobOf(jobId, job);
      },
    } as unknown as QueueArgs[0],
    otherQueue,
    otherQueue,
    otherQueue,
    otherQueue,
    logger,
    {} as unknown as QueueArgs[6],
  );

  const read = async (
    kind: (typeof world.reads)[number]['kind'],
    platform: string,
    handle: string,
    context: SourceCollectContext,
  ) => {
    world.reads.push({ context, handle, kind, platform });
    const posts = await world.collect();
    return { handle, platform, posts, provider: world.provider };
  };
  const platforms = {
    canCollect: async () => true,
    collectPost: (
      { platform, postId }: SocialPostUrlReference,
      context: SourceCollectContext,
    ) => read('post', platform, postId, context),
    collectTimeline: (
      platform: string,
      handle: string,
      context: SourceCollectContext,
    ) => read('timeline', platform, handle, context),
    get name() {
      return world.provider;
    },
    platforms: Object.values(SocialSourcePlatform),
  };
  const lists = {
    canCollect: async () => true,
    collectList: (listId: string, context: SourceCollectContext) =>
      read('list', SocialSourcePlatform.TWITTER, listId, context),
    name: 'app-bearer',
    platforms: [],
    resolveListName: async () => world.listName,
  };
  const searches = {
    name: 'brand-oauth',
    search: (phrase: string, context: SourceCollectContext) =>
      read('search', SocialSourcePlatform.THREADS, phrase, context),
  };
  const noPlatform = { platforms: [] };
  const collector = new SourceCollectorService(
    logger,
    platforms as unknown as CollectorArgs[1],
    lists as unknown as CollectorArgs[2],
    noPlatform as unknown as CollectorArgs[3],
    noPlatform as unknown as CollectorArgs[4],
    noPlatform as unknown as CollectorArgs[5],
    noPlatform as unknown as CollectorArgs[6],
    noPlatform as unknown as CollectorArgs[7],
    noPlatform as unknown as CollectorArgs[8],
    noPlatform as unknown as CollectorArgs[9],
    searches as unknown as CollectorArgs[10],
  );
  const posts = new SourcePostsService(
    prisma,
    logger,
    {} as unknown as PostsArgs[2],
    {
      authorize: async () => undefined,
      refresh: async () => undefined,
    } as unknown as PostsArgs[3],
  );
  const imports = new SocialSourceHistoryImportService(
    prisma,
    new ActivityRecorderService(
      prisma,
      { enqueue: async () => undefined } as unknown as RecorderArgs[1],
      {
        publishInboxUpdate: async () => undefined,
      } as unknown as RecorderArgs[2],
      logger,
    ),
    queue,
    logger,
  );
  const sources = new SocialSourcesService(prisma, logger, posts, collector);
  const runner = new SocialSourceHistoryImportWorkflowService(
    prisma,
    imports,
    sources,
    {} as unknown as RunArgs[3],
    logger,
  );

  return Object.assign(world, {
    credential,
    /** Messages logged as an error or a warning. */
    faults,
    imports,
    /** Runs the queued import of a source, as a worker would. */
    runImport: async (sourceId: unknown) => {
      const job = world.jobs.get(`social-source-history-import-${sourceId}`);
      if (!job) throw new Error('No import is queued');
      job.state = 'active';
      try {
        const result = await runner.run(job.request);
        job.state = 'completed';
        return result;
      } catch (error: unknown) {
        job.state = 'failed';
        throw error;
      }
    },
    sources,
    store: (table: string, row: Row) =>
      tables.insert(table, {
        brandId: 'brand-1',
        organizationId: 'org-1',
        ...row,
      }),
    table: tables.table,
  });
}
