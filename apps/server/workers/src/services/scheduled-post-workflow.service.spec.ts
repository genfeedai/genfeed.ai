import {
  SCHEDULED_POST_ACTION_IDS,
  SCHEDULED_POST_WORKFLOW_ID,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { SystemWorkflowTerminalFailureHandler } from '@api/collections/workflows/system-workflow-runner.service';
import { PUBLISH_DESTINATION_DISCONNECTED_MESSAGE } from '@api/publish-approvals/publish-destination-disconnected.constants';
import { BRAND_POLICY_TEXT_TOO_LONG_DETAIL } from '@api/services/brand-publish-policy/brand-policy-check.constants';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import {
  createInMemoryPrisma,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import {
  CredentialPlatform,
  IngredientCategory,
  PublishApprovalStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { createFailedPublishResult } from '@workers/crons/posts/post-publish-error.util';
import { PostRepeatSchedulerService } from '@workers/services/post-repeat-scheduler.service';
import {
  createApprovals,
  createPostTables,
} from '@workers/services/recurring-posts.testing';
import { SCHEDULED_POST_UNSETTLED_APPROVAL_MESSAGE } from '@workers/services/scheduled-post.constants';
import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';

/** The approval's status at each moment learning was bound to a post. */
const learning = vi.hoisted(() => ({
  bind: async (_organizationId: string, _postId: string): Promise<void> => {},
}));
vi.mock(
  '@api/collections/content-learning/services/learning-artifact-binding.helper',
  () => ({
    bindLearningPublicationV1: (
      _prisma: unknown,
      organizationId: string,
      postId: string,
    ) => learning.bind(organizationId, postId),
  }),
);
vi.mock('@sentry/nestjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/nestjs')>()),
  captureException: () => {},
}));

const ORG = 'org-1';
const LEASE = '2026-08-31T10:00:00.000Z';
const { FAILED, PUBLISHED, PUBLISHING, SCHEDULED } = TargetExecutionState;
const { APPROVED, EXECUTING, QUEUED } = PublishApprovalStatus;
const NOT_ELIGIBLE = { reason: 'not_eligible', skipped: true };
const REQUEST = {
  approvalId: 'approval-1',
  operationId: 'operation-1',
  organizationId: ORG,
  postId: 'post-1',
  source: 'scheduled_sweep',
  userId: 'user-1',
  versionPinId: 'pin-1',
};

type Prisma = Record<string, Record<string, (args: Row) => Promise<Row[]>>>;
type Action = (request: {
  input: Row;
  provenance: { executionId: string };
}) => Promise<unknown>;

/**
 * The publish workflow on a stored post that repeats daily, with its approval.
 * The provider delivery and the approval service are stand-ins that keep what
 * they are told on the same rows; finding and repeating posts is real.
 */
function createWorld(post: Row = {}, approval: Row | null = {}) {
  const tables = createPostTables();
  const world = {
    /** What the provider recorded for a post that never took its result. */
    accepted: null as Row | null,
    /** An earlier provider attempt keeps the post from being failed. */
    isHeldByProvider: false,
    onActivity: (): void => {},
    onCard: (): void => {},
    onPin: (): void => {},
    onQuery: (_statement: string, _args: Row): void => {},
  };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement, args) => world.onQuery(statement, args),
  }) as Prisma;
  const activities: Row[] = [];
  const cards: Row[] = [];
  const bound: unknown[] = [];
  const approvals = createApprovals(tables);
  const logger = createMockLogger();
  const stored = tables.insert('post', {
    brandId: 'brand-1',
    campaignId: null,
    credentialId: 'credential-1',
    description: '<p>Studio &amp; day</p><p>Second line</p>',
    externalId: null,
    id: 'post-1',
    isRepeat: true,
    lastAttemptAt: null,
    maxRepeats: 5,
    organizationId: ORG,
    parentId: null,
    platform: CredentialPlatform.INSTAGRAM,
    publishApprovalId: approval && 'approval-1',
    repeatCount: 0,
    repeatFrequency: 'daily',
    repeatInterval: 1,
    scheduledDate: new Date('2026-08-31T09:00:00.000Z'),
    targetExecutionState: PUBLISHING,
    timezone: 'UTC',
    userId: 'user-1',
    ...post,
  });
  const storedApproval = tables.insert('publishApproval', {
    actorUserId: 'approver-1',
    id: 'approval-1',
    operationId: 'operation-1',
    organizationId: ORG,
    postId: 'post-1',
    status: EXECUTING,
    ...approval,
  });
  tables.insert('brand', {
    id: 'brand-1',
    label: 'Shayla',
    organizationId: ORG,
  });
  tables.insert('organization', { id: ORG, label: 'Genfeed' });
  tables.insert('credential', {
    externalHandle: 'genfeedai',
    id: 'credential-1',
    organizationId: ORG,
  });
  learning.bind = async (organizationId, postId) => {
    bound.push([organizationId, postId, storedApproval.status]);
  };

  const discovery = new ScheduledPostDiscoveryService({
    findAll: async (query: Row, { limit }: { limit: number }) => ({
      docs: await prisma.post.findMany({ ...query, take: limit }),
    }),
  } as never);
  const repeats = new PostRepeatSchedulerService(
    logger,
    {
      create: async (row: Row) => tables.insert('post', row),
      findOne: async (where: Row) =>
        (await prisma.post.findMany({ where }))[0] ?? null,
      patch: async (_id: string, changes: Row) =>
        Object.assign(stored, changes),
    } as never,
    {
      createForCurrentPost: approvals.approve,
      readApproverId: approvals.readApprover,
    } as never,
    {} as never,
    { shouldMaterialize: async () => false } as never,
  );
  const actions = new Map<string, Action>();
  let failTerminally: SystemWorkflowTerminalFailureHandler | undefined;
  const service = new ScheduledPostWorkflowService(
    {
      dispatch: async (card: Row) => {
        world.onCard();
        cards.push(card);
      },
      record: async (activity: Row) => {
        world.onActivity();
        if (activities.some(({ id }) => id === activity.id))
          throw uniqueViolation();
        activities.push(activity);
      },
    } as never,
    {
      failTerminalValidation: async (_post: Row, error: Error) => {
        const failed = createFailedPublishResult('', error.message);
        if (world.isHeldByProvider)
          return { ...failed, executionState: PUBLISHING };
        stored.targetExecutionState = FAILED;
        stored.targetError = { message: error.message };
        return failed;
      },
      persistRecordedAcceptedPublish: async (
        _post: Row,
        source: string,
        executionId: string,
      ) => {
        if (!world.accepted) return null;
        Object.assign(stored, {
          externalId: world.accepted.externalId,
          publishedBy: { executionId, source },
        });
        return world.accepted;
      },
    } as never,
    discovery,
    {
      previewUrl: ({ id }: Row, organizationId: string) =>
        `https://media.example/${organizationId}/${id}`,
    } as never,
    {
      assertAgentPublishingScope: async () => {},
      assertPublishVersionPin: async () => world.onPin(),
    } as never,
    logger,
    {
      keepScheduled: async (_post: Row, error: Row, lastAttemptAt: Date) => {
        Object.assign(stored, { lastAttemptAt, targetError: error });
        return true;
      },
      notifyPublishUnverified: async () => {},
    } as never,
    {
      claimForExecution: async () => {
        const isAlreadyPublished =
          storedApproval.status === PublishApprovalStatus.PUBLISHED;
        if (!isAlreadyPublished) storedApproval.status = EXECUTING;
        return {
          executionStartedAt: isAlreadyPublished ? null : LEASE,
          isAlreadyPublished,
        };
      },
      completeExecution: async ({
        error,
        executionStartedAt,
        isSuccessful,
      }: Row) => {
        if (executionStartedAt !== LEASE) throw new Error('Not the lease');
        storedApproval.status = isSuccessful
          ? PublishApprovalStatus.PUBLISHED
          : PublishApprovalStatus.FAILED;
        storedApproval.error = error;
      },
      markQueued: async () => {
        storedApproval.status = QUEUED;
      },
    } as never,
    asPrismaService(prisma),
    repeats,
    {
      registerAction: (id: string, action: Action) => actions.set(id, action),
      registerWorkflow: () => {},
      terminalFailures: {
        register: (id: string, fail: SystemWorkflowTerminalFailureHandler) => {
          if (id === SCHEDULED_POST_WORKFLOW_ID) failTerminally = fail;
        },
      },
    } as never,
  );
  service.onModuleInit();

  const act = async (id: string, input: Row) => {
    const action = actions.get(id);
    if (!action) throw new Error(`No action ${id}`);
    return action({
      input: { request: REQUEST, ...input },
      provenance: { executionId: 'execution-7' },
    });
  };
  return Object.assign(world, {
    activities,
    approval: storedApproval,
    bound,
    cards,
    claim: () => act(SCHEDULED_POST_ACTION_IDS.CLAIM, {}),
    fail: (workflowError = 'Nodes failed: claim-publish: Publish failed') =>
      act(SCHEDULED_POST_ACTION_IDS.FAIL, { workflowError }),
    failTerminally: async (organizationId: string) =>
      failTerminally?.({
        inputValues: { request: REQUEST },
        organizationId,
        workflowError: 'Action contract input validation failed',
      }),
    /** Ends a run that claimed the post and got this from the provider. */
    finalize: (delivery: Row = {}, claim: Row = {}) =>
      act(SCHEDULED_POST_ACTION_IDS.FINALIZE, {
        claim: {
          executionStartedAt: LEASE,
          isAlreadyPublished: false,
          ...claim,
        },
        delivery: {
          executionState: PUBLISHED,
          externalId: 'provider-1',
          platform: 'instagram',
          success: true,
          url: 'https://www.instagram.com/p/abc/',
          ...delivery,
        },
      }),
    post: stored,
    /** Finishes a publish that a status check confirmed later. */
    processPending: () =>
      service.processPendingPublishedFinalization(
        structuredClone(stored) as never,
      ),
    repeats: () =>
      tables
        .table('post')
        .filter(({ originalPostId }) => originalPostId === 'post-1'),
    tables,
  });
}

/** Adds the stored result of a publish that was confirmed later. */
const addPending = (
  { tables }: ReturnType<typeof createWorld>,
  columns: Row = {},
) =>
  tables.insert('postPublishFinalization', {
    activityCompletedAt: null,
    attempts: 0,
    completedAt: null,
    organizationId: ORG,
    postId: 'post-1',
    recurrenceCompletedAt: null,
    result: {
      executionState: PUBLISHED,
      externalId: 'tiktok-post-1',
      platform: 'tiktok',
      success: true,
      url: 'https://tiktok.example/post-1',
    },
    source: 'CronTiktokStatusService.applyStatusTransition',
    ...columns,
  });

describe('ScheduledPostWorkflowService', () => {
  describe('finalize', () => {
    it('announces a public post, sends its card and stores the next repeat', async () => {
      const world = createWorld();

      await world.finalize();

      expect(world.approval.status).toBe(PublishApprovalStatus.PUBLISHED);
      expect(world.activities).toEqual([
        expect.objectContaining({
          brandId: 'brand-1',
          entityId: 'post-1',
          id: 'post-published:post-1',
          organizationId: ORG,
          userId: 'user-1',
          value: 'Published to instagram: https://www.instagram.com/p/abc/',
        }),
      ]);
      expect(world.cards).toEqual([
        {
          // Sends the card once, however often the publish is finalized.
          deduplicationKey: 'message.post-published/post-1',
          messages: [
            {
              destination: null,
              message: {
                action: 'post_published',
                payload: {
                  accountHandle: '@genfeedai',
                  brandLabel: 'Shayla',
                  caption: 'Studio & day\n\nSecond line',
                  organizationLabel: 'Genfeed',
                  platform: 'instagram',
                  postId: 'post-1',
                  url: 'https://www.instagram.com/p/abc/',
                },
                type: 'discord',
              },
            },
          ],
          organizationId: ORG,
          source: { id: 'post-1', type: 'post' },
          topic: 'operator.alerts',
        },
      ]);
      expect(world.repeats()).toEqual([
        expect.objectContaining({
          repeatCount: 1,
          scheduledDate: new Date('2026-09-01T09:00:00.000Z'),
        }),
      ]);
    });

    it.each([
      ['is still with TikTok', { executionState: PUBLISHING }],
      ['is only a draft at the provider', { isProviderDraft: true }],
    ])('says nothing about a post that %s', async (_, delivery) => {
      const world = createWorld();

      await world.finalize(delivery);

      expect(world.approval.status).toBe(PublishApprovalStatus.PUBLISHED);
      expect(world.activities).toEqual([]);
      expect(world.cards).toEqual([]);
      expect(world.repeats()).toEqual([]);
    });

    it('stores why a delivery failed', async () => {
      const world = createWorld();

      await world.finalize({
        error: 'provider failed',
        executionState: FAILED,
        success: false,
      });

      expect(world.approval).toMatchObject({
        error: 'provider failed',
        status: PublishApprovalStatus.FAILED,
      });
      expect(world.activities).toEqual([]);
      expect(world.bound).toEqual([]);
      expect(world.repeats()).toEqual([]);
    });

    it('binds learning once the approval says published', async () => {
      const world = createWorld();

      await world.finalize();

      expect(world.bound).toEqual([
        [ORG, 'post-1', PublishApprovalStatus.PUBLISHED],
      ]);
    });

    it.each([
      [
        'the operator card',
        (world: ReturnType<typeof createWorld>, fail: () => never) => {
          world.onCard = fail;
        },
      ],
      [
        'learning',
        (_world: ReturnType<typeof createWorld>, fail: () => never) => {
          learning.bind = async () => fail();
        },
      ],
    ])('finishes the publish when %s fails', async (_, breakPart) => {
      const world = createWorld();
      breakPart(world, () => {
        throw new Error('database unavailable');
      });

      await world.finalize();

      expect(world.activities).toHaveLength(1);
      expect(world.repeats()).toHaveLength(1);
    });
  });

  describe('the picture on the operator card', () => {
    const imageUrl = async (world: ReturnType<typeof createWorld>) => {
      await world.finalize();
      const [card] = world.cards as Array<{
        messages: Array<{ message: { payload: { imageUrl?: string } } }>;
      }>;
      return card.messages[0].message.payload.imageUrl;
    };
    const addMedia = (
      { tables }: ReturnType<typeof createWorld>,
      id: string,
      columns: Row = {},
    ) =>
      tables.insert('ingredient', {
        category: IngredientCategory.VIDEO,
        id,
        organizationId: ORG,
        ...columns,
      });

    it('is the first image or video of the post that still exists', async () => {
      const world = createWorld();
      addMedia(world, 'song', { category: IngredientCategory.MUSIC });
      addMedia(world, 'deleted', { isDeleted: true });
      addMedia(world, 'foreign', { organizationId: 'org-2' });
      addMedia(world, 'second');
      addMedia(world, 'first');
      for (const [position, ingredientId] of [
        [4, 'second'],
        [3, 'first'],
        [2, 'foreign'],
        [1, 'deleted'],
        [0, 'song'],
      ] as const)
        world.tables.insert('postIngredient', {
          ingredientId,
          organizationId: ORG,
          position,
          postId: 'post-1',
        });

      expect(await imageUrl(world)).toBe('https://media.example/org-1/first');
    });

    it.each([
      [ORG, 'https://media.example/org-1/main'],
      ['org-2', undefined],
    ])(
      'is the main media of a post without a gallery, when %s owns it',
      async (organizationId, expected) => {
        const world = createWorld({ entityIngredientId: 'main' });
        addMedia(world, 'main', { organizationId });

        expect(await imageUrl(world)).toBe(expected);
      },
    );

    it('is left out for a text post and when the media cannot be read', async () => {
      expect(await imageUrl(createWorld())).toBeUndefined();

      const world = createWorld({ entityIngredientId: 'main' });
      addMedia(world, 'main');
      world.onQuery = (statement, { take }) => {
        // The card's own lookup is the one with a limit.
        if (statement === 'postIngredient.findMany' && take)
          throw new Error('database unavailable');
      };
      expect(await imageUrl(world)).toBeUndefined();
      expect(world.cards).toHaveLength(1);
    });
  });

  describe('a publish that was confirmed later', () => {
    it('is announced, repeated and closed once', async () => {
      const world = createWorld();
      const pending = addPending(world);

      expect(await world.processPending()).toBe(true);
      expect(pending).toMatchObject({
        activityCompletedAt: expect.any(Date),
        attempts: 0,
        completedAt: expect.any(Date),
        recurrenceCompletedAt: expect.any(Date),
      });

      expect(await world.processPending()).toBe(false);
      expect(world.activities.map(({ value }) => value)).toEqual([
        'Published to tiktok: https://tiktok.example/post-1',
      ]);
      expect(world.repeats()).toHaveLength(1);
    });

    it('is not announced again by the run that published it', async () => {
      const world = createWorld();
      addPending(world, { completedAt: new Date() });

      await world.finalize();

      expect(world.approval.status).toBe(PublishApprovalStatus.PUBLISHED);
      expect(world.activities).toEqual([]);
      expect(world.repeats()).toEqual([]);
    });

    it('goes on where it stopped', async () => {
      const world = createWorld();
      const pending = addPending(world);
      world.onQuery = (statement) => {
        // The first thing the repeat scheduler reads.
        if (statement === 'post.findMany')
          throw new Error('repeat unavailable');
      };

      await expect(world.processPending()).rejects.toThrow(
        'repeat unavailable',
      );
      expect(pending).toMatchObject({
        activityCompletedAt: expect.any(Date),
        attempts: 1,
        completedAt: null,
        lastError: { message: 'repeat unavailable' },
        recurrenceCompletedAt: null,
      });

      world.onQuery = () => {};
      world.onActivity = () => {
        throw new Error('announced twice');
      };
      expect(await world.processPending()).toBe(true);
      expect(world.repeats()).toHaveLength(1);
    });

    it.each([false, true])(
      'keeps the stored repeat when saving that step failed (repeat already published: %s)',
      async (isPublished) => {
        const world = createWorld();
        addPending(world);
        world.onQuery = (statement, { data }) => {
          if (
            statement === 'postPublishFinalization.updateMany' &&
            (data as Row).recurrenceCompletedAt
          )
            throw new Error('acknowledgement unavailable');
        };
        await expect(world.processPending()).rejects.toThrow(
          'acknowledgement unavailable',
        );
        world.onQuery = () => {};
        const [repeat] = world.repeats();
        if (isPublished)
          Object.assign(repeat, {
            repeatCount: 2,
            targetExecutionState: PUBLISHED,
          });

        expect(await world.processPending()).toBe(true);

        expect(world.repeats()).toEqual([repeat]);
        expect(repeat).toMatchObject({
          repeatCount: isPublished ? 2 : 1,
          scheduledDate: new Date('2026-09-01T09:00:00.000Z'),
        });
        expect(world.post.repeatCount).toBe(1);
      },
    );
  });

  describe('fail', () => {
    it.each([
      [
        'the reason without the internal step name',
        'Nodes failed: claim-publish: The account needs a new login.',
        'The account needs a new login.',
      ],
      [
        'a plain message in place of database client text',
        'Nodes failed: claim-publish: Invalid `prisma.post.findFirst()` invocation',
        'Scheduled publish workflow failed before finalization.',
      ],
    ])('stores %s', async (_, workflowError, message) => {
      const world = createWorld();

      await world.fail(workflowError);

      expect(world.post).toMatchObject({
        targetError: { message },
        targetExecutionState: FAILED,
      });
    });

    it.each([
      ['The Policy judge could not check this.', SCHEDULED],
      // The check can never read such a draft.
      [BRAND_POLICY_TEXT_TOO_LONG_DETAIL, FAILED],
    ])('leaves a post held by "%s" %s', async (detail, state) => {
      const world = createWorld(
        {
          scheduledDate: new Date(Date.now() - 60_000),
          targetExecutionState: SCHEDULED,
        },
        { status: QUEUED },
      );
      const { message } = new BrandedPublishHoldException({
        brandId: 'brand-1',
        reason: 'policy_violation',
        violations: [{ detail, rule: 'policy_judge_unavailable' }],
      });

      expect(
        await world.fail(`Nodes failed: claim-publish: ${message}`),
      ).toMatchObject({ executionState: state, success: false });
      expect(world.post.targetExecutionState).toBe(state);
      // Dated ahead, so the next sweep waits before it checks again.
      expect(world.post.lastAttemptAt).toEqual(
        state === SCHEDULED ? expect.any(Date) : null,
      );
    });

    it('tells the owner to reconnect an account whose approval was cleared', async () => {
      const world = createWorld({ targetExecutionState: SCHEDULED }, null);

      await world.fail(
        `Nodes failed: claim-publish: ${PUBLISH_DESTINATION_DISCONNECTED_MESSAGE}`,
      );

      expect(world.post).toMatchObject({
        targetError: { message: PUBLISH_DESTINATION_DISCONNECTED_MESSAGE },
        targetExecutionState: FAILED,
      });
    });

    it.each([
      ['a newer approval owns it', { id: 'approval-2' }],
      [
        'it was approved again',
        { operationId: 'operation-2', status: APPROVED },
      ],
      [
        'it was published meanwhile',
        { status: PublishApprovalStatus.PUBLISHED },
      ],
      ['its approval was cleared for another reason', null],
    ])('leaves a post alone when %s', async (_, approval) => {
      const world = createWorld(
        approval && 'id' in approval ? { publishApprovalId: approval.id } : {},
        approval,
      );

      for (const reason of [
        'Publish approval is not queued.',
        ...(approval ? [PUBLISH_DESTINATION_DISCONNECTED_MESSAGE] : []),
      ])
        expect(
          await world.fail(`Nodes failed: claim-publish: ${reason}`),
        ).toEqual(NOT_ELIGIBLE);
      expect(world.post.targetExecutionState).toBe(PUBLISHING);
    });

    it.each([
      { isDeleted: true },
      { targetExecutionState: PUBLISHED },
      { organizationId: 'org-2' },
    ])('never touches a post with %o', async (columns) => {
      const world = createWorld(columns);

      expect(await world.fail()).toEqual(NOT_ELIGIBLE);
      expect(world.post).toMatchObject(columns);
      expect(world.post.targetError).toBeUndefined();
    });

    it('is the last resort when the failure workflow failed too (#6655)', async () => {
      const world = createWorld();

      await expect(world.failTerminally('org-2')).rejects.toThrow(
        'does not belong to its tenant',
      );
      expect(world.post.targetExecutionState).toBe(PUBLISHING);

      await world.failTerminally(ORG);
      expect(world.post).toMatchObject({
        targetError: { message: 'Action contract input validation failed' },
        targetExecutionState: FAILED,
      });
    });
  });

  describe('claim', () => {
    it.each([APPROVED, QUEUED])(
      'takes a post whose approval is %s and links it to the run',
      async (status) => {
        const world = createWorld(
          { targetExecutionState: SCHEDULED },
          { status },
        );

        expect(await world.claim()).toMatchObject({
          executionStartedAt: LEASE,
          isAlreadyPublished: false,
        });
        // Delivery stores PUBLISHED only for the run the post is linked to.
        expect(world.post.workflowExecutionId).toBe('execution-7');
        expect(world.approval.status).toBe(EXECUTING);
      },
    );

    it('keeps the link of a post that is already published', async () => {
      const world = createWorld(
        { workflowExecutionId: 'execution-1' },
        { status: PublishApprovalStatus.PUBLISHED },
      );

      expect(await world.claim()).toMatchObject({ isAlreadyPublished: true });
      expect(world.post.workflowExecutionId).toBe('execution-1');
    });

    it('gives the claim back when the approved version changed', async () => {
      const world = createWorld({}, { status: QUEUED });
      world.onPin = () => {
        throw new Error('version changed');
      };

      await expect(world.claim()).rejects.toThrow('version changed');
      expect(world.approval).toMatchObject({
        error: 'version changed',
        status: PublishApprovalStatus.FAILED,
      });
      expect(world.post.workflowExecutionId).toBeUndefined();
    });
  });

  describe('a due post whose approval is already published (#10385)', () => {
    const settle = (world: ReturnType<typeof createWorld>) =>
      world.finalize(
        { externalId: null, url: '' },
        { executionStartedAt: null, isAlreadyPublished: true },
      );
    const already = { status: PublishApprovalStatus.PUBLISHED };

    it('is closed as failed when nothing proves it went out', async () => {
      const world = createWorld({ targetExecutionState: SCHEDULED }, already);

      expect(await settle(world)).toMatchObject({
        error: SCHEDULED_POST_UNSETTLED_APPROVAL_MESSAGE,
        executionState: FAILED,
        success: false,
      });
      expect(world.post).toMatchObject({
        lastAttemptAt: null,
        targetExecutionState: FAILED,
      });
    });

    it('takes the result the provider recorded', async () => {
      const world = createWorld({}, already);
      world.accepted = {
        executionState: PUBLISHING,
        externalId: 'publish-id-1',
        platform: 'tiktok',
        success: true,
        url: '',
      };

      expect(await settle(world)).toEqual(world.accepted);
      expect(world.post).toMatchObject({
        externalId: 'publish-id-1',
        publishedBy: { executionId: 'execution-7', source: 'scheduled_sweep' },
        targetExecutionState: PUBLISHING,
      });
    });

    it.each([
      ['has a provider id', { externalId: 'provider-id' }],
      ['belongs to another approval', { publishApprovalId: 'approval-2' }],
      ['is no longer due', { targetExecutionState: PUBLISHED }],
    ])('stays as it is when it %s', async (_, columns) => {
      const world = createWorld(columns, already);
      world.tables.insert('publishApproval', { id: 'approval-2' });
      const before = structuredClone(world.post);

      expect(await settle(world)).toMatchObject({
        executionState: PUBLISHED,
        success: true,
      });
      expect(world.post).toEqual(before);
    });

    it('waits when an earlier provider attempt is still open', async () => {
      const world = createWorld({}, already);
      world.isHeldByProvider = true;
      const before = Date.now();

      expect(await settle(world)).toMatchObject({
        executionState: PUBLISHING,
        success: false,
      });
      const { lastAttemptAt, targetError } = world.post;
      expect(Number(lastAttemptAt)).toBeGreaterThan(before);
      expect(targetError).toMatchObject({
        code: 'publish_outcome_unconfirmed',
      });
    });
  });
});
