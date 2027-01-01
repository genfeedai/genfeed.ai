import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { TurboRunSummaryService } from '@api/services/turbo-run/turbo-run-summary.service';
import {
  ContentFormat,
  IngredientCategory,
  PersistedReviewDecision,
  PublishApprovalStatus,
  ReviewDecision,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import {
  ingredientResponseIds,
  projectMediaResponse,
  TurboRunSerializer,
} from '@genfeedai/serializers';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('TurboRunSummaryService item projection', () => {
  const prisma = {
    member: { findMany: vi.fn() },
    post: { findMany: vi.fn() },
    postAnalytics: { findMany: vi.fn() },
  };
  const publishApprovalsService = {
    toPublicInterface: vi.fn(),
  };

  let service: TurboRunSummaryService;

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.post.findMany.mockResolvedValue([]);
    prisma.postAnalytics.findMany.mockResolvedValue([]);
    prisma.member.findMany.mockResolvedValue([]);
    service = new TurboRunSummaryService(
      prisma as never,
      publishApprovalsService as never,
    );
  });

  it('exposes only bounded assignee identity for org members', async () => {
    prisma.member.findMany.mockResolvedValue([
      {
        organizationId: 'org-1',
        user: {
          avatar: 'https://cdn.example.com/jane.png',
          email: 'secret@example.com',
          firstName: 'Jane',
          handle: 'jane',
          id: 'user-1',
          isDeleted: false,
          lastName: 'Doe',
          name: 'Jane Doe',
        },
      },
    ]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: [
        {
          assigneeId: 'user-1',
          format: ContentFormat.IMAGE,
          id: 'item-1',
          reviewDecision: ReviewDecision.UNSET,
          status: TurboRunItemStatus.COMPLETED,
        },
      ],
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(prisma.member.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          isDeleted: false,
          organizationId: { in: ['org-1'] },
          userId: { in: ['user-1'] },
        }),
      }),
    );
    expect(summary.items[0]?.assigneeId).toBe('user-1');
    expect(summary.items[0]?.assignee).toEqual({
      displayName: 'Jane Doe',
      handle: 'jane',
      id: 'user-1',
    });
    expect(JSON.stringify(summary.items[0]?.assignee)).not.toContain('secret');
    expect(JSON.stringify(summary.items[0]?.assignee)).not.toContain('email');
  });

  it('names the account, network and date the linked post has now', async () => {
    prisma.post.findMany.mockResolvedValue([
      {
        credentialId: 'account-1',
        id: 'post-1',
        platform: 'linkedin',
        scheduledDate: new Date('2026-08-21T09:00:00.000Z'),
      },
    ]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: [
        {
          format: ContentFormat.IMAGE,
          id: 'item-1',
          postId: 'post-1',
          status: TurboRunItemStatus.COMPLETED,
        },
      ],
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items[0]).toMatchObject({
      postCredentialId: 'account-1',
      postPlatform: 'linkedin',
      postScheduledDate: '2026-08-21T09:00:00.000Z',
    });
  });

  it('sends the first media the linked post has now, with a link that gets signed', async () => {
    const link = (id: string, category: IngredientCategory) => ({
      ingredient: { category, id },
    });
    prisma.post.findMany.mockResolvedValue([
      {
        id: 'pictured',
        ingredientLinks: [link('picture-1', IngredientCategory.IMAGE)],
      },
      {
        id: 'filmed',
        ingredientLinks: [link('clip-1', IngredientCategory.VIDEO)],
      },
      { id: 'text-only', ingredientLinks: [] },
    ]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: ['pictured', 'filmed', 'text-only'].map((postId) => ({
        format: ContentFormat.IMAGE,
        id: `item-${postId}`,
        postId,
        status: TurboRunItemStatus.COMPLETED,
      })),
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    const response = TurboRunSerializer.serialize(summary);
    expect(ingredientResponseIds(response)).toEqual(['picture-1', 'clip-1']);

    const signed = projectMediaResponse(
      response,
      ['picture-1', 'clip-1'].map((id) => ({
        grant: {
          expiresAt: null,
          id,
          purpose: 'preview' as const,
          state: 'READY' as const,
          url: `https://cdn.example.com/${id}?signed`,
        },
        ingredientId: id,
        metadataId: null,
      })),
      true,
    ) as { data: { attributes: { items: ITurboRunItem[] } } };
    const [pictured, filmed, textOnly] = signed.data.attributes.items;
    expect(pictured?.postMedia).toMatchObject({
      isVideo: false,
      url: 'https://cdn.example.com/picture-1?signed',
    });
    expect(filmed?.postMedia).toMatchObject({
      isVideo: true,
      url: 'https://cdn.example.com/clip-1?signed',
    });
    expect(textOnly?.postMedia).toBeUndefined();
  });

  it('shows the text the linked post has now, or the generated one without', async () => {
    prisma.post.findMany.mockResolvedValue([
      { description: 'The text on the page.', id: 'edited' },
      { description: ' ', id: 'empty' },
    ]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: ['edited', 'empty', 'deleted'].map((postId) => ({
        caption: 'The text as generated.',
        format: ContentFormat.IMAGE,
        id: postId,
        postId,
        status: TurboRunItemStatus.COMPLETED,
      })),
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items.map(({ caption }) => caption)).toEqual([
      'The text on the page.',
      'The text as generated.',
      'The text as generated.',
    ]);
  });

  it('tells the creative of a paid ad from a post for an account', async () => {
    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: ['campaign', 'test'].map((publishIntent) => ({
        contentRunId: 'remix-1',
        format: ContentFormat.IMAGE,
        id: publishIntent,
        publishIntent,
        status: TurboRunItemStatus.COMPLETED,
      })),
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items.map((item) => item.isAdDraft)).toEqual([true, false]);
  });

  it('omits assignee identity when membership is missing or the user is deleted', async () => {
    prisma.member.findMany.mockResolvedValue([]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: [
        {
          assigneeId: 'user-deleted',
          format: ContentFormat.IMAGE,
          id: 'item-1',
          reviewDecision: ReviewDecision.APPROVED,
          status: TurboRunItemStatus.COMPLETED,
        },
      ],
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items[0]?.assignee).toBeUndefined();
    expect(summary.items[0]?.assigneeId).toBe('user-deleted');
    expect(summary.items[0]?.reviewDecision).toBe(ReviewDecision.APPROVED);
  });

  it('preserves content-run, variant and workflow run lineage in returned Turbo run items', async () => {
    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: [
        {
          contentRunId: 'run-1',
          format: ContentFormat.VIDEO,
          id: 'item-1',
          reviewDecision: ReviewDecision.UNSET,
          status: TurboRunItemStatus.COMPLETED,
          variantId: 'variant-1',
          workflowExecutionId: 'execution-1',
        },
      ],
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items[0]).toMatchObject({
      contentRunId: 'run-1',
      variantId: 'variant-1',
      workflowExecutionId: 'execution-1',
    });
  });

  it.each([
    { state: 'published', visibility: 'public', expected: 'public' },
    { state: 'published', visibility: 'private', expected: 'private' },
    { state: 'published', visibility: 'unlisted', expected: 'unlisted' },
    { state: 'scheduled', visibility: 'public', expected: 'scheduled' },
    { state: 'failed', visibility: 'public', expected: 'failed' },
    { state: 'publishing', visibility: 'public', expected: 'processing' },
    { state: 'published', visibility: 'public', held: true, expected: 'draft' },
  ])(
    'projects $state / $visibility as $expected despite a stale stored status',
    async ({ state, visibility, held, expected }) => {
      const post = {
        id: 'post-1',
        externalId: state === 'published' ? 'external-1' : null,
        publicationDate: state === 'published' && !held ? new Date() : null,
        publishedAt: null,
        status: held ? 'public' : 'draft',
        targetExecutionState: state,
        visibility,
      };
      prisma.post.findMany.mockImplementationOnce(({ select }) => [
        Object.fromEntries(Object.entries(post).filter(([key]) => select[key])),
      ]);
      const summary = await service.toTurboRunSummary({
        id: 'run-1',
        organizationId: 'org-1',
        createdAt: new Date(),
        status: TurboRunStatus.COMPLETED,
        items: [
          {
            id: 'item-1',
            postId: 'post-1',
            format: ContentFormat.IMAGE,
            status: TurboRunItemStatus.COMPLETED,
          },
        ],
      } as never);
      expect(summary.items[0]?.postStatus).toBe(expected);
    },
  );

  const publishedApproval = {
    artifactVersionPinId: 'pin-1',
    id: 'approval-1',
    postId: 'post-1',
    status: PublishApprovalStatus.PUBLISHED,
  };

  it.each([
    { reason: 'edited', item: { versionPinId: 'pin-2' } },
    { reason: 'unapproved', item: { reviewDecision: ReviewDecision.UNSET } },
    { reason: 'unpinned', item: { versionPinId: undefined } },
    {
      reason: 'superseded',
      item: { publishApproval: { ...publishedApproval, id: 'older' } },
    },
    {
      reason: 'invalidated',
      post: {
        reviewDecision: null,
        reviewVersionPinId: null,
        publishApproval: null,
      },
    },
    {
      reason: 'queued again',
      post: {
        publishApproval: {
          ...publishedApproval,
          status: PublishApprovalStatus.QUEUED,
        },
      },
    },
  ])(
    'withholds the news receipt when the revision is $reason',
    async ({ item, post }) => {
      publishApprovalsService.toPublicInterface.mockImplementation(
        (value) => value,
      );
      prisma.post.findMany.mockResolvedValue([
        {
          id: 'post-1',
          reviewDecision: PersistedReviewDecision.APPROVED,
          reviewVersionPinId: 'pin-1',
          publishApproval: publishedApproval,
          status: 'draft',
          targetExecutionState: 'published',
          visibility: 'public',
          publishedAt: new Date(),
          externalId: 'tweet-1',
          url: 'https://x.com/genfeed/status/1',
          ...post,
        },
      ]);
      const summary = await service.toTurboRunSummary({
        id: 'run-1',
        organizationId: 'org-1',
        createdAt: new Date(),
        status: TurboRunStatus.COMPLETED,
        items: [
          {
            id: 'item-1',
            postId: 'post-1',
            format: ContentFormat.IMAGE,
            status: TurboRunItemStatus.COMPLETED,
            opportunitySourceUrl: 'https://example.com/coffee',
            reviewDecision: ReviewDecision.APPROVED,
            versionPinId: 'pin-1',
            ...item,
          },
        ],
      } as never);
      const revision = summary.items[0];
      expect(revision?.opportunitySourceUrl).toBe('https://example.com/coffee');
      expect(revision?.postExternalId).toBeUndefined();
      expect(revision?.postPublishedAt).toBeUndefined();
      expect(revision?.postUrl).toBeUndefined();
      expect(revision?.postStatus).toBeUndefined();
      expect(revision?.publishApproval?.status).not.toBe(
        PublishApprovalStatus.PUBLISHED,
      );
    },
  );

  it('reads a news story, its approved draft, receipt and metrics from one item', async () => {
    publishApprovalsService.toPublicInterface.mockImplementation(
      (value) => value,
    );
    prisma.post.findMany.mockResolvedValue([
      {
        publishApproval: publishedApproval,
        reviewDecision: PersistedReviewDecision.APPROVED,
        externalId: 'tweet-1',
        id: 'post-1',
        publishedAt: new Date('2026-08-19T12:00:00.000Z'),
        retryCount: 0,
        reviewVersionPinId: 'pin-1',
        status: 'draft',
        targetExecutionState: 'published',
        visibility: 'public',
        url: 'https://x.com/genfeed/status/1',
      },
    ]);
    prisma.postAnalytics.findMany.mockResolvedValue([
      {
        engagementRate: 4,
        postId: 'post-1',
        totalComments: 2,
        totalLikes: 30,
        totalSaves: 1,
        totalShares: 5,
        totalViews: 900,
      },
    ]);

    const summary = await service.toTurboRunSummary({
      brandId: 'brand-1',
      config: {},
      createdAt: new Date('2026-08-19T10:00:00.000Z'),
      id: 'run-1',
      items: [
        {
          format: ContentFormat.IMAGE,
          id: 'item-1',
          opportunitySourceType: 'event',
          opportunitySourceUrl: 'https://example.com/coffee',
          opportunityTopic: 'Coffee prices fall',
          postId: 'post-1',
          versionPinId: 'pin-1',
          reviewDecision: ReviewDecision.APPROVED,
          status: TurboRunItemStatus.COMPLETED,
        },
      ],
      organizationId: 'org-1',
      status: TurboRunStatus.COMPLETED,
    } as never);

    expect(summary.items[0]).toMatchObject({
      opportunitySourceUrl: 'https://example.com/coffee',
      opportunityTopic: 'Coffee prices fall',
      postExternalId: 'tweet-1',
      postId: 'post-1',
      postPublishedAt: '2026-08-19T12:00:00.000Z',
      postStatus: 'public',
      postTotalViews: 900,
      postUrl: 'https://x.com/genfeed/status/1',
      reviewDecision: ReviewDecision.APPROVED,
      versionPinId: 'pin-1',
    });
  });
});

describe('TurboRunSummaryService YouTube is available only in the Genfeed app', () => {
  const prisma = {
    member: { findMany: vi.fn() },
    post: { findMany: vi.fn() },
    postAnalytics: { findMany: vi.fn() },
  };
  const service = new TurboRunSummaryService(
    prisma as never,
    { toPublicInterface: vi.fn() } as never,
  );

  const summarize = async (
    callerContext?: Parameters<typeof runWithActionOrigin>[0],
  ) => {
    prisma.post.findMany.mockResolvedValue([]);
    prisma.member.findMany.mockResolvedValue([]);
    prisma.postAnalytics.findMany.mockClear();
    prisma.postAnalytics.findMany.mockResolvedValue([]);
    const run = () =>
      service.toTurboRunSummary({
        brandId: 'brand-1',
        config: {},
        createdAt: new Date('2026-08-19T10:00:00.000Z'),
        id: 'run-1',
        items: [
          {
            format: ContentFormat.IMAGE,
            id: 'item-1',
            postId: 'post-1',
            reviewDecision: ReviewDecision.UNSET,
            status: TurboRunItemStatus.COMPLETED,
          },
        ],
        organizationId: 'org-1',
        status: TurboRunStatus.COMPLETED,
      } as never);
    if (callerContext) await runWithActionOrigin(callerContext, run);
    else await run();
    return prisma.postAnalytics.findMany.mock.calls[0][0].where;
  };

  it.each(OUTSIDE_CALLERS)(
    'reads linked-post metrics without YouTube for %s',
    async (_caller, callerContext) => {
      expect((await summarize(callerContext)).AND).toEqual([
        { platform: { not: 'YOUTUBE' } },
      ]);
    },
  );

  it.each(IN_APP_CALLERS)(
    'reads linked-post metrics on every platform for %s',
    async (_caller, callerContext) => {
      expect((await summarize(callerContext)).AND).toEqual([{}]);
    },
  );

  it('reads linked-post metrics on every platform with no caller context', async () => {
    expect((await summarize()).AND).toEqual([{}]);
  });
});
