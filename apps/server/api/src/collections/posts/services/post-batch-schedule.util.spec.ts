import { tikTokWarmupSignals } from '@api/collections/credentials/services/tiktok-booking-audience.testing';
import {
  batchSchedulePosts,
  type PostBatchScheduleContext,
  type PostBatchScheduleItem,
  type PostBatchScheduleTarget,
} from '@api/collections/posts/services/post-batch-schedule.util';
import { PostApproverRequiredException } from '@api/publish-approvals/publish-approval-permission';
import { paidOrganization } from '@api/shared/testing/paid-organization.fixture';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';

describe('batchSchedulePosts channel target validation (#5193)', () => {
  // Instagram accepts an image, so the fixture ingredient (which the planner
  // categorizes as IMAGE when its own category proves no other kind) can
  // satisfy it — unlike YouTube, which needs video specifically.
  const target: PostBatchScheduleTarget = {
    credentialId: 'credential-1',
    platform: CredentialPlatform.INSTAGRAM,
  };

  function makeContext(
    existingPosts: readonly {
      category: string;
      id: string;
      parentId: string | null;
      publishApprovalId: string | null;
      targetSettings: unknown;
      visibility: string | null;
    }[],
    ingredientRows: readonly { category: string; id: string }[] = [],
    accounts: readonly { id: string; warmupSignals: unknown }[] = [],
  ): {
    context: PostBatchScheduleContext;
    updateCalls: Record<string, unknown>[];
  } {
    const updateCalls: Record<string, unknown>[] = [];
    const post = {
      findMany: vi.fn().mockResolvedValue(existingPosts),
      update: vi.fn((args: Record<string, unknown>) => {
        updateCalls.push(args);
        return { id: (args.where as { id: string }).id };
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const $transaction = vi.fn((writes: unknown[]) => Promise.resolve(writes));
    const context: PostBatchScheduleContext = {
      actorUserId: 'user-1',
      cacheTags: [],
      logger: { error: vi.fn(), log: vi.fn(), warn: vi.fn() },
      normalizeData: (data) => data as Record<string, unknown>,
      normalizeDocument: (document) => document as never,
      prisma: {
        $transaction,
        credential: { findMany: async () => accounts },
        ingredient: { findMany: vi.fn().mockResolvedValue(ingredientRows) },
        organization: paidOrganization,
        post,
      } as never,
    };
    return { context, updateCalls };
  }

  it('skips an item whose content fails the channel contract instead of scheduling it anyway', async () => {
    const { context } = makeContext([
      {
        category: PostCategory.TEXT,
        id: 'post-1',
        parentId: null,
        publishApprovalId: null,
        targetSettings: {},
        visibility: null,
      },
    ]);
    const items: PostBatchScheduleItem[] = [
      {
        // No ingredientIds: Instagram requires at least one media item, so
        // a bare-caption TEXT post can't satisfy the channel contract.
        postId: 'post-1',
        scheduledDate: '2026-11-27T14:30:00Z',
        text: 'Caption only',
      },
    ];

    const result = await batchSchedulePosts(context, items, 'org-1', target);

    expect(result.refusedTargets).toEqual([
      {
        targetId: 'post-1',
        reason: expect.stringContaining('requires at least'),
      },
    ]);
    expect(result.posts).toEqual([]);
    expect(result.missingPostIds).toEqual([]);
  });

  it('schedules an item whose media satisfies the channel contract', async () => {
    const { context } = makeContext([
      {
        category: PostCategory.TEXT,
        id: 'post-1',
        parentId: null,
        publishApprovalId: null,
        targetSettings: {},
        visibility: null,
      },
    ]);
    const items: PostBatchScheduleItem[] = [
      {
        ingredientIds: ['ingredient-1'],
        postId: 'post-1',
        scheduledDate: '2026-11-27T14:30:00Z',
        text: 'Caption with an image',
      },
    ];

    const result = await batchSchedulePosts(context, items, 'org-1', target);

    expect(result.refusedTargets).toEqual([]);
    expect(result.posts).toHaveLength(1);
  });

  it('does not let one invalid item in the batch block the rest from scheduling', async () => {
    const { context } = makeContext([
      {
        category: PostCategory.TEXT,
        id: 'post-invalid',
        parentId: null,
        publishApprovalId: null,
        targetSettings: {},
        visibility: null,
      },
      {
        category: PostCategory.TEXT,
        id: 'post-valid',
        parentId: null,
        publishApprovalId: null,
        targetSettings: {},
        visibility: null,
      },
    ]);
    const items: PostBatchScheduleItem[] = [
      {
        postId: 'post-invalid',
        scheduledDate: '2026-11-27T14:30:00Z',
        text: 'No media',
      },
      {
        ingredientIds: ['ingredient-1'],
        postId: 'post-valid',
        scheduledDate: '2026-11-27T14:30:00Z',
        text: 'Has media',
      },
    ];

    const result = await batchSchedulePosts(context, items, 'org-1', target);

    expect(result.refusedTargets).toEqual([
      {
        targetId: 'post-invalid',
        reason: expect.stringContaining('requires at least'),
      },
    ]);
    expect(result.posts.map((post) => (post as { id: string }).id)).toEqual([
      'post-valid',
    ]);
  });

  it('keeps a video item VIDEO so a video-only channel accepts it', async () => {
    const { context, updateCalls } = makeContext(
      [
        {
          category: PostCategory.TEXT,
          id: 'post-video',
          parentId: null,
          publishApprovalId: null,
          targetSettings: { privacyLevel: 'private', musicUsageAccepted: true },
          visibility: null,
        },
      ],
      [{ category: IngredientCategory.VIDEO, id: 'ingredient-video' }],
    );

    const result = await batchSchedulePosts(
      context,
      [
        {
          ingredientIds: ['ingredient-video'],
          postId: 'post-video',
          scheduledDate: '2026-11-27T14:30:00Z',
          text: 'A video',
        },
      ],
      'org-1',
      { credentialId: 'credential-1', platform: CredentialPlatform.TIKTOK },
    );

    expect(result.refusedTargets).toEqual([]);
    expect(updateCalls[0]?.data).toMatchObject({
      category: PostCategory.VIDEO,
    });
  });

  it('refuses only the posts whose TikTok level the account may not use', async () => {
    const draft = (id: string, privacyLevel: string) => ({
      category: PostCategory.VIDEO,
      id,
      parentId: null,
      publishApprovalId: null,
      targetSettings: { musicUsageAccepted: true, privacyLevel },
      visibility: null,
    });
    const { context, updateCalls } = makeContext(
      [draft('post-public', 'public'), draft('post-private', 'private')],
      [{ category: IngredientCategory.VIDEO, id: 'video-1' }],
      [
        {
          id: 'account-1',
          warmupSignals: tikTokWarmupSignals('account-1', ['SELF_ONLY']),
        },
      ],
    );

    const result = await batchSchedulePosts(
      context,
      ['post-public', 'post-private'].map((postId) => ({
        ingredientIds: ['video-1'],
        postId,
        scheduledDate: '2026-11-27T14:30:00Z',
        text: 'A video',
      })),
      'org-1',
      { credentialId: 'account-1', platform: CredentialPlatform.TIKTOK },
    );

    expect(result.refusedTargets).toEqual([
      {
        reason: expect.stringContaining('It allows: Only me.'),
        targetId: 'post-public',
      },
    ]);
    expect(updateCalls).toMatchObject([
      {
        data: { targetValidationState: 'valid' },
        where: { id: 'post-private' },
      },
    ]);
  });

  describe('with a post the person may not approve', () => {
    const makeMixedBatch = (publishApprovalsService?: unknown) => {
      const draft = {
        category: PostCategory.TEXT,
        parentId: null,
        policyViolations: [],
        publishApprovalId: null,
        reviewDecision: null,
        reviewItemId: null,
        reviewTurboRunId: null,
        targetExecutionState: TargetExecutionState.DRAFT,
        targetSettings: {},
        userId: 'user-1',
        visibility: null,
      };
      const waiting = {
        ...draft,
        id: 'post-waiting',
        reviewItemId: 'review-1',
      };
      const { context, updateCalls } = makeContext([
        waiting,
        { ...draft, id: 'post-without-media' },
        { ...draft, id: 'post-ordinary' },
      ]);
      Object.assign(context.prisma, {
        member: { findFirst: vi.fn().mockResolvedValue(null) },
        organization: {
          ...paidOrganization,
          findFirst: ({ where }: { where: { userId?: string } }) =>
            where.userId ? null : paidOrganization.findFirst(),
        },
      });
      if (publishApprovalsService)
        Object.assign(context, {
          normalizeDocument: ({ id }: { id: string }) => ({
            id,
            organizationId: 'org-1',
            scheduledDate: new Date('2031-01-01T09:00:00.000Z'),
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
          postLifecycleService: { transition: vi.fn() },
          publishApprovalsService,
        });
      const schedule = () =>
        batchSchedulePosts(
          context,
          ['post-waiting', 'post-without-media', 'post-ordinary'].map(
            (postId) => ({
              ingredientIds:
                postId === 'post-without-media' ? [] : ['ingredient-1'],
              postId,
              scheduledDate: '2026-11-27T14:30:00Z',
              text: 'Caption',
            }),
          ),
          'org-1',
          target,
        );
      return { schedule, updateCalls };
    };
    const refusedBefore = [
      {
        reason: expect.stringContaining('Your role cannot approve posts'),
        targetId: 'post-waiting',
      },
      {
        reason: expect.stringContaining('requires at least'),
        targetId: 'post-without-media',
      },
    ];

    it('schedules the rest and names every refused post', async () => {
      const { schedule, updateCalls } = makeMixedBatch();

      const refusal = await schedule().catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(PostApproverRequiredException);
      expect(refusal).toMatchObject({ refusedTargets: refusedBefore });
      expect(updateCalls.map(({ where }) => where)).toEqual([
        expect.objectContaining({ id: 'post-ordinary' }),
      ]);
    });

    it('names them too when approving another post fails', async () => {
      const { schedule } = makeMixedBatch({
        createForCurrentPost: vi
          .fn()
          .mockRejectedValue(new BadRequestException('Video too long')),
      });

      await expect(schedule()).rejects.toMatchObject({
        message: 'Video too long',
        refusedTargets: [
          ...refusedBefore,
          { reason: 'Video too long', targetId: 'post-ordinary' },
        ],
      });
    });
  });
});
