import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
  SchedulerTx,
} from '@api/collections/post-groups/services/post-group.types';
import {
  createPostTable,
  type PostTableRow,
} from '@api/collections/post-groups/services/post-group-attachment-sync.testing';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import type { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import {
  applyReleaseTargetUpdates,
  GROUP_ACTION_STATES,
  type PostGroupTargetOperationDependencies,
  schedulePostGroupTarget,
  updatePostGroupTarget,
} from '@api/collections/post-groups/services/post-group-target.operations';
import { replacePostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PostLifecycleService } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostVisibility,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException } from '@nestjs/common';
import { type Mock, vi } from 'vitest';

describe('applyReleaseTargetUpdates', () => {
  const contractService = new PostGroupContractService();
  let transition: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let tx: SchedulerTx;
  let dependencies: PostGroupTargetOperationDependencies;

  beforeEach(() => {
    transition = vi.fn().mockResolvedValue({ kind: 'ok' });
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    transaction = vi.fn();
    tx = {
      post: { findMany: vi.fn().mockResolvedValue([]), updateMany },
      postGroup: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ attachments: [], id: 'group-1' }),
      },
    } as unknown as SchedulerTx;
    dependencies = {
      contractService,
      ensureReleaseForPost: vi.fn(),
      enqueueReleaseTargets: vi.fn(),
      persistenceService: new PostGroupPersistenceService(
        {} as PrismaService,
        contractService,
        {} as PostGroupReadinessService,
      ),
      postLifecycleService: { transition } as unknown as PostLifecycleService,
      prisma: asPrismaService({ $transaction: transaction }),
      publishApprovalsService: {} as PublishApprovalsService,
      readinessService: {} as PostGroupReadinessService,
      scheduledPostWorkflowQueue: {} as ScheduledPostWorkflowQueueService,
    };
  });

  it('exports the actionable target states the remaining service call sites share', () => {
    expect([...GROUP_ACTION_STATES]).toEqual([
      TargetExecutionState.DRAFT,
      TargetExecutionState.SCHEDULED,
      TargetExecutionState.PAUSED,
      TargetExecutionState.FAILED,
    ]);
  });

  it('transitions only actionable targets when the release status changes', async () => {
    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            id: 'target-scheduled',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
          makeTarget({
            id: 'target-published',
            targetExecutionState: TargetExecutionState.PUBLISHED,
          }),
        ],
        groupId: 'group-1',
        input: { status: ReleaseStatus.PAUSED },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(transition).toHaveBeenCalledTimes(1);
    expect(transition).toHaveBeenCalledWith(
      {
        actorId: 'user-1',
        groupId: 'group-1',
        mutation: {},
        nextState: TargetExecutionState.PAUSED,
        organizationId: 'org-1',
        postId: 'target-scheduled',
        reason: 'Release lifecycle updated',
      },
      tx,
    );
    expect(updateMany).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it('applies a single scoped updateMany when target fields change without a status', async () => {
    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            id: 'target-scheduled',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ],
        groupId: 'group-1',
        input: {
          baseContent: 'Updated caption',
          scheduledDate: '2026-07-09T12:00:00.000Z',
          timezone: 'Europe/Malta',
        },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(updateMany).toHaveBeenCalledWith({
      data: {
        description: 'Updated caption',
        scheduledDate: new Date('2026-07-09T12:00:00.000Z'),
        timezone: 'Europe/Malta',
      },
      where: {
        groupId: 'group-1',
        isDeleted: false,
        organizationId: 'org-1',
        parentId: null,
        targetExecutionState: {
          in: [
            TargetExecutionState.DRAFT,
            TargetExecutionState.SCHEDULED,
            TargetExecutionState.PAUSED,
            TargetExecutionState.FAILED,
          ],
        },
      },
    });
    // The caption changed and this target is already SCHEDULED (#5193):
    // `applyReleaseTargetUpdates` doesn't route a non-status update through
    // `PostLifecycleService` for the write itself, so it re-validates the
    // target directly afterward instead of leaving it SCHEDULED unchecked.
    expect(transition).toHaveBeenCalledTimes(1);
    expect(transition).toHaveBeenCalledWith(
      {
        actorId: 'user-1',
        groupId: 'group-1',
        mutation: {
          description: 'Updated caption',
          scheduledDate: new Date('2026-07-09T12:00:00.000Z'),
          timezone: 'Europe/Malta',
        },
        nextState: TargetExecutionState.SCHEDULED,
        organizationId: 'org-1',
        postId: 'target-scheduled',
        reason: 'Release lifecycle updated',
      },
      tx,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rewrites the stored text of published targets only for a published caption edit', async () => {
    const run = (isPublishedCaptionEdit: boolean) =>
      applyReleaseTargetUpdates(
        tx,
        {
          currentTargets: [
            makeTarget({
              id: 'target-published',
              targetExecutionState: TargetExecutionState.PUBLISHED,
            }),
          ],
          groupId: 'group-1',
          input: { baseContent: 'Fixed caption' },
          isPublishedCaptionEdit,
          organizationId: 'org-1',
          userId: 'user-1',
        },
        dependencies,
      );
    const publishedWrites = () =>
      updateMany.mock.calls.filter(
        ([args]) =>
          args.where.targetExecutionState === TargetExecutionState.PUBLISHED,
      );

    await run(false);
    expect(publishedWrites()).toEqual([]);

    await run(true);
    expect(publishedWrites()).toHaveLength(1);
    expect(publishedWrites()[0][0].data).toEqual({
      description: 'Fixed caption',
    });
  });

  it('resyncs each target ingredients relation when the release media changes', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'target-scheduled' });
    const findMany = vi.fn().mockResolvedValue([
      { category: IngredientCategory.IMAGE, id: 'asset-1' },
      { category: IngredientCategory.IMAGE, id: 'asset-2' },
    ]);
    tx = {
      ingredient: { findMany },
      post: { update, updateMany },
    } as unknown as SchedulerTx;

    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            id: 'target-scheduled',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ],
        groupId: 'group-1',
        input: {
          media: [{ assetId: 'asset-1' }, { assetId: 'asset-2' }],
        },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(update).toHaveBeenCalledWith({
      data: {
        category: PostCategory.IMAGE,
        ingredientLinks: replacePostIngredientLinks(['asset-1', 'asset-2']),
      },
      where: expect.objectContaining({ id: 'target-scheduled' }),
    });
    expect(findMany).toHaveBeenCalledWith({
      select: { category: true, id: true },
      where: {
        id: { in: ['asset-1', 'asset-2'] },
        OR: [
          { isDeleted: false },
          {
            postLinks: {
              some: {
                organizationId: 'org-1',
                post: {
                  groupId: 'group-1',
                  isDeleted: false,
                  organizationId: 'org-1',
                },
              },
            },
          },
        ],
        organizationId: 'org-1',
      },
    });
    expect(transition).toHaveBeenCalledTimes(1);
    expect(transition.mock.calls[0]?.[0]).toMatchObject({
      nextState: TargetExecutionState.SCHEDULED,
      postId: 'target-scheduled',
    });
  });

  it('resets a target to TEXT in the same write that removes all of its media', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'target-scheduled' });
    const findMany = vi.fn();
    tx = {
      ingredient: { findMany },
      post: { update, updateMany },
    } as unknown as SchedulerTx;

    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            category: PostCategory.IMAGE,
            id: 'target-scheduled',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ],
        groupId: 'group-1',
        input: { media: [] },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(findMany).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      data: {
        category: PostCategory.TEXT,
        ingredientLinks: replacePostIngredientLinks([]),
      },
      where: expect.objectContaining({ id: 'target-scheduled' }),
    });
  });

  it('keeps a REEL target a REEL when its replacement media is still a video', async () => {
    const update = vi.fn().mockResolvedValue({ id: 'target-reel' });
    tx = {
      ingredient: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { category: IngredientCategory.VIDEO, id: 'video-2' },
          ]),
      },
      post: { update, updateMany },
    } as unknown as SchedulerTx;

    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            category: PostCategory.REEL,
            id: 'target-reel',
            targetExecutionState: TargetExecutionState.DRAFT,
          }),
        ],
        groupId: 'group-1',
        input: { media: [{ assetId: 'video-2' }] },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(update).toHaveBeenCalledWith({
      data: {
        category: PostCategory.REEL,
        ingredientLinks: replacePostIngredientLinks(['video-2']),
      },
      where: expect.objectContaining({ id: 'target-reel' }),
    });
  });

  it('writes nothing when neither status nor target fields change', async () => {
    await applyReleaseTargetUpdates(
      tx,
      {
        currentTargets: [
          makeTarget({
            id: 'target-scheduled',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ],
        groupId: 'group-1',
        input: { title: 'New title' },
        organizationId: 'org-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(transition).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });
});

describe('schedulePostGroupTarget legacy group ids', () => {
  const contractService = new PostGroupContractService();
  const releaseId = 'release-created';
  let ensureReleaseForPost: Mock<
    PostGroupTargetOperationDependencies['ensureReleaseForPost']
  >;
  let enqueueReleaseTargets: Mock<
    PostGroupTargetOperationDependencies['enqueueReleaseTargets']
  >;
  let findGroup: ReturnType<typeof vi.fn>;
  let getGroupOrThrow: ReturnType<typeof vi.fn>;
  let getTargetOrThrow: ReturnType<typeof vi.fn>;
  let transaction: ReturnType<typeof vi.fn>;
  let dependencies: PostGroupTargetOperationDependencies;
  let tx: SchedulerTx;
  let postTable: ReturnType<typeof createPostTable>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-08T22:25:13.000Z'));
    ensureReleaseForPost = vi
      .fn<PostGroupTargetOperationDependencies['ensureReleaseForPost']>()
      .mockResolvedValue(makeRelease(releaseId));
    enqueueReleaseTargets = vi
      .fn<PostGroupTargetOperationDependencies['enqueueReleaseTargets']>()
      .mockResolvedValue(undefined);
    findGroup = vi.fn().mockResolvedValue(null);
    getGroupOrThrow = vi.fn().mockResolvedValue(makeGroup(releaseId));
    getTargetOrThrow = vi.fn().mockResolvedValue(
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    transaction = vi.fn(async (fn: (client: SchedulerTx) => unknown) => fn(tx));
    postTable = createPostTable();
    tx = postTable as unknown as SchedulerTx;
    dependencies = {
      contractService,
      ensureReleaseForPost,
      enqueueReleaseTargets,
      persistenceService: {
        getGroupOrThrow,
        getTargetOrThrow,
        hydrateWithDerivedStatus: vi
          .fn()
          .mockResolvedValue(makeRelease(releaseId)),
        resolveBrandId: vi.fn().mockResolvedValue('brand-1'),
        resolveCredentials: vi.fn().mockResolvedValue(
          new Map([
            [
              'cred-x',
              {
                brandId: 'brand-1',
                id: 'cred-x',
                isConnected: true,
                organizationId: 'org-1',
                platform: CredentialPlatform.TWITTER,
              },
            ],
          ]),
        ),
      } as unknown as PostGroupPersistenceService,
      postLifecycleService: {
        transition: vi.fn().mockResolvedValue({ kind: 'ok' }),
      } as unknown as PostLifecycleService,
      prisma: asPrismaService({
        $transaction: transaction,
        postGroup: { findFirst: findGroup },
      }),
      publishApprovalsService: {
        createForCurrentPost: vi.fn().mockResolvedValue({ id: 'approval-1' }),
      } as unknown as PublishApprovalsService,
      readinessService: {
        assertSchedulable: vi.fn(),
        assertXPostingAllowed: vi.fn().mockResolvedValue(undefined),
        resolveForCredentials: vi.fn().mockResolvedValue(new Map()),
      } as unknown as PostGroupReadinessService,
      scheduledPostWorkflowQueue: {} as ScheduledPostWorkflowQueueService,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves the comment of a draft release to SCHEDULED with its target', async () => {
    const draftComment: PostTableRow = {
      description: 'first comment',
      id: 'comment-1',
      isDeleted: false,
      label: 'Base comment',
      order: 0,
      organizationId: 'org-1',
      parentId: 'target-1',
      targetExecutionState: TargetExecutionState.DRAFT,
    };
    postTable = createPostTable([draftComment]);
    tx = postTable as unknown as SchedulerTx;
    getGroupOrThrow.mockResolvedValue({
      ...makeGroup(releaseId),
      attachments: [{ body: 'first comment', kind: 'comment' }],
      title: 'Base',
    });
    getTargetOrThrow
      .mockResolvedValueOnce(
        makeTarget({
          id: 'target-1',
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      )
      .mockResolvedValueOnce(
        makeTarget({
          id: 'target-1',
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      );

    await schedulePostGroupTarget(
      {
        groupId: releaseId,
        organizationId: 'org-1',
        scheduledDate: new Date('2026-07-09T10:00:00.000Z'),
        targetId: 'target-1',
        userId: 'user-1',
        workflowSource: 'scheduled_sweep',
      },
      dependencies,
    );

    expect(postTable.rows).toEqual([
      expect.objectContaining({
        description: 'first comment',
        id: 'comment-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
  });

  it('does not enqueue a second publish when the recovery request is replayed', async () => {
    const stopped = makeTarget({
      id: 'target-1',
      targetExecutionState: TargetExecutionState.PAUSED,
    });
    stopped.scheduledDate = new Date(1000);
    stopped.targetError = {
      code: 'schedule_approval_refused',
      message: 'Video too large',
    };
    const retry = {
      groupId: releaseId,
      organizationId: 'org-1',
      targetId: 'target-1',
      userId: 'user-1',
      scheduledDate: new Date(),
      workflowSource: 'publish_now' as const,
      recoveryFrom: {
        state: TargetExecutionState.PAUSED,
        scheduledDate: stopped.scheduledDate.toISOString(),
      },
    };
    const accepted = {
      ...stopped,
      scheduledDate: retry.scheduledDate,
      targetError: null,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    };
    getTargetOrThrow.mockResolvedValueOnce(stopped).mockResolvedValue(accepted);
    await schedulePostGroupTarget(retry, dependencies);
    await expect(
      schedulePostGroupTarget(
        { ...retry, scheduledDate: new Date(Date.now() + 1) },
        dependencies,
      ),
    ).rejects.toThrow('changed');
    expect(enqueueReleaseTargets).toHaveBeenCalledOnce();
    expect(
      dependencies.publishApprovalsService.createForCurrentPost,
    ).toHaveBeenCalledOnce();
  });

  it('resolves a legacy id before scheduling and enqueues that release', async () => {
    await schedulePostGroupTarget(
      {
        groupId: 'legacy-batch',
        organizationId: 'org-1',
        scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
        targetId: 'target-1',
        userId: 'user-1',
        workflowSource: 'publish_now',
      },
      dependencies,
    );
    await schedulePostGroupTarget(
      {
        groupId: 'legacy-batch',
        organizationId: 'org-1',
        scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
        targetId: 'target-1',
        userId: 'user-1',
        workflowSource: 'publish_now',
      },
      dependencies,
    );

    expect(findGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'legacy-batch',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(ensureReleaseForPost).toHaveBeenCalledTimes(2);
    expect(ensureReleaseForPost).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      'target-1',
    );
    expect(ensureReleaseForPost.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.mock.invocationCallOrder[0] ?? 0,
    );
    expect(getGroupOrThrow).toHaveBeenCalledWith(tx, 'org-1', releaseId);
    expect(enqueueReleaseTargets).toHaveBeenCalledWith(
      expect.objectContaining({ id: releaseId }),
      'user-1',
      ['target-1'],
      'publish_now',
    );
  });

  it('does not resolve a target in another organization', async () => {
    ensureReleaseForPost.mockRejectedValue(
      new NotFoundException('Post', 'target-1'),
    );

    await expect(
      schedulePostGroupTarget(
        {
          groupId: 'legacy-batch',
          organizationId: 'org-2',
          scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
          targetId: 'target-1',
          userId: 'user-1',
          workflowSource: 'publish_now',
        },
        dependencies,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(findGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isDeleted: false,
          organizationId: 'org-2',
        }),
      }),
    );
    expect(transaction).not.toHaveBeenCalled();
    expect(enqueueReleaseTargets).not.toHaveBeenCalled();
  });

  it('schedules a failed target again with a clean error, fresh attempts and a new approval', async () => {
    getTargetOrThrow.mockResolvedValue(
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.FAILED,
      }),
    );

    await schedulePostGroupTarget(
      {
        groupId: releaseId,
        organizationId: 'org-1',
        scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
        targetId: 'target-1',
        userId: 'user-1',
        workflowSource: 'publish_now',
      },
      dependencies,
    );

    expect(dependencies.postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        guard: expect.objectContaining({
          priorExecutionStates: [TargetExecutionState.FAILED],
        }),
        mutation: expect.objectContaining({
          lastAttemptAt: null,
          retryCount: 0,
          targetError: Prisma.JsonNull,
        }),
        nextState: TargetExecutionState.SCHEDULED,
      }),
      tx,
    );
    expect(
      dependencies.publishApprovalsService.createForCurrentPost,
    ).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'immediate', postId: 'target-1' }),
    );
    expect(enqueueReleaseTargets).toHaveBeenCalledWith(
      expect.objectContaining({ id: releaseId }),
      'user-1',
      ['target-1'],
      'publish_now',
    );
  });

  it.each([
    [PostVisibility.PRIVATE, {}, 'private'],
    [PostVisibility.PUBLIC, {}, 'public'],
    [PostVisibility.UNLISTED, null, 'unlisted'],
  ])(
    'publishes a %s YouTube draft with settings %j now as %s',
    async (visibility, targetSettings, privacyStatus) => {
      getTargetOrThrow.mockResolvedValue(
        makeTarget({
          category: PostCategory.VIDEO,
          id: 'target-1',
          ingredients: [{ category: IngredientCategory.VIDEO, id: 'video-1' }],
          platform: CredentialPlatform.YOUTUBE,
          targetExecutionState: TargetExecutionState.DRAFT,
          targetSettings,
          visibility,
        }),
      );

      await schedulePostGroupTarget(
        {
          groupId: releaseId,
          organizationId: 'org-1',
          scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
          targetId: 'target-1',
          userId: 'user-1',
          workflowSource: 'publish_now',
        },
        dependencies,
      );

      expect(dependencies.postLifecycleService.transition).toHaveBeenCalledWith(
        expect.objectContaining({
          mutation: expect.objectContaining({
            targetSettings: expect.objectContaining({ privacyStatus }),
          }),
          nextState: TargetExecutionState.SCHEDULED,
        }),
        tx,
      );
    },
  );

  it('names the refused setting in the error message', async () => {
    getTargetOrThrow.mockResolvedValue(
      makeTarget({
        category: PostCategory.VIDEO,
        id: 'target-1',
        ingredients: [{ category: IngredientCategory.VIDEO, id: 'video-1' }],
        platform: CredentialPlatform.YOUTUBE,
        targetExecutionState: TargetExecutionState.DRAFT,
        targetSettings: { privacyStatus: 'friends' },
      }),
    );

    await expect(
      schedulePostGroupTarget(
        {
          groupId: releaseId,
          organizationId: 'org-1',
          scheduledDate: new Date('2026-07-08T22:25:13.000Z'),
          targetId: 'target-1',
          userId: 'user-1',
          workflowSource: 'publish_now',
        },
        dependencies,
      ),
    ).rejects.toThrow(
      'YouTube setting Privacy must use one of: public, unlisted, private.',
    );
  });

  it('does not touch the error or attempts when a draft target is scheduled', async () => {
    await schedulePostGroupTarget(
      {
        groupId: releaseId,
        organizationId: 'org-1',
        scheduledDate: new Date('2026-07-09T10:00:00.000Z'),
        targetId: 'target-1',
        userId: 'user-1',
        workflowSource: 'scheduled_sweep',
      },
      dependencies,
    );

    const [input] = vi.mocked(dependencies.postLifecycleService.transition).mock
      .calls[0] ?? [{}];
    expect(input.mutation).not.toHaveProperty('retryCount');
    expect(input.mutation).not.toHaveProperty('targetError');
  });

  it('still refuses to schedule a published target', async () => {
    getTargetOrThrow.mockResolvedValue(
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    );

    await expect(
      schedulePostGroupTarget(
        {
          groupId: releaseId,
          organizationId: 'org-1',
          scheduledDate: new Date('2026-07-09T10:00:00.000Z'),
          targetId: 'target-1',
          userId: 'user-1',
          workflowSource: 'scheduled_sweep',
        },
        dependencies,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(dependencies.postLifecycleService.transition).not.toHaveBeenCalled();
  });

  it('404s a real release that does not contain the target', async () => {
    findGroup.mockResolvedValue({ id: 'group-other' });
    getGroupOrThrow.mockResolvedValue(makeGroup('group-other'));
    getTargetOrThrow.mockRejectedValue(
      new NotFoundException('ChannelTarget', 'target-missing'),
    );

    await expect(
      schedulePostGroupTarget(
        {
          groupId: 'group-other',
          organizationId: 'org-1',
          scheduledDate: new Date('2026-07-09T12:00:00.000Z'),
          targetId: 'target-missing',
          userId: 'user-1',
          workflowSource: 'publish_now',
        },
        dependencies,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(ensureReleaseForPost).not.toHaveBeenCalled();
    expect(enqueueReleaseTargets).not.toHaveBeenCalled();
  });
});

describe('updatePostGroupTarget approval invalidation', () => {
  const contractService = new PostGroupContractService();
  const releaseId = 'release-1';
  let invalidatePost: ReturnType<typeof vi.fn>;
  let createForCurrentPost: ReturnType<typeof vi.fn>;
  let hydrateWithDerivedStatus: ReturnType<typeof vi.fn>;
  let updateMany: ReturnType<typeof vi.fn>;
  let dependencies: PostGroupTargetOperationDependencies;

  beforeEach(() => {
    invalidatePost = vi.fn().mockResolvedValue(undefined);
    createForCurrentPost = vi.fn().mockResolvedValue({ id: 'approval-2' });
    hydrateWithDerivedStatus = vi
      .fn()
      .mockResolvedValue(makeRelease(releaseId));
    updateMany = vi.fn().mockResolvedValue({ count: 1 });
    // Channel content validation is covered by the contract service spec; this
    // suite only asserts which fields invalidate the approval.
    vi.spyOn(contractService, 'validateTargetUpdate').mockReturnValue(
      undefined,
    );
    const tx = { post: { updateMany } } as unknown as SchedulerTx;
    dependencies = {
      contractService,
      ensureReleaseForPost: vi.fn(),
      enqueueReleaseTargets: vi.fn(),
      persistenceService: {
        getGroupOrThrow: vi.fn().mockResolvedValue(makeGroup(releaseId)),
        getTargetOrThrow: vi.fn().mockResolvedValue({
          ...makeTarget({
            id: 'target-1',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
          platform: CredentialPlatform.YOUTUBE,
        }),
        hydrateWithDerivedStatus,
      } as unknown as PostGroupPersistenceService,
      postLifecycleService: {} as PostLifecycleService,
      prisma: asPrismaService({
        $transaction: vi.fn(async (fn: (client: SchedulerTx) => unknown) =>
          fn(tx),
        ),
        postGroup: { findFirst: vi.fn().mockResolvedValue({ id: releaseId }) },
      }),
      publishApprovalsService: {
        createForCurrentPost,
        invalidatePost,
      } as unknown as PublishApprovalsService,
      readinessService: {} as PostGroupReadinessService,
      scheduledPostWorkflowQueue: {} as ScheduledPostWorkflowQueueService,
    };
  });

  it('invalidates the approval when only the YouTube audience changes', async () => {
    await updatePostGroupTarget(
      {
        body: { visibility: PostVisibility.PRIVATE },
        groupId: releaseId,
        organizationId: 'org-1',
        targetId: 'target-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(invalidatePost).toHaveBeenCalledWith(
      'org-1',
      'target-1',
      expect.any(String),
      'user-1',
    );
  });

  it('keeps the approval when no protected field changes', async () => {
    await updatePostGroupTarget(
      {
        body: { order: 2 },
        groupId: releaseId,
        organizationId: 'org-1',
        targetId: 'target-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(invalidatePost).not.toHaveBeenCalled();
    expect(createForCurrentPost).not.toHaveBeenCalled();
  });

  // A scheduled post whose approval was dropped by an edit stayed "scheduled"
  // and valid, then was refused when due ("no approval for its current
  // version"). The edit now carries a new approval for the editor.
  it('approves the edited version again when the target stays scheduled', async () => {
    await updatePostGroupTarget(
      {
        body: { settings: { placement: 'feed' } },
        groupId: releaseId,
        organizationId: 'org-1',
        targetId: 'target-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(invalidatePost).toHaveBeenCalledTimes(1);
    expect(createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        mode: 'scheduled',
        organizationId: 'org-1',
        postId: 'target-1',
      }),
    );
    expect(invalidatePost.mock.invocationCallOrder[0]).toBeLessThan(
      createForCurrentPost.mock.invocationCallOrder[0],
    );
  });

  it('pauses the target and answers the failure when re-approval fails', async () => {
    const transition = vi.fn().mockResolvedValue({ kind: 'applied' });
    dependencies.postLifecycleService = {
      transition,
    } as unknown as PostLifecycleService;
    hydrateWithDerivedStatus.mockResolvedValue({
      ...makeRelease(releaseId),
      targets: [
        { executionState: TargetExecutionState.SCHEDULED, id: 'target-1' },
      ],
    });
    createForCurrentPost.mockRejectedValue(new Error('approval refused'));

    await expect(
      updatePostGroupTarget(
        {
          body: { settings: { placement: 'feed' } },
          groupId: releaseId,
          organizationId: 'org-1',
          targetId: 'target-1',
          userId: 'user-1',
        },
        dependencies,
      ),
    ).rejects.toThrow('approval refused');

    expect(transition).toHaveBeenCalledWith(
      expect.objectContaining({
        guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
        nextState: TargetExecutionState.PAUSED,
        organizationId: 'org-1',
        postId: 'target-1',
      }),
    );
  });

  it('still answers the approval failure when the pause fails too', async () => {
    dependencies.postLifecycleService = {
      transition: vi.fn().mockRejectedValue(new Error('pause failed')),
    } as unknown as PostLifecycleService;
    hydrateWithDerivedStatus.mockResolvedValue({
      ...makeRelease(releaseId),
      targets: [
        { executionState: TargetExecutionState.SCHEDULED, id: 'target-1' },
      ],
    });
    invalidatePost.mockRejectedValue(new Error('invalidate refused'));

    await expect(
      updatePostGroupTarget(
        {
          body: { settings: { placement: 'feed' } },
          groupId: releaseId,
          organizationId: 'org-1',
          targetId: 'target-1',
          userId: 'user-1',
        },
        dependencies,
      ),
    ).rejects.toThrow('invalidate refused');
  });

  it.each(OUTSIDE_CALLERS)(
    'leaves a YouTube target alone for %s',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () =>
          updatePostGroupTarget(
            {
              body: { settings: { placement: 'feed' } },
              groupId: releaseId,
              organizationId: 'org-1',
              targetId: 'target-1',
              userId: 'user-1',
            },
            dependencies,
          ),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(updateMany).not.toHaveBeenCalled();
    },
  );

  it.each(IN_APP_CALLERS)(
    'edits a YouTube target for %s',
    async (_name, caller) => {
      await runWithActionOrigin(caller, () =>
        updatePostGroupTarget(
          {
            body: { settings: { placement: 'feed' } },
            groupId: releaseId,
            organizationId: 'org-1',
            targetId: 'target-1',
            userId: 'user-1',
          },
          dependencies,
        ),
      );
      expect(updateMany).toHaveBeenCalled();
    },
  );

  it('does not approve an edited target that is not scheduled', async () => {
    hydrateWithDerivedStatus.mockResolvedValue({
      ...makeRelease(releaseId),
      targets: [
        { executionState: TargetExecutionState.PAUSED, id: 'target-1' },
      ],
    });

    await updatePostGroupTarget(
      {
        body: { settings: { placement: 'feed' } },
        groupId: releaseId,
        organizationId: 'org-1',
        targetId: 'target-1',
        userId: 'user-1',
      },
      dependencies,
    );

    expect(invalidatePost).toHaveBeenCalledTimes(1);
    expect(createForCurrentPost).not.toHaveBeenCalled();
  });
});

function makeTarget(
  overrides: Pick<SchedulerPostTarget, 'id' | 'targetExecutionState'> &
    Partial<SchedulerPostTarget>,
): SchedulerPostTarget {
  return {
    agentContextSource: null,
    agentContextVersion: null,
    agentStrategyId: null,
    agentThreadId: null,
    analyticsCollectedAt: null,
    analyticsCollectionAttemptKey: null,
    analyticsCollectionError: null,
    analyticsCollectionRequestedAt: null,
    analyticsCollectionState: 'idle',
    brandId: 'brand-1',
    campaignId: null,
    createdAt: new Date('2026-07-08T22:25:13.000Z'),
    credentialId: 'cred-x',
    externalId: null,
    externalShortcode: null,
    groupId: 'group-1',
    isDeleted: false,
    lastAttemptAt: null,
    order: 0,
    platform: 'twitter',
    publicationDate: null,
    publishedAt: null,
    publishApprovalId: null,
    analyticsFailureCount: 0,
    removedFromPlatformAt: null,
    retryCount: 0,
    scheduledDate: null,
    status: 'scheduled',
    targetAttachments: [],
    targetError: null,
    targetIdempotencyKey: null,
    targetReadiness: null,
    targetSettings: {},
    targetValidationIssues: [],
    targetValidationState: 'valid',
    timezone: 'UTC',
    updatedAt: new Date('2026-07-08T22:25:13.000Z'),
    url: null,
    visibility: PostVisibility.PUBLIC,
    workflowExecutionId: null,
    ...overrides,
  };
}

function makeGroup(id: string): SchedulerPostGroup {
  return {
    attachments: [],
    baseContent: 'Base content',
    brandId: 'brand-1',
    campaignId: null,
    createdAt: new Date('2026-07-08T22:25:13.000Z'),
    id,
    idempotencyKey: null,
    isDeleted: false,
    media: [],
    organizationId: 'org-1',
    ownerId: 'user-1',
    postingSetId: null,
    publishedAt: null,
    recurrence: null,
    rssFeedItemId: null,
    rssSourceId: null,
    scheduledAt: null,
    status: ReleaseStatus.DRAFT,
    statusTransitions: [],
    timezone: 'UTC',
    title: 'Launch note',
    updatedAt: new Date('2026-07-08T22:25:13.000Z'),
  };
}

function makeRelease(id: string): IReleaseGroup {
  return {
    id,
    organizationId: 'org-1',
    targets: [
      {
        executionState: TargetExecutionState.SCHEDULED,
        id: 'target-1',
      },
    ],
  } as IReleaseGroup;
}
