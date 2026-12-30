import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import {
  createInMemoryPrisma,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PostCategory,
  PostFormat,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { CronTiktokStatusService } from '@workers/crons/tiktok/cron.tiktok-status.service';
import {
  TIKTOK_STATUS_ACTION_IDS,
  TIKTOK_STATUS_WORKFLOW_IDS,
} from '@workers/crons/tiktok/tiktok-status-workflow-definition';
import { createPostTables } from '@workers/services/recurring-posts.testing';
import { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';

const NOW = new Date('2026-11-17T12:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const { FAILED, PUBLISHED, PUBLISHING, SCHEDULED } = TargetExecutionState;
const LIVE = {
  publicly_available_post_id: ['tiktok-post-1'],
  status: 'PUBLISH_COMPLETE',
};

type Action = (request: Row) => Promise<unknown>;

/**
 * One TikTok post an earlier run submitted. The reconciler, the publish-state
 * guards and the post lifecycle are real, on in-memory tables. TikTok, the
 * webhooks, the workflow queue and the finalization of a published post are
 * fakes that keep what they receive.
 */
function createWorld(columns: Row = {}, channel: Row = {}) {
  const tables = createPostTables();
  const client = createInMemoryPrisma(tables, {
    methods: { $executeRaw: async () => 0, $queryRaw: async () => [] },
  }) as { post: Record<string, (args: Row) => Promise<unknown>> };
  const prisma = asPrismaService(client as object);
  const logger = createMockLogger();
  const webhooks: Row[] = [];
  const jobs: Row[] = [];
  const finalized: unknown[] = [];
  const actions = new Map<string, Action>();
  const world = {
    /** What TikTok answers for a publish ID; throw for a refusal. */
    onStatus: async (_publishId: string): Promise<unknown> => LIVE,
    onFinalize: (): void => {},
    onQueue: (): void => {},
  };
  const credential = tables.insert('credential', {
    accessToken: EncryptionUtil.encrypt('access-token'),
    externalHandle: 'brandhandle',
    id: 'cred-1',
    isConnected: true,
    ...channel,
  });
  const addPost = (post: Row) =>
    tables.insert('post', {
      brandId: 'brand-1',
      category: PostCategory.VIDEO,
      credentialId: 'cred-1',
      description: 'Approved text',
      externalId: 'publish-1',
      format: PostFormat.STANDARD,
      organizationId: 'org-1',
      parentId: null,
      platform: CredentialPlatform.TIKTOK,
      publicationDate: null,
      publishedAt: null,
      targetExecutionState: PUBLISHING,
      targetSettings: null,
      updatedAt: new Date(NOW.getTime() - 2 * HOUR),
      url: null,
      visibility: PostVisibility.PUBLIC,
      workflowExecutionId: 'publish-run',
      ...post,
    });
  const post = addPost({ id: 'post-1', ...columns });

  const service = new CronTiktokStatusService(
    logger,
    {
      findAll: async (query: Row, { limit }: Row) => ({
        docs: await client.post.findMany({ ...query, take: limit }),
      }),
      findOne: (where: Row) =>
        client.post.findFirst({ include: { credential: true }, where }),
    } as never,
    {
      getPublishStatus: (_token: string, publishId: string) =>
        world.onStatus(publishId),
      refreshToken: async () => ({
        accessToken: EncryptionUtil.encrypt('access-token'),
      }),
    } as never,
    {
      patch: async (_id: string, data: Row) => Object.assign(credential, data),
    } as never,
    {
      registerAction: (id: string, action: Action) => actions.set(id, action),
      registerWorkflow: () => undefined,
    } as never,
    {
      queueSystemWorkflow: async (job: Row, jobId: string, options: Row) => {
        world.onQueue();
        jobs.push({ ...job, jobId, options });
      },
    } as never,
    {
      emitPostFailed: async ({ errorMessage }: Row) => {
        webhooks.push({ errorMessage, event: 'failed' });
      },
      emitPostPublished: async ({ externalProviderId, url }: Row) => {
        webhooks.push({ event: 'published', id: externalProviderId, url });
      },
    } as never,
    new SchedulerPublishStateService(
      prisma,
      logger,
      new PostLifecycleService(prisma, logger),
    ),
    {
      processPendingPublishedFinalization: async ({ id }: Row) => {
        world.onFinalize();
        finalized.push(id);
        return true;
      },
    } as never,
  );
  service.onModuleInit();
  const run = (id: string, request: unknown) => {
    const action = actions.get(id);
    if (!action) throw new Error(`${id} is not registered`);
    return action({
      input: { request },
      provenance: { executionId: 'reconcile-run' },
    });
  };

  return Object.assign(world, {
    addPost,
    credential,
    finalized,
    jobs,
    post,
    reconcile: (request: Row = {}) =>
      run(TIKTOK_STATUS_ACTION_IDS.RECONCILE, {
        maxAge: new Date(NOW.getTime() - 24 * HOUR).toISOString(),
        now: NOW.toISOString(),
        organizationId: 'org-1',
        postId: 'post-1',
        ...request,
      }),
    discover: async () =>
      (
        (await run(TIKTOK_STATUS_ACTION_IDS.DISCOVER, {
          now: NOW.toISOString(),
        })) as { items: Row[] }
      ).items,
    service,
    tables,
    webhooks,
  });
}

const refusal = (message: string, code?: string) =>
  Object.assign(new Error(message), { response: { data: { error: code } } });

describe('CronTiktokStatusService', () => {
  it('publishes a post an earlier run submitted once TikTok says it is live', async () => {
    const world = createWorld();

    await world.reconcile();

    const url = 'https://www.tiktok.com/@brandhandle/video/tiktok-post-1';
    expect(world.post).toMatchObject({
      externalId: 'tiktok-post-1',
      publishedAt: expect.any(Date),
      targetExecutionState: PUBLISHED,
      url,
      visibility: PostVisibility.PUBLIC,
      workflowExecutionId: 'reconcile-run',
    });
    expect(world.tables.table('postPublishFinalization')).toEqual([
      expect.objectContaining({
        organizationId: 'org-1',
        postId: 'post-1',
        result: expect.objectContaining({ externalId: 'tiktok-post-1', url }),
      }),
    ]);
    expect(world.webhooks).toEqual([
      { event: 'published', id: 'tiktok-post-1', url },
    ]);
    expect(world.finalized).toEqual(['post-1']);
    expect(world.jobs).toEqual([
      expect.objectContaining({
        inputValues: { credentialId: 'cred-1' },
        organizationId: 'org-1',
        source: 'publication-learning-refresh',
      }),
    ]);
  });

  it('keeps a private post private and without a made-up public link', async () => {
    const world = createWorld({ visibility: PostVisibility.PRIVATE });
    world.onStatus = async () => ({ status: 'PUBLISH_COMPLETE' });

    await world.reconcile();

    expect(world.post).toMatchObject({
      externalId: 'publish-1',
      targetExecutionState: PUBLISHED,
      url: '',
      visibility: PostVisibility.PRIVATE,
    });
  });

  it('records an Inbox delivery as a receipt, never as a published post', async () => {
    const world = createWorld();
    world.onStatus = async () => ({ status: 'SEND_TO_USER_INBOX' });

    await world.reconcile();

    expect(world.post).toMatchObject({
      externalId: 'publish-1',
      publicationDate: null,
      publishedAt: null,
      targetExecutionState: PUBLISHED,
      url: null,
    });
    expect(world.webhooks).toEqual([]);
    expect(world.finalized).toEqual([]);
    expect(world.tables.table('postPublishFinalization')).toEqual([]);
  });

  it('announces a post once when finishing it fails and is tried again', async () => {
    const world = createWorld();
    world.onFinalize = () => {
      throw new Error('Recurrence unavailable');
    };
    await world.reconcile();
    expect(world.post.targetExecutionState).toBe(PUBLISHED);

    world.onFinalize = () => {};
    await expect(world.reconcile({ finalizationPending: true })).resolves.toBe(
      true,
    );

    expect(world.webhooks).toHaveLength(1);
    expect(world.finalized).toEqual(['post-1']);
  });

  it('keeps a post published when the learning refresh cannot be queued', async () => {
    const world = createWorld();
    world.onQueue = () => {
      throw new Error('Redis unavailable');
    };

    await world.reconcile();

    expect(world.post.targetExecutionState).toBe(PUBLISHED);
    expect(world.webhooks).toHaveLength(1);
    expect(world.finalized).toEqual(['post-1']);
  });

  it.each([
    {
      name: 'TikTok rejects the video',
      error: refusal('TikTok publish failed: spam_risk_too_many_posts'),
      isConnected: true,
      message: 'spam_risk_too_many_posts',
    },
    {
      name: 'the login expired',
      error: refusal('expired', 'access_token_invalid'),
      isConnected: false,
      message:
        'TikTok authentication expired - please reconnect your TikTok account',
    },
  ])('fails a post when $name', async ({ error, isConnected, message }) => {
    const world = createWorld();
    world.onStatus = async () => {
      throw error;
    };

    await world.reconcile();

    expect(world.post).toMatchObject({
      targetError: { code: 'tiktok_publish_failed', message },
      targetExecutionState: FAILED,
    });
    expect(world.webhooks).toEqual([
      { errorMessage: message, event: 'failed' },
    ]);
    expect(world.credential.isConnected).toBe(isConnected);
    expect(world.finalized).toEqual([]);
  });

  it.each([
    [
      'waited longer than a day',
      { updatedAt: new Date(NOW.getTime() - 25 * HOUR) },
      {},
      'TikTok moderation timeout - exceeded 24 hours',
    ],
    [
      'has no login',
      {},
      { accessToken: null },
      'TikTok credential not found - please reconnect',
    ],
    [
      'has a disconnected account',
      {},
      { isConnected: false },
      'TikTok credential disconnected - please reconnect your TikTok account',
    ],
  ])(
    'fails a post without asking TikTok when it %s',
    async (_, columns, channel, message) => {
      const world = createWorld(columns, channel);
      const asked: string[] = [];
      world.onStatus = async (publishId) => asked.push(publishId);

      await world.reconcile();

      expect(world.post).toMatchObject({
        targetError: { message },
        targetExecutionState: FAILED,
      });
      expect(asked).toEqual([]);
    },
  );

  it.each([
    [
      'TikTok cannot be reached',
      async () => {
        throw new Error('socket hang up');
      },
    ],
    [
      'TikTok is still processing',
      async () => ({ status: 'PROCESSING_UPLOAD' }),
    ],
  ])('leaves a post waiting when %s', async (_, onStatus) => {
    const world = createWorld();
    world.onStatus = onStatus;

    await world.reconcile();

    expect(world.post).toMatchObject({
      externalId: 'publish-1',
      targetExecutionState: PUBLISHING,
    });
    expect(world.credential.isConnected).toBe(true);
    expect(world.webhooks).toEqual([]);
  });

  it('leaves a post alone once another run changed its publish ID', async () => {
    const world = createWorld();
    world.onStatus = async () => {
      // A newer attempt replaces the publish ID while this poll is in flight.
      world.post.externalId = 'publish-2';
      return LIVE;
    };

    await world.reconcile();

    expect(world.post).toMatchObject({
      externalId: 'publish-2',
      targetExecutionState: PUBLISHING,
    });
    expect(world.webhooks).toEqual([]);
    expect(world.jobs).toEqual([]);
  });

  it('never reads a post for another organization', async () => {
    const world = createWorld();

    await expect(world.reconcile({ organizationId: 'org-2' })).rejects.toThrow(
      'post-1 not found',
    );
    expect(world.post.targetExecutionState).toBe(PUBLISHING);
  });
});

describe('the TikTok status sweep', () => {
  it('finds posts that wait for TikTok or for their finalization', async () => {
    const world = createWorld();
    world.addPost({ id: 'finishing', targetExecutionState: PUBLISHED });
    world.addPost({ id: 'finished', targetExecutionState: PUBLISHED });
    world.tables.insert('postPublishFinalization', {
      completedAt: null,
      organizationId: 'org-1',
      postId: 'finishing',
    });
    world.tables.insert('postPublishFinalization', {
      completedAt: NOW,
      organizationId: 'org-1',
      postId: 'finished',
    });
    world.addPost({ externalId: null, id: 'not-submitted' });
    world.addPost({ id: 'deleted', isDeleted: true });
    world.addPost({ id: 'scheduled', targetExecutionState: SCHEDULED });
    world.addPost({ id: 'on-youtube', platform: CredentialPlatform.YOUTUBE });

    expect(await world.discover()).toEqual([
      expect.objectContaining({
        finalizationPending: false,
        maxAge: '2026-11-16T12:00:00.000Z',
        now: NOW.toISOString(),
        organizationId: 'org-1',
        postId: 'post-1',
      }),
      expect.objectContaining({
        finalizationPending: true,
        postId: 'finishing',
      }),
    ]);
  });

  it('queues nothing when no post waits (#5634)', async () => {
    const world = createWorld({ targetExecutionState: SCHEDULED });

    await world.service.checkPendingTiktokPosts();

    expect(world.jobs).toEqual([]);
  });

  it('queues one sweep per five minutes, which expires if it starts late', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    try {
      const world = createWorld();
      await world.service.checkPendingTiktokPosts();
      vi.setSystemTime(NOW.getTime() + 60_000);
      await world.service.checkPendingTiktokPosts();
      vi.setSystemTime(NOW.getTime() + 5 * 60_000);
      await world.service.checkPendingTiktokPosts();

      const [first, sameWindow, next] = world.jobs;
      expect(first).toMatchObject({
        canonicalId: TIKTOK_STATUS_WORKFLOW_IDS.SWEEP,
        inputValues: { request: { now: NOW.toISOString() } },
        options: { attempts: 3, expireAfterMs: 10 * 60_000 },
      });
      expect(sameWindow.jobId).toBe(first.jobId);
      expect(next.jobId).not.toBe(first.jobId);
    } finally {
      vi.useRealTimers();
    }
  });
});
