import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupIdempotencyService } from '@api/collections/post-groups/services/post-group-idempotency.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import { PostGroupReadinessService } from '@api/collections/post-groups/services/post-group-readiness.service';
import { seedReleaseListPage } from '@api/collections/post-groups/services/post-group-release-list.testing';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import { PublishingProviderSetupService } from '@api/collections/publishing-setup/services/publishing-provider-setup.service';
import { XPostingBillingGate } from '@api/common/subscriptions/x-posting-billing-gate.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PostLifecycleService } from '@api/index';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ApiKeyScope,
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostEntityModel,
  PostVisibility,
  PublishApprovalStatus,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

/**
 * Setup signals are not what these tests exercise, so every provider reads as
 * fully configured on a publicly reachable origin — readiness then reflects
 * token state alone.
 */
function buildFullyConfiguredSetupService(): PublishingProviderSetupService {
  return new PublishingProviderSetupService(
    asConfigService({
      get: (key: string) =>
        key.endsWith('_URI') || key.endsWith('_URL')
          ? 'https://app.example.com/oauth/callback'
          : `${key}-value`,
    }),
  );
}

type MockPostGroup = {
  attachments: unknown;
  baseContent: string;
  brandId: string | null;
  campaignId: string | null;
  createdAt: Date;
  id: string;
  idempotencyKey: string | null;
  isDeleted: boolean;
  media: unknown;
  organizationId: string;
  ownerId: string;
  publishedAt: Date | null;
  recurrence: unknown;
  scheduledAt: Date | null;
  status: string;
  statusTransitions: unknown;
  timezone: string;
  title: string;
  updatedAt: Date;
};

type MockCredential = {
  accessToken: string | null;
  accessTokenExpiry: Date | null;
  accessTokenSecret: string | null;
  brandId: string | null;
  id: string;
  isConnected: boolean;
  oauthToken: string | null;
  oauthTokenSecret: string | null;
  organizationId: string;
  platform: string;
  refreshToken: string | null;
  refreshTokenExpiry: Date | null;
};

type MockPostTarget = {
  agentContextSource: string | null;
  agentContextVersion: number | null;
  agentStrategyId: string | null;
  agentThreadId: string | null;
  brandId: string | null;
  category: PostCategory;
  createdAt: Date;
  credentialId: string;
  description: string;
  externalId: string | null;
  externalShortcode: string | null;
  groupId: string | null;
  id: string;
  isDeleted: boolean;
  label: string | null;
  lastAttemptAt: Date | null;
  order: number;
  organizationId: string;
  platform: string;
  publishedAt: Date | null;
  retryCount: number;
  reviewVersionPinId?: string | null;
  publishApproval?: {
    artifactVersionPinId: string;
    id: string;
    operationId: string;
  } | null;
  publishApprovalId: string | null;
  scheduledDate: Date | null;
  targetAttachments: unknown;
  targetError: unknown;
  targetExecutionState: string;
  targetIdempotencyKey: string | null;
  targetReadiness: unknown;
  targetSettings: unknown;
  targetValidationIssues: string[];
  targetValidationState: string;
  timezone: string;
  updatedAt: Date;
  url: string | null;
  userId: string;
  visibility: PostVisibility;
  workflowExecutionId: string | null;
};

describe('PostGroupsService', () => {
  let service: PostGroupsService;
  let credits: { checkOrganizationCreditsAvailable: ReturnType<typeof vi.fn> };
  let postLifecycleService: { transition: ReturnType<typeof vi.fn> };
  let postPublishQueueService: { enqueue: ReturnType<typeof vi.fn> };
  let publishApprovalsService: {
    createForCurrentPost: ReturnType<typeof vi.fn>;
    invalidatePost: ReturnType<typeof vi.fn>;
    markQueued: ReturnType<typeof vi.fn>;
    toPublicInterface: ReturnType<typeof vi.fn>;
  };
  let prisma: {
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
    agentStrategy: { findFirst: ReturnType<typeof vi.fn> };
    brand: { findFirst: ReturnType<typeof vi.fn> };
    campaign: { findFirst: ReturnType<typeof vi.fn> };
    credential: { findMany: ReturnType<typeof vi.fn> };
    ingredient: { findMany: ReturnType<typeof vi.fn> };
    post: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    postGroup: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
    postProviderPublishReceipt: { findFirst: ReturnType<typeof vi.fn> };
    publishApproval: {
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };

  const now = new Date('2026-07-08T22:25:13.000Z');

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);

    prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
      agentStrategy: { findFirst: vi.fn().mockResolvedValue(null) },
      brand: {
        findFirst: vi.fn().mockResolvedValue({ id: 'brand-1' }),
      },
      campaign: {
        findFirst: vi.fn().mockResolvedValue({ id: 'campaign-1' }),
      },
      credential: {
        findMany: vi.fn().mockResolvedValue([makeCredential()]),
      },
      ingredient: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      post: {
        create: vi.fn().mockImplementation(({ data }) =>
          // Prisma answers with the linked rows, not the nested write.
          Promise.resolve(
            makeTarget({ ...data, id: 'target-1', ingredientLinks: [] }),
          ),
        ),
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
        groupBy: vi.fn().mockResolvedValue([]),
        update: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      postGroup: {
        create: vi
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve(makeGroup({ ...data, id: 'group-1' })),
          ),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve(makeGroup({ ...data, id: 'group-1' })),
          ),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      postProviderPublishReceipt: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      publishApproval: {
        findFirst: vi.fn(),
        update: vi.fn().mockResolvedValue(undefined),
      },
    };
    credits = {
      checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
    };
    postPublishQueueService = {
      enqueue: vi.fn().mockResolvedValue('target-1'),
    };
    postLifecycleService = {
      transition: vi.fn().mockResolvedValue({
        kind: 'transitioned',
        target: { id: 'target-1' },
      }),
    };
    publishApprovalsService = {
      createForCurrentPost: vi.fn().mockResolvedValue({
        artifactVersionPinId: 'pin-1',
        id: 'approval-1',
        operationId: 'operation-1',
        provenance: {},
        status: PublishApprovalStatus.FAILED,
      }),
      invalidatePost: vi.fn().mockResolvedValue(undefined),
      markQueued: vi.fn().mockResolvedValue(undefined),
      toPublicInterface: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        // Readiness now lives in one credentials-owned service that the
        // scheduler delegates to, so the real collaborator has to be wired up.
        CredentialPublishingReadinessService,
        PostGroupContractService,
        PostGroupIdempotencyService,
        PostGroupPersistenceService,
        PostGroupReadinessService,
        PostGroupsService,
        {
          provide: PublishingProviderSetupService,
          useValue: buildFullyConfiguredSetupService(),
        },
        {
          provide: XPostingBillingGate,
          useValue: new XPostingBillingGate(credits as never),
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'GENFEEDAI_APP_URL'
                ? 'https://app.genfeed.ai'
                : undefined,
          },
        },
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
        {
          provide: PostLifecycleService,
          useValue: postLifecycleService,
        },
        {
          provide: ScheduledPostWorkflowQueueService,
          useValue: postPublishQueueService,
        },
        {
          provide: PublishApprovalsService,
          useValue: publishApprovalsService,
        },
      ],
    }).compile();

    service = module.get(PostGroupsService);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  /** The bound values of the release-list statement the service last sent. */
  function releaseListStatement(): { sql: string; values: unknown[] } {
    const call = prisma.$queryRaw.mock.calls
      .map(([statement]) => statement as { sql: string; values: unknown[] })
      .find((statement) => statement.sql.includes('release_rows'));
    if (!call) {
      throw new Error('The release list statement was not sent.');
    }
    return call;
  }

  it('parses the validated calendar window before delegating to persistence', async () => {
    await expect(
      service.list('org-1', {
        brandId: 'brand-1',
        endDate: '2026-07-27T00:00:00.000Z',
        startDate: '2026-07-20T00:00:00.000Z',
        status: [ReleaseStatus.SCHEDULED],
      }),
    ).resolves.toEqual(expect.objectContaining({ docs: [], totalDocs: 0 }));

    const { values } = releaseListStatement();
    expect(values).toEqual(
      expect.arrayContaining([
        'org-1',
        'brand-1',
        new Date('2026-07-20T00:00:00.000Z'),
        new Date('2026-07-27T00:00:00.000Z'),
        ReleaseStatus.SCHEDULED,
      ]),
    );
    // The list is one SQL statement; it never scans slim rows in the service.
    expect(prisma.postGroup.findMany).not.toHaveBeenCalled();
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });

  it('sends the target-scoped calendar filters to the release statement', async () => {
    seedReleaseListPage(
      prisma,
      [makeGroup({ scheduledAt: new Date('2026-07-21T09:00:00.000Z') })],
      [
        makeTarget({
          credentialId: 'credential-1',
          platform: CredentialPlatform.INSTAGRAM,
          targetExecutionState: TargetExecutionState.FAILED,
        }),
      ],
      [{ id: 'group-1' }],
    );

    await expect(
      service.list('org-1', {
        contentType: [PostCategory.POST],
        credentialId: ['credential-1'],
        endDate: '2026-07-27T00:00:00.000Z',
        executionState: [TargetExecutionState.FAILED],
        platform: [CredentialPlatform.INSTAGRAM],
        source: [ReleaseTargetSource.WORKFLOW],
        startDate: '2026-07-20T00:00:00.000Z',
      }),
    ).resolves.toEqual(
      expect.objectContaining({
        docs: [expect.objectContaining({ id: 'group-1' })],
        totalDocs: 1,
      }),
    );
    expect(releaseListStatement().values).toEqual(
      expect.arrayContaining([
        PostCategory.POST,
        'credential-1',
        TargetExecutionState.FAILED,
        CredentialPlatform.INSTAGRAM,
        ReleaseTargetSource.WORKFLOW,
      ]),
    );
  });

  it('hydrates a legacy ungrouped target as a one-target release', async () => {
    seedReleaseListPage(
      prisma,
      [],
      [makeTarget({ groupId: null, id: 'legacy-target-1' })],
      [{ id: 'legacy-target-1', isSynthetic: true }],
    );

    await expect(
      service.list('org-1', { limit: 20, page: 1 }),
    ).resolves.toEqual(
      expect.objectContaining({
        docs: [
          expect.objectContaining({
            id: 'legacy-target-1',
            targets: [expect.objectContaining({ id: 'legacy-target-1' })],
          }),
        ],
        totalDocs: 1,
      }),
    );
  });

  it('preserves an ungrouped video post media when wrapping it as a release', async () => {
    const media = [
      { assetId: 'ingredient-1', kind: 'video', order: 0 },
      { assetId: 'ingredient-2', kind: 'video', order: 1 },
    ];
    prisma.post.findFirst.mockResolvedValue({
      ...makeTarget({
        category: PostCategory.VIDEO,
        groupId: null,
        id: 'post-1',
        platform: CredentialPlatform.TIKTOK,
      }),
      ingredientLinks: [
        { ingredient: { id: 'ingredient-1' } },
        { ingredient: { id: 'ingredient-2' } },
      ],
    });
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup({ media }));
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        category: PostCategory.VIDEO,
        id: 'post-1',
        platform: CredentialPlatform.TIKTOK,
      }),
    ]);

    await service.ensureReleaseForPost('org-1', 'user-1', 'post-1');

    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          ingredientLinks: {
            include: { ingredient: { select: { id: true } } },
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
          },
        },
      }),
    );
    expect(prisma.postGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ media }),
      }),
    );
  });

  it('returns the winning release when a concurrent caller binds the root first', async () => {
    const ungrouped = {
      ...makeTarget({ groupId: null, id: 'post-1' }),
      ingredientLinks: [],
    };
    prisma.post.findFirst
      .mockResolvedValueOnce(ungrouped)
      .mockResolvedValueOnce({ groupId: 'group-winner' });
    prisma.post.updateMany.mockResolvedValue({ count: 0 });
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-winner' }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ groupId: 'group-winner', id: 'post-1' }),
    ]);

    const release = await service.ensureReleaseForPost(
      'org-1',
      'user-1',
      'post-1',
    );

    expect(release.id).toBe('group-winner');
    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { groupId: expect.any(String) },
        where: expect.objectContaining({
          groupId: null,
          id: 'post-1',
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('sends the publication state and the requested page window to the release statement', async () => {
    await service.list('org-1', {
      limit: 1,
      page: 3,
      publicationState: 'not-posted',
      sort: 'createdAt: -1',
    });

    const { sql, values } = releaseListStatement();
    expect(sql).toContain('NOT "isPublished"');
    expect(sql).toContain('ORDER BY "createdAt" DESC NULLS LAST');
    expect(values.slice(-2)).toEqual([1, 2]);
  });

  it('returns a release with one batched exact-target analytics summary', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
    prisma.post.findMany.mockResolvedValue([makeTarget()]);
    prisma.$queryRaw.mockResolvedValue([
      {
        brandId: 'brand-1',
        date: new Date('2026-07-21T00:00:00.000Z'),
        engagementRate: 0.14,
        id: 'analytics-1',
        organizationId: 'org-1',
        platform: CredentialPlatform.TWITTER,
        postId: 'target-1',
        totalComments: 8,
        totalLikes: 55,
        totalSaves: 3,
        totalShares: 5,
        totalViews: 1000,
        updatedAt: new Date('2026-07-21T12:30:00.000Z'),
      },
    ]);

    const result = await service.getOne('org-1', 'group-1');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(result.targets?.[0]?.analytics).toMatchObject({
      snapshot: { likes: 55, views: 1000 },
      state: 'ready',
    });
  });

  it('creates a scheduled post group and channel target idempotently from the shared contract', async () => {
    const result = await service.create(
      'org-1',
      'user-1',
      {
        baseContent: 'Launch note for X',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
            scheduledDate: '2026-07-09T12:00:00.000Z',
            settings: { replyPolicy: 'everyone' },
          },
        ],
        timezone: 'UTC',
        title: 'Launch note',
      },
      'same-request',
      {
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        workflowExecutionId: 'run-1',
        agentStrategyId: 'strategy-1',
        agentThreadId: 'thread-1',
        source: 'agent',
        sourceActionId: 'publish-card-1',
      },
    );

    expect(prisma.postGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          idempotencyKey: 'same-request',
          status: ReleaseStatus.SCHEDULED,
        }),
      }),
    );
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          agentContextSource: 'explicit',
          agentContextVersion: 3,
          workflowExecutionId: 'run-1',
          agentStrategyId: 'strategy-1',
          agentThreadId: 'thread-1',
          groupId: 'group-1',
          source: 'agent',
          sourceActionId: 'publish-card-1',
          targetExecutionState: TargetExecutionState.SCHEDULED,
          targetValidationState: TargetValidationState.VALID,
        }),
      }),
    );
    expect(result.status).toBe(ReleaseStatus.SCHEDULED);
    expect(result.targetSummary).toEqual({
      scheduled: 1,
      total: 1,
    });
  });

  it('refuses a new release with one link in two replies, unless it copies a past post', async () => {
    const create = (source: 'agent' | 'calendar-republish') =>
      service.create(
        'org-1',
        'user-1',
        {
          attachments: [
            { body: 'Make yours: genfeed.ai/christmas', kind: 'thread' },
          ],
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          status: ReleaseStatus.DRAFT,
          targets: [
            {
              attachments: [
                { body: 'https://genfeed.ai/christmas', kind: 'comment' },
              ],
              credentialId: 'cred-x',
              platform: CredentialPlatform.TWITTER,
              settings: { replyPolicy: 'everyone' },
            },
          ],
          timezone: 'UTC',
          title: 'Launch note',
        },
        undefined,
        { source },
      );

    await expect(create('agent')).rejects.toThrow(/carry the same link/);
    expect(prisma.postGroup.create).not.toHaveBeenCalled();

    await create('calendar-republish');
    expect(prisma.postGroup.create).toHaveBeenCalled();
  });

  it.each([
    CredentialPlatform.GHOST,
    CredentialPlatform.WORDPRESS,
    CredentialPlatform.MEDIUM,
    CredentialPlatform.DEV_TO,
  ])(
    'schedules a long-form %s release linked to its source article',
    async (platform) => {
      prisma.credential.findMany.mockResolvedValue([
        makeCredential({ id: 'cred-blog', platform }),
      ]);

      const result = await service.create(
        'org-1',
        'user-1',
        {
          baseContent: '<h2>Intro</h2><p>Long-form body</p>',
          brandId: 'brand-1',
          status: ReleaseStatus.SCHEDULED,
          targets: [
            {
              credentialId: 'cred-blog',
              platform,
              scheduledDate: '2026-07-09T12:00:00.000Z',
            },
          ],
          timezone: 'UTC',
          title: 'Launch notes',
        },
        undefined,
        { source: 'article', sourceArticleId: 'article-1' },
      );

      expect(prisma.post.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            entityArticleId: 'article-1',
            entityModel: PostEntityModel.ARTICLE,
            label: 'Launch notes',
            platform,
            targetExecutionState: TargetExecutionState.SCHEDULED,
            targetValidationState: TargetValidationState.VALID,
          }),
        }),
      );
      expect(result.status).toBe(ReleaseStatus.SCHEDULED);
    },
  );

  it('sets each channel target category from the linked release media', async () => {
    prisma.ingredient.findMany.mockResolvedValue([
      { category: IngredientCategory.VIDEO, id: 'video-1' },
    ]);

    await service.create('org-1', 'user-1', {
      baseContent: 'Launch video',
      brandId: 'brand-1',
      media: [{ assetId: 'video-1', kind: 'video' }],
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
          settings: { replyPolicy: 'everyone' },
        },
      ],
      timezone: 'UTC',
      title: 'Launch video',
    });

    expect(prisma.ingredient.findMany).toHaveBeenCalledWith({
      select: { category: true, id: true },
      where: {
        id: { in: ['video-1'] },
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ category: PostCategory.VIDEO }),
      }),
    );
  });

  it('refuses a release whose media is not in the organization, before any target is created', async () => {
    prisma.ingredient.findMany.mockResolvedValue([]);

    await expect(
      service.create('org-1', 'user-1', {
        baseContent: 'Launch video',
        brandId: 'brand-1',
        media: [{ assetId: 'video-of-another-org', kind: 'video' }],
        status: ReleaseStatus.DRAFT,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
            settings: { replyPolicy: 'everyone' },
          },
        ],
        timezone: 'UTC',
        title: 'Launch video',
      }),
    ).rejects.toThrow(/does not belong to your organization/);
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('creates a media-less channel target as TEXT without reading ingredients', async () => {
    await service.create('org-1', 'user-1', {
      baseContent: 'Launch note',
      brandId: 'brand-1',
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
          settings: { replyPolicy: 'everyone' },
        },
      ],
      timezone: 'UTC',
      title: 'Launch note',
    });

    expect(prisma.ingredient.findMany).not.toHaveBeenCalled();
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ category: PostCategory.TEXT }),
      }),
    );
  });

  it('persists a per-target caption override as the channel description', async () => {
    await service.create('org-1', 'user-1', {
      baseContent: 'Shared launch note',
      brandId: 'brand-1',
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          caption: 'X-specific launch note',
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
          settings: { replyPolicy: 'everyone' },
        },
      ],
      timezone: 'UTC',
      title: 'Launch note',
    });

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          description: 'X-specific launch note',
        }),
      }),
    );
  });

  it('writes the quoted X post id on the target from a post link', async () => {
    const result = await service.create('org-1', 'user-1', {
      baseContent: 'Shipped the MCP scheduler',
      brandId: 'brand-1',
      status: ReleaseStatus.SCHEDULED,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
          scheduledDate: '2026-07-09T12:00:00.000Z',
          settings: {
            quotedPost:
              'https://x.com/VincentShipsIt/status/1856322244019101979',
            replyPolicy: 'everyone',
          },
        },
      ],
      timezone: 'UTC',
      title: 'Quote note',
    });

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          quoteTweetId: '1856322244019101979',
          targetSettings: {
            quotedPost: '1856322244019101979',
            replyPolicy: 'everyone',
          },
        }),
      }),
    );
    expect(result.targets?.[0]?.settings).toEqual({
      quotedPost: '1856322244019101979',
      replyPolicy: 'everyone',
    });
  });

  it('refuses to schedule an X target whose quoted post is not an X post', async () => {
    await expect(
      service.create('org-1', 'user-1', {
        baseContent: 'Shipped the MCP scheduler',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
            scheduledDate: '2026-07-09T12:00:00.000Z',
            settings: { quotedPost: 'https://example.com/a/status/1' },
          },
        ],
        timezone: 'UTC',
        title: 'Quote note',
      }),
    ).rejects.toMatchObject({
      response: {
        detail: expect.stringContaining(
          'X quoted post must be a link to an X post',
        ),
        title: 'Invalid channel target',
      },
    });

    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('persists derived publishing readiness on every scheduled channel target', async () => {
    await service.create('org-1', 'user-1', {
      baseContent: 'Launch note for X',
      brandId: 'brand-1',
      status: ReleaseStatus.SCHEDULED,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
        },
      ],
      timezone: 'UTC',
      title: 'Launch note',
    });

    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetReadiness: expect.objectContaining({
            canSchedule: true,
            credentialId: 'cred-x',
            state: 'publish_capable',
            tokenFreshness: 'pass',
          }),
        }),
      }),
    );
  });

  it('rejects a scheduled release whose channel credential cannot publish', async () => {
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        accessTokenExpiry: new Date('2026-07-01T00:00:00.000Z'),
      }),
    ]);

    await expect(
      service.create('org-1', 'user-1', {
        baseContent: 'Launch note for X',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        timezone: 'UTC',
        title: 'Launch note',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        classification: 'expired_credential',
        credentialId: 'cred-x',
        platform: CredentialPlatform.TWITTER,
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      }),
    });

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('lets a draft release be saved with a channel credential that cannot publish', async () => {
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        accessTokenExpiry: new Date('2026-07-01T00:00:00.000Z'),
      }),
    ]);

    const result = await service.create('org-1', 'user-1', {
      baseContent: 'Launch note for X',
      brandId: 'brand-1',
      status: ReleaseStatus.DRAFT,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
        },
      ],
      timezone: 'UTC',
      title: 'Launch note',
    });

    expect(result.status).toBe(ReleaseStatus.DRAFT);
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetReadiness: expect.objectContaining({
            canSchedule: false,
            state: 'blocked',
          }),
        }),
      }),
    );
  });

  it('replays an existing idempotent group without creating duplicates', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'existing-group', idempotencyKey: 'same-request' }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ groupId: 'existing-group', id: 'target-1' }),
    ]);

    const result = await service.create(
      'org-1',
      'user-1',
      {
        baseContent: 'Launch note for X',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        timezone: 'UTC',
        title: 'Launch note',
      },
      'same-request',
    );

    expect(result.id).toBe('existing-group');
    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('returns the existing group when a concurrent create wins the idempotency key', async () => {
    prisma.postGroup.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(
        makeGroup({ id: 'winner-group', idempotencyKey: 'same-request' }),
      );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ groupId: 'winner-group', id: 'target-1' }),
    ]);
    prisma.$transaction.mockRejectedValueOnce(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );

    const result = await service.create(
      'org-1',
      'user-1',
      {
        baseContent: 'Launch note for X',
        brandId: 'brand-1',
        status: ReleaseStatus.DRAFT,
        targets: [
          { credentialId: 'cred-x', platform: CredentialPlatform.TWITTER },
        ],
        timezone: 'UTC',
        title: 'Launch note',
      },
      'same-request',
    );

    expect(result.id).toBe('winner-group');
  });

  it('waits for sibling approval checks before returning a release failure', async () => {
    vi.useRealTimers();
    let finishSibling = () => {};
    const sibling = new Promise<void>((resolve) => {
      finishSibling = resolve;
    });
    const unavailable = new Error('Policy check unavailable');
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        accessTokenExpiry: new Date('2099-09-01T00:00:00.000Z'),
      }),
      makeCredential({
        id: 'cred-y',
        accessTokenExpiry: new Date('2099-09-01T00:00:00.000Z'),
      }),
    ]);
    publishApprovalsService.createForCurrentPost
      .mockRejectedValueOnce(unavailable)
      .mockImplementationOnce(async () => {
        await sibling;
        return { id: 'approval-2' };
      });
    let hasReturned = false;
    const result = service
      .create('org-1', 'user-1', {
        baseContent: 'Launch note',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
            scheduledDate: '2099-07-09T12:00:00.000Z',
          },
          {
            credentialId: 'cred-y',
            platform: CredentialPlatform.TWITTER,
            scheduledDate: '2099-07-09T12:00:00.000Z',
          },
        ],
        timezone: 'UTC',
        title: 'Launch',
      })
      .catch((error: unknown) => {
        hasReturned = true;
        return error;
      });

    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(hasReturned).toBe(false);
    finishSibling();
    await expect(result).resolves.toBe(unavailable);
  });

  it('keeps one paused release after a failed check, then rechecks it on resume', async () => {
    const groups: MockPostGroup[] = [];
    const targets: ReturnType<typeof makeTarget>[] = [];
    prisma.postGroup.create.mockImplementation(async ({ data }) => {
      const group = makeGroup({ ...data, id: 'group-1' });
      groups.push(group);
      return group;
    });
    prisma.postGroup.findFirst.mockImplementation(
      async () => groups[0] ?? null,
    );
    prisma.post.create.mockImplementation(async ({ data }) => {
      const target = makeTarget({ ...data, id: 'target-1' });
      targets.push(target);
      return target;
    });
    prisma.post.findMany.mockImplementation(async () => targets);
    postLifecycleService.transition.mockImplementation(
      async ({ nextState }) => {
        targets[0].targetExecutionState = nextState;
        return { kind: 'transitioned', target: targets[0] };
      },
    );
    const unavailable = new BrandedPublishHoldException({
      brandId: 'brand-1',
      reason: 'policy_violation',
      violations: [
        { rule: 'policy_judge_unavailable', detail: 'Check unavailable' },
      ],
    });
    publishApprovalsService.createForCurrentPost.mockRejectedValue(unavailable);
    const body = {
      baseContent: 'Launch note',
      brandId: 'brand-1',
      status: ReleaseStatus.SCHEDULED,
      targets: [
        {
          credentialId: 'cred-x',
          platform: CredentialPlatform.TWITTER,
          scheduledDate: '2026-07-09T12:00:00.000Z',
        },
      ],
      timezone: 'UTC',
      title: 'Launch',
    };

    await expect(
      service.create('org-1', 'user-1', body, 'same-request'),
    ).rejects.toBe(unavailable);
    expect(prisma.postGroup.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          statusTransitions: expect.arrayContaining([
            expect.objectContaining({
              actorId: 'user-1',
              reason: expect.stringContaining('Approval of the release failed'),
              to: ReleaseStatus.PAUSED,
            }),
          ]),
        },
      }),
    );
    await expect(
      service.create('org-1', 'user-1', body, 'same-request'),
    ).resolves.toMatchObject({
      id: 'group-1',
      status: ReleaseStatus.PAUSED,
      targets: [{ executionState: TargetExecutionState.PAUSED }],
    });
    await expect(service.resume('org-1', 'user-1', 'group-1')).rejects.toBe(
      unavailable,
    );
    await expect(service.getOne('org-1', 'group-1')).resolves.toMatchObject({
      status: ReleaseStatus.PAUSED,
    });

    publishApprovalsService.createForCurrentPost.mockResolvedValue({
      id: 'approval-1',
    });
    await expect(
      service.resume('org-1', 'user-1', 'group-1'),
    ).resolves.toMatchObject({
      id: 'group-1',
      status: ReleaseStatus.SCHEDULED,
      targets: [{ executionState: TargetExecutionState.SCHEDULED }],
    });
    expect(groups.map(({ id }) => id)).toEqual(['group-1']);
    expect(targets.map(({ id }) => id)).toEqual(['target-1']);
  });

  it('keeps an approved sibling scheduled and identifies each refused target', async () => {
    const targets = ['ok', 'held', 'video'].map((id) =>
      makeTarget({ id, targetExecutionState: TargetExecutionState.PAUSED }),
    );
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup({ id: 'group-1' }));
    prisma.post.findMany.mockImplementation(async () => targets);
    postLifecycleService.transition.mockImplementation(
      async ({ postId, nextState, error }) => {
        const target = targets.find((t) => t.id === postId);
        if (target) {
          target.targetExecutionState = nextState;
          target.targetError = error;
        }
        return { kind: 'transitioned', target };
      },
    );
    publishApprovalsService.createForCurrentPost.mockImplementation(
      async ({ postId }) => {
        if (postId !== 'ok')
          throw new BadRequestException(
            postId === 'held'
              ? 'A member must approve this post.'
              : 'The video is too long.',
          );
        return { id: 'approved' };
      },
    );
    await expect(
      service.resume('org-1', 'user-1', 'group-1'),
    ).rejects.toMatchObject({
      refusedTargets: [
        { targetId: 'held', reason: 'A member must approve this post.' },
        { targetId: 'video', reason: 'The video is too long.' },
      ],
    });
    expect(targets.map((t) => t.targetExecutionState)).toEqual([
      TargetExecutionState.SCHEDULED,
      TargetExecutionState.PAUSED,
      TargetExecutionState.PAUSED,
    ]);
    expect(targets[1].targetError).toMatchObject({
      code: 'schedule_approval_refused',
      message: 'A member must approve this post.',
    });
  });

  it('resumes and approves only the named target, and leaves a held sibling paused', async () => {
    const group = makeGroup({ id: 'group-1' });
    const targets = ['target-1', 'target-2'].map((id) =>
      makeTarget({
        id,
        targetExecutionState: TargetExecutionState.PAUSED,
      }),
    );
    prisma.postGroup.findFirst.mockImplementation(async () => group);
    prisma.post.findMany.mockImplementation(async () => targets);
    postLifecycleService.transition.mockImplementation(
      async ({ nextState, postId }) => {
        const target = targets.find(({ id }) => id === postId);
        if (target) target.targetExecutionState = nextState;
        return { kind: 'transitioned', target };
      },
    );
    publishApprovalsService.createForCurrentPost.mockResolvedValue({
      id: 'approval-1',
    });

    await service.resume('org-1', 'user-1', 'group-1', 'target-1');

    expect(targets.map((target) => target.targetExecutionState)).toEqual([
      TargetExecutionState.SCHEDULED,
      TargetExecutionState.PAUSED,
    ]);
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledTimes(
      1,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({ postId: 'target-1' }),
    );
  });

  it('does not approve a sibling that is already scheduled when it resumes one target', async () => {
    const group = makeGroup({ id: 'group-1' });
    const targets = [
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PAUSED,
      }),
      makeTarget({
        id: 'target-2',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ];
    prisma.postGroup.findFirst.mockImplementation(async () => group);
    prisma.post.findMany.mockImplementation(async () => targets);
    postLifecycleService.transition.mockImplementation(
      async ({ nextState, postId }) => {
        const target = targets.find(({ id }) => id === postId);
        if (target) target.targetExecutionState = nextState;
        return { kind: 'transitioned', target };
      },
    );
    publishApprovalsService.createForCurrentPost.mockResolvedValue({
      id: 'approval-1',
    });

    await service.resume('org-1', 'user-1', 'group-1', 'target-1');

    // The sibling was scheduled before: approving it again here would put this
    // member's approval on a post they did not review.
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledTimes(
      1,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({ postId: 'target-1' }),
    );
  });

  it('refuses to resume a target that is not in the release', async () => {
    const group = makeGroup({ id: 'group-1' });
    const targets = [
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PAUSED,
      }),
    ];
    prisma.postGroup.findFirst.mockImplementation(async () => group);
    prisma.post.findMany.mockImplementation(async () => targets);

    await expect(
      service.resume('org-1', 'user-1', 'group-1', 'someone-elses-post'),
    ).rejects.toThrow();
    expect(postLifecycleService.transition).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects a posts:draft API key before scheduled writes', async () => {
    await expect(
      service.create(
        'org-1',
        'user-1',
        {
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          status: ReleaseStatus.SCHEDULED,
          targets: [
            {
              credentialId: 'cred-x',
              platform: CredentialPlatform.TWITTER,
            },
          ],
          timezone: 'UTC',
          title: 'Launch note',
        },
        undefined,
        undefined,
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('rejects an inferred schedule with a posts:draft API key before writes', async () => {
    await expect(
      service.create(
        'org-1',
        'user-1',
        {
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          scheduledDate: '2026-07-09T12:00:00.000Z',
          targets: [
            {
              credentialId: 'cred-x',
              platform: CredentialPlatform.TWITTER,
            },
          ],
          timezone: 'UTC',
          title: 'Launch note',
        },
        undefined,
        undefined,
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_SCHEDULE],
      }),
    });

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('rejects a draft-scoped replay of an existing scheduled release', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        id: 'existing-group',
        idempotencyKey: 'same-request',
        status: ReleaseStatus.SCHEDULED,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ groupId: 'existing-group', id: 'target-1' }),
    ]);

    await expect(
      service.create(
        'org-1',
        'user-1',
        {
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          status: ReleaseStatus.DRAFT,
          targets: [
            {
              credentialId: 'cred-x',
              platform: CredentialPlatform.TWITTER,
            },
          ],
          timezone: 'UTC',
          title: 'Launch note',
        },
        'same-request',
        undefined,
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });

    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('requires publish scope to replay an existing published release', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        id: 'existing-group',
        idempotencyKey: 'same-request',
        status: ReleaseStatus.PUBLISHED,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'existing-group',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ]);

    await expect(
      service.create(
        'org-1',
        'user-1',
        {
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          status: ReleaseStatus.DRAFT,
          targets: [
            {
              credentialId: 'cred-x',
              platform: CredentialPlatform.TWITTER,
            },
          ],
          timezone: 'UTC',
          title: 'Launch note',
        },
        'same-request',
        undefined,
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_SCHEDULE] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_PUBLISH],
      }),
    });

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('rejects draft-scoped edits to an existing scheduled release', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ targetExecutionState: TargetExecutionState.SCHEDULED }),
    ]);

    await expect(
      service.update(
        'org-1',
        'user-1',
        'group-1',
        { title: 'Changed title' },
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });

    expect(prisma.postGroup.update).not.toHaveBeenCalled();
  });

  // A scheduled post whose approval was dropped by an edit stayed "scheduled"
  // and valid, then was refused when due ("no approval for its current
  // version"). An edit to a post that stays scheduled approves it again.
  it('approves a scheduled release again after its content is edited', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);

    await service.update('org-1', 'user-1', 'group-1', {
      baseContent: 'Edited caption',
    });

    expect(publishApprovalsService.invalidatePost).toHaveBeenCalledWith(
      'org-1',
      'target-1',
      expect.any(String),
      'user-1',
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'user-1',
        mode: 'scheduled',
        organizationId: 'org-1',
        postId: 'target-1',
      }),
    );
  });

  it('lets a posts:draft key fix the caption of a release that already published, without re-queueing', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.PUBLISHED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
    ]);

    await service.update(
      'org-1',
      'user-1',
      'group-1',
      { baseContent: 'I am feeling observed.' },
      { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
    );

    expect(prisma.postGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { baseContent: 'I am feeling observed.' },
      }),
    );
    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { description: 'I am feeling observed.' },
      }),
    );
    expect(publishApprovalsService.invalidatePost).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('keeps the stored text of a published target when a caption edit retries a failed one', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.PARTIALLY_PUBLISHED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        id: 'target-instagram',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
      makeTarget({
        id: 'target-x',
        targetExecutionState: TargetExecutionState.FAILED,
      }),
    ]);

    await service.update(
      'org-1',
      'user-1',
      'group-1',
      { baseContent: 'Shorter caption' },
      { isApiKey: true, scopes: [ApiKeyScope.POSTS_PUBLISH] },
    );

    const publishedWrites = prisma.post.updateMany.mock.calls.filter(([args]) =>
      JSON.stringify(args.where).includes(TargetExecutionState.PUBLISHED),
    );
    expect(publishedWrites).toEqual([]);
  });

  it('still requires publish scope when an edit of a published release changes more than its text', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.PUBLISHED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({ targetExecutionState: TargetExecutionState.PUBLISHED }),
    ]);

    await expect(
      service.update(
        'org-1',
        'user-1',
        'group-1',
        { baseContent: 'Changed', media: [] },
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });

    expect(prisma.postGroup.update).not.toHaveBeenCalled();
  });

  it('does not approve a draft release when its content is edited', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    ]);

    await service.update('org-1', 'user-1', 'group-1', {
      baseContent: 'Edited caption',
    });

    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects campaign updates outside the release organization and brand', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ campaignId: null, id: 'group-1' }),
    );
    prisma.campaign.findFirst.mockResolvedValue(null);

    await expect(
      service.update('org-1', 'user-1', 'group-1', {
        campaignId: 'campaign-1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.campaign.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        brandId: 'brand-1',
        id: 'campaign-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(prisma.postGroup.update).not.toHaveBeenCalled();
  });

  it('rejects target mutations without the schedule scope before reading data', async () => {
    await expect(
      service.updateTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        { timezone: 'Europe/Malta' },
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_DRAFT] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });

    expect(prisma.postGroup.findFirst).not.toHaveBeenCalled();
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
  });

  it('does not let a schedule-scoped key forge a published target state', async () => {
    await expect(
      service.updateTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        { executionState: TargetExecutionState.PUBLISHED },
        { isApiKey: true, scopes: [ApiKeyScope.POSTS_SCHEDULE] },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
        requiredScopes: [ApiKeyScope.POSTS_PUBLISH],
      }),
    });

    expect(prisma.postGroup.findFirst).not.toHaveBeenCalled();
    expect(prisma.post.findFirst).not.toHaveBeenCalled();
  });

  it('rejects scheduled targets that fail channel capability validation before writing', async () => {
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        id: 'cred-youtube',
        platform: CredentialPlatform.YOUTUBE,
      }),
    ]);

    await expect(
      service.create('org-1', 'user-1', {
        baseContent: 'Video launch',
        brandId: 'brand-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          {
            credentialId: 'cred-youtube',
            platform: CredentialPlatform.YOUTUBE,
          },
        ],
        timezone: 'UTC',
        title: 'Video launch',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.post.create).not.toHaveBeenCalled();
  });

  it('queues only the approved target even if another immediate approval fails', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue(
      ['ok', 'held'].map((id) =>
        makeTarget({
          groupId: 'group-1',
          id,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      ),
    );
    publishApprovalsService.createForCurrentPost.mockImplementation(
      async ({ postId }) => {
        if (postId === 'held') throw new BadRequestException('Needs approval.');
        return { id: 'approval-1' };
      },
    );
    await expect(
      service.publishNow('org-1', 'user-1', 'group-1'),
    ).rejects.toMatchObject({
      refusedTargets: [{ targetId: 'held', reason: 'Needs approval.' }],
    });
    expect(
      postPublishQueueService.enqueue.mock.calls.map(([job]) => job.postId),
    ).toEqual(['ok']);
  });

  it('queues publish-now targets after scheduler state is committed', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status ?? ReleaseStatus.SCHEDULED,
          statusTransitions: data.statusTransitions ?? [],
        }),
      ),
    );

    const result = await service.publishNow('org-1', 'user-1', 'group-1');

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        nextState: TargetExecutionState.SCHEDULED,
        postId: 'target-1',
      }),
      prisma,
    );
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'target-1',
      source: 'publish_now',
      userId: 'user-1',
      versionPinId: 'pin-1',
    });
    expect(result.targets?.[0]?.id).toBe('target-1');
  });

  describe('posting to X without paying for it', () => {
    function stageDraftXRelease(baseContent = 'Launch note for X'): void {
      prisma.postGroup.findFirst.mockResolvedValue(
        makeGroup({
          baseContent,
          id: 'group-1',
          status: ReleaseStatus.DRAFT,
        }),
      );
      prisma.post.findMany.mockResolvedValue([
        makeTarget({
          groupId: 'group-1',
          id: 'target-1',
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      ]);
    }

    it('refuses publish-now when the wallet cannot cover the post, priced at the link cost', async () => {
      stageDraftXRelease('New drop https://genfeed.ai/drop');
      credits.checkOrganizationCreditsAvailable.mockResolvedValue(false);

      await expect(
        service.publishNow('org-1', 'user-1', 'group-1'),
      ).rejects.toMatchObject({
        status: 402,
        response: expect.objectContaining({
          code: 'x_posting_insufficient_credits',
          meta: {
            requiredCredits: 30,
            upgradeUrl:
              'https://app.genfeed.ai/agent?settings=organization%2Fcredits',
          },
        }),
      });

      expect(credits.checkOrganizationCreditsAvailable).toHaveBeenCalledWith(
        'org-1',
        30,
        prisma,
      );
      expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
    });

    // The transaction holds the pool's last connection, so a wallet read that
    // asks for another one never gets it.
    function exhaustPoolWhileInTransaction(): void {
      let isInTransaction = false;
      prisma.$transaction.mockImplementation(
        async (run: (tx: unknown) => unknown) => {
          isInTransaction = true;
          try {
            return await run(prisma);
          } finally {
            isInTransaction = false;
          }
        },
      );
      credits.checkOrganizationCreditsAvailable.mockImplementation(
        async (_organizationId: string, _cost: number, tx?: unknown) => {
          if (isInTransaction && !tx) {
            throw new Error('Timed out waiting for a database connection');
          }
          return true;
        },
      );
    }

    it('publishes a release now when the pool has no spare connection', async () => {
      stageDraftXRelease();
      exhaustPoolWhileInTransaction();

      await expect(
        service.publishNow('org-1', 'user-1', 'group-1'),
      ).resolves.toMatchObject({ id: 'group-1' });
    });

    it('publishes one channel now when the pool has no spare connection', async () => {
      stageDraftXRelease();
      prisma.post.findFirst.mockResolvedValue(
        makeTarget({
          groupId: 'group-1',
          id: 'target-1',
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      );
      exhaustPoolWhileInTransaction();

      await expect(
        service.publishTargetNow('org-1', 'user-1', 'group-1', 'target-1'),
      ).resolves.toMatchObject({ id: 'group-1' });
    });

    it('schedules an X release for later without reading the wallet', async () => {
      await service.create('org-1', 'user-1', {
        baseContent: 'Launch note for X',
        brandId: 'brand-1',
        scheduledDate: '2026-07-09T12:00:00.000Z',
        targets: [
          { credentialId: 'cred-x', platform: CredentialPlatform.TWITTER },
        ],
        timezone: 'UTC',
        title: 'Launch note',
      });

      expect(credits.checkOrganizationCreditsAvailable).not.toHaveBeenCalled();
      expect(prisma.postGroup.create).toHaveBeenCalled();
    });
  });

  it('rejects a publish-now release whose channel credential cannot publish', async () => {
    // The agent immediate-publish path lands here: it saves an ungated draft and
    // publishes it in the next call, so publish-now is the only gate that runs.
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    ]);
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        accessTokenExpiry: new Date('2026-07-01T00:00:00.000Z'),
      }),
    ]);

    await expect(
      service.publishNow('org-1', 'user-1', 'group-1'),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        classification: 'expired_credential',
        credentialId: 'cred-x',
        platform: CredentialPlatform.TWITTER,
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      }),
    });

    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('resolves channel readiness inside the publish-now transaction before queueing', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status ?? ReleaseStatus.SCHEDULED,
          statusTransitions: data.statusTransitions ?? [],
        }),
      ),
    );

    await service.publishNow('org-1', 'user-1', 'group-1');

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['cred-x'] },
          organizationId: 'org-1',
        }),
      }),
    );
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        nextState: TargetExecutionState.SCHEDULED,
        postId: 'target-1',
      }),
      prisma,
    );
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'target-1',
        source: 'publish_now',
      }),
    );
  });

  it('does not gate a publish-now release on targets it will not transition', async () => {
    // A cancelled sibling is never queued, so its credential must not decide
    // whether the actionable targets may publish.
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        credentialId: 'cred-cancelled',
        groupId: 'group-1',
        id: 'target-cancelled',
        targetExecutionState: TargetExecutionState.CANCELLED,
      }),
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status ?? ReleaseStatus.SCHEDULED,
          statusTransitions: data.statusTransitions ?? [],
        }),
      ),
    );

    await service.publishNow('org-1', 'user-1', 'group-1');

    expect(prisma.credential.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: { in: ['cred-x'] } }),
      }),
    );
  });

  it('publishes the remaining targets when a cancelled YouTube image target is private', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        id: 'group-1',
        media: [{ assetId: 'asset-1', kind: 'image' }],
        status: ReleaseStatus.DRAFT,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        credentialId: 'cred-cancelled',
        groupId: 'group-1',
        id: 'target-cancelled',
        platform: CredentialPlatform.YOUTUBE,
        targetExecutionState: TargetExecutionState.CANCELLED,
        targetSettings: { privacyStatus: 'private' },
      }),
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status ?? ReleaseStatus.SCHEDULED,
          statusTransitions: data.statusTransitions ?? [],
        }),
      ),
    );

    await service.publishNow('org-1', 'user-1', 'group-1');

    expect(
      postPublishQueueService.enqueue.mock.calls.map(([job]) => job.postId),
    ).toEqual(['target-1']);
  });

  it('queues a publish-now target with its bound approval operation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        publishApproval: {
          artifactVersionPinId: 'pin-1',
          id: 'approval-1',
          operationId: 'operation-1',
        },
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status ?? ReleaseStatus.SCHEDULED,
          statusTransitions: data.statusTransitions ?? [],
        }),
      ),
    );

    await service.publishNow('org-1', 'user-1', 'group-1');

    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'target-1',
      source: 'publish_now',
      userId: 'user-1',
      versionPinId: 'pin-1',
    });
    expect(publishApprovalsService.markQueued).not.toHaveBeenCalled();
  });

  it('schedules a canonical target with a version-bound approval in the same transaction', async () => {
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        agentContextSource: null,
        agentContextVersion: null,
        agentThreadId: null,
        groupId: 'group-1',
        id: 'target-1',
        publishApproval: null,
        publishApprovalId: null,
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        agentThreadId: 'thread-1',
        groupId: 'group-1',
        id: 'target-1',
        scheduledDate: new Date(scheduledAt),
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    const result = await service.scheduleTarget(
      'org-1',
      'user-1',
      'group-1',
      'target-1',
      scheduledAt,
      {
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        agentThreadId: 'thread-1',
      },
    );

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'user-1',
        guard: {
          expectedUpdatedAt: now,
          priorExecutionStates: [TargetExecutionState.DRAFT],
        },
        mutation: expect.objectContaining({
          agentContextSource: 'explicit',
          agentContextVersion: 3,
          agentThreadId: 'thread-1',
          scheduledDate: new Date(scheduledAt),
          targetValidationState: TargetValidationState.VALID,
        }),
        nextState: TargetExecutionState.SCHEDULED,
        organizationId: 'org-1',
        postId: 'target-1',
      }),
      prisma,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      contextVersion: 3,
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'target-1',
      provenance: {
        releaseId: 'group-1',
        surface: 'agent-schedule-post',
      },
      transaction: prisma,
    });
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
    expect(result.status).toBe(ReleaseStatus.SCHEDULED);
    expect(result.targets?.[0]).toEqual(
      expect.objectContaining({
        id: 'target-1',
        scheduledAt,
      }),
    );
  });

  it('publishes a target now with server time, skipping the future validator', async () => {
    // The old client path sent `new Date().toISOString()` through the strict
    // future validator; any clock skew made "Publish now" a 400 or a silent
    // schedule. The explicit action carries no timestamp at all.
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        publishApproval: null,
        publishApprovalId: null,
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        scheduledDate: now,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    await service.publishTargetNow('org-1', 'user-1', 'group-1', 'target-1', {
      source: 'post-desk',
    });

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({
          scheduledDate: now,
        }),
        nextState: TargetExecutionState.SCHEDULED,
        postId: 'target-1',
      }),
      prisma,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'immediate',
        postId: 'target-1',
        provenance: {
          releaseId: 'group-1',
          surface: 'post-desk-schedule',
        },
      }),
    );
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'target-1',
        source: 'publish_now',
      }),
    );
  });

  it('queues a TikTok video app handoff through the scheduled-post workflow', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        id: 'group-1',
        media: [{ assetId: 'video-1', kind: 'video' }],
        status: ReleaseStatus.DRAFT,
      }),
    );
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({ platform: CredentialPlatform.TIKTOK }),
    ]);
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        category: PostCategory.VIDEO,
        groupId: 'group-1',
        id: 'target-1',
        platform: CredentialPlatform.TIKTOK,
        publishApproval: null,
        publishApprovalId: null,
        scheduledDate: null,
        targetSettings: { privacyLevel: 'public', musicUsageAccepted: true },
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        category: PostCategory.VIDEO,
        groupId: 'group-1',
        id: 'target-1',
        platform: CredentialPlatform.TIKTOK,
        publishApproval: {
          artifactVersionPinId: 'pin-1',
          id: 'approval-1',
          operationId: 'operation-1',
        },
        scheduledDate: now,
        targetSettings: { privacyLevel: 'public', musicUsageAccepted: true },
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    await service.publishTargetViaTikTokApp(
      'org-1',
      'user-1',
      'group-1',
      'target-1',
      { source: 'post-desk' },
    );

    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        postId: 'target-1',
        source: 'tiktok_app',
        userId: 'user-1',
      }),
    );
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({
          targetSettings: {
            deliveryMode: 'tiktok_app',
            musicUsageAccepted: true,
            privacyLevel: 'public',
          },
        }),
      }),
      expect.anything(),
    );
  });

  it('rejects a native-app handoff for non-TikTok targets', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        category: PostCategory.VIDEO,
        groupId: 'group-1',
        id: 'target-1',
        platform: CredentialPlatform.INSTAGRAM,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );

    await expect(
      service.publishTargetViaTikTokApp(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        { source: 'post-desk' },
      ),
    ).rejects.toThrow(
      'Publish via TikTok App is only available for TikTok videos.',
    );
    expect(postLifecycleService.transition).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('replays an exact canonical schedule without mutating the target or creating a second queue job', async () => {
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    const target = makeTarget({
      agentContextSource: 'explicit',
      agentContextVersion: 3,
      agentThreadId: 'thread-1',
      groupId: 'group-1',
      id: 'target-1',
      scheduledDate: new Date(scheduledAt),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findFirst.mockResolvedValue(target);
    // A comment child (`parentId` set) is not the target itself; there are none.
    prisma.post.findMany.mockImplementation(
      ({ where }: { where: { parentId?: string } }) =>
        Promise.resolve(where.parentId ? [] : [target]),
    );
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    await service.scheduleTarget(
      'org-1',
      'user-1',
      'group-1',
      'target-1',
      scheduledAt,
      {
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        agentThreadId: 'thread-1',
      },
    );

    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledTimes(
      1,
    );
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('rejects invalid schedule destination scope before durable mutation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.credential.findMany.mockResolvedValue([]);

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(prisma.postGroup.update).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects an unsupported canonical target platform before durable mutation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        platform: 'unsupported-platform',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('not supported');

    expect(prisma.credential.findMany).not.toHaveBeenCalled();
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects a disconnected canonical target credential before durable mutation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({ isConnected: false }),
    ]);

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('not connected');

    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects a canonical target whose credential cannot publish before durable mutation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.credential.findMany.mockResolvedValue([
      makeCredential({
        accessTokenExpiry: new Date('2026-07-01T00:00:00.000Z'),
      }),
    ]);

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        classification: 'expired_credential',
        credentialId: 'cred-x',
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      }),
    });

    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('persists derived publishing readiness when a canonical target is scheduled', async () => {
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        scheduledDate: new Date(scheduledAt),
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    await service.scheduleTarget(
      'org-1',
      'user-1',
      'group-1',
      'target-1',
      scheduledAt,
    );

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({
          targetReadiness: expect.objectContaining({
            canSchedule: true,
            credentialId: 'cred-x',
            state: 'publish_capable',
          }),
        }),
      }),
      prisma,
    );
  });

  it('rejects a canonical target without a valid release brand before durable mutation', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        brandId: null,
        id: 'group-1',
        status: ReleaseStatus.DRAFT,
      }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('missing a brand assignment');

    expect(prisma.credential.findMany).not.toHaveBeenCalled();
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects a target whose brand differs from its canonical release', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ brandId: 'brand-1', id: 'group-1' }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        brandId: 'brand-2',
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('does not match its canonical release');

    expect(prisma.credential.findMany).not.toHaveBeenCalled();
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('rejects a stale target write before binding an approval', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    postLifecycleService.transition.mockResolvedValueOnce({ kind: 'stale' });

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('changed while scheduling');

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        guard: {
          expectedUpdatedAt: now,
          priorExecutionStates: [TargetExecutionState.DRAFT],
        },
        organizationId: 'org-1',
        postId: 'target-1',
      }),
      prisma,
    );
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  it('keeps target mutation and approval binding in one rollback boundary', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.DRAFT }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    );
    publishApprovalsService.createForCurrentPost.mockRejectedValue(
      new Error('Version pin creation failed'),
    );

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toThrow('Version pin creation failed');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(postLifecycleService.transition).toHaveBeenCalledTimes(1);
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({ transaction: prisma }),
    );
    expect(prisma.postGroup.update).not.toHaveBeenCalled();
  });

  it('rejects invalid and past schedule timestamps before querying or mutation', async () => {
    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        'not-a-date',
      ),
    ).rejects.toThrow('valid ISO 8601');
    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-08T22:25:11.000Z',
      ),
    ).rejects.toThrow('must be now or in the future');
    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-1',
        'target-1',
        '2026-07-09T12:00:00',
      ),
    ).rejects.toThrow('explicit UTC offset');

    expect(prisma.postGroup.findFirst).not.toHaveBeenCalled();
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
  });

  describe('YouTube is available only in the Genfeed app', () => {
    const youtubeTarget = () =>
      makeTarget({
        groupId: 'group-1',
        id: 'target-yt',
        platform: CredentialPlatform.YOUTUBE,
      });
    const twitterTarget = () =>
      makeTarget({
        groupId: 'group-1',
        id: 'target-x',
        platform: CredentialPlatform.TWITTER,
      });

    it.each(OUTSIDE_CALLERS)(
      'hides the YouTube target of a mixed release for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findMany.mockResolvedValue([
          twitterTarget(),
          youtubeTarget(),
        ]);

        const release = await runWithActionOrigin(context, () =>
          service.getOne('org-1', 'group-1'),
        );

        expect(release.targets?.map((target) => target.id)).toEqual([
          'target-x',
        ]);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses a YouTube-only release named by id for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findMany.mockResolvedValue([youtubeTarget()]);

        await expect(
          runWithActionOrigin(context, () =>
            service.getOne('org-1', 'group-1'),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses to pause a release holding a YouTube target for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findMany.mockResolvedValue([
          twitterTarget(),
          youtubeTarget(),
        ]);

        await expect(
          runWithActionOrigin(context, () =>
            service.pause('org-1', 'user-1', 'group-1'),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(postLifecycleService.transition).not.toHaveBeenCalled();
        expect(prisma.post.updateMany).not.toHaveBeenCalled();
        expect(prisma.postGroup.update).not.toHaveBeenCalled();
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses to edit a release holding a YouTube target for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findMany.mockResolvedValue([
          twitterTarget(),
          youtubeTarget(),
        ]);

        await expect(
          runWithActionOrigin(context, () =>
            service.update('org-1', 'user-1', 'group-1', { title: 'New' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(prisma.postGroup.update).not.toHaveBeenCalled();
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses to edit a YouTube target by id for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findFirst.mockResolvedValue(youtubeTarget());
        prisma.post.findMany.mockResolvedValue([youtubeTarget()]);

        await expect(
          runWithActionOrigin(context, () =>
            service.updateTarget('org-1', 'user-1', 'group-1', 'target-yt', {
              caption: 'New caption',
            }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(prisma.post.update).not.toHaveBeenCalled();
      },
    );

    it.each(IN_APP_CALLERS)(
      'still returns the YouTube target of a mixed release for %s',
      async (_name, context) => {
        prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
        prisma.post.findMany.mockResolvedValue([
          twitterTarget(),
          youtubeTarget(),
        ]);

        const release = await runWithActionOrigin(context, () =>
          service.getOne('org-1', 'group-1'),
        );

        expect(release.targets?.map((target) => target.id)).toEqual([
          'target-x',
          'target-yt',
        ]);
      },
    );
  });

  it('pauses eligible targets and rolls the group up to paused', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findMany
      .mockResolvedValueOnce([
        makeTarget({
          groupId: 'group-1',
          id: 'target-1',
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      ])
      .mockResolvedValueOnce([
        makeTarget({
          groupId: 'group-1',
          id: 'target-1',
          targetExecutionState: TargetExecutionState.PAUSED,
        }),
      ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    const result = await service.pause('org-1', 'user-1', 'group-1');

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        nextState: TargetExecutionState.PAUSED,
        postId: 'target-1',
      }),
      prisma,
    );
    expect(result.status).toBe(ReleaseStatus.PAUSED);
    expect(result.statusTransitions?.at(-1)).toMatchObject({
      actorId: 'user-1',
      from: ReleaseStatus.SCHEDULED,
      reason: 'Release targets moved to paused',
      to: ReleaseStatus.PAUSED,
    });
    expect(prisma.post.updateMany).toHaveBeenCalledWith({
      data: { targetExecutionState: TargetExecutionState.PAUSED },
      where: expect.objectContaining({
        parentId: 'target-1',
        targetExecutionState: { in: [TargetExecutionState.SCHEDULED] },
      }),
    });
    expect(prisma.postGroup.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          statusTransitions: expect.arrayContaining([
            expect.objectContaining({ to: ReleaseStatus.PAUSED }),
          ]),
        },
      }),
    );
  });

  it('rejects a manual retry of rejected content before approving it', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.FAILED }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.FAILED,
        targetError: {
          code: 'content_rejected',
          isRetryable: false,
          message: 'Rejected',
        },
      }),
    );
    await expect(
      service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
        executionState: TargetExecutionState.SCHEDULED,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('requeues a failed target through the canonical publish worker path', async () => {
    const failedTarget = makeTarget({
      groupId: 'group-1',
      id: 'target-1',
      lastAttemptAt: new Date('2026-07-16T00:00:00.000Z'),
      retryCount: 3,
      targetError: {
        code: 'rate_limited',
        isRetryable: false,
        message: 'Retry budget exhausted',
      },
      targetExecutionState: TargetExecutionState.FAILED,
    });
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.FAILED }),
    );
    prisma.post.findFirst.mockResolvedValue(failedTarget);
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        lastAttemptAt: null,
        retryCount: 0,
        targetError: null,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    prisma.postGroup.update.mockImplementation(({ data }) =>
      Promise.resolve(
        makeGroup({
          id: 'group-1',
          status: data.status,
          statusTransitions: data.statusTransitions,
        }),
      ),
    );

    const result = await service.updateTarget(
      'org-1',
      'user-1',
      'group-1',
      'target-1',
      { executionState: TargetExecutionState.SCHEDULED },
    );

    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        mutation: expect.objectContaining({
          lastAttemptAt: null,
          retryCount: 0,
        }),
        error: null,
        nextState: TargetExecutionState.SCHEDULED,
        postId: 'target-1',
      }),
      prisma,
    );
    expect(publishApprovalsService.createForCurrentPost).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'target-1',
      provenance: {
        releaseId: 'group-1',
        surface: 'post-groups-manual-retry',
      },
      transaction: prisma,
    });
    expect(prisma.publishApproval.update).toHaveBeenCalledWith({
      data: {
        provenance: expect.objectContaining({
          manualRetryCommand: {
            releaseId: 'group-1',
            requestedByUserId: 'user-1',
            targetId: 'target-1',
            version: 1,
          },
        }),
      },
      where: { id: 'approval-1' },
    });
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'target-1',
      source: 'manual_retry',
      userId: 'user-1',
      versionPinId: 'pin-1',
    });
    expect(result.status).toBe(ReleaseStatus.SCHEDULED);
  });

  it.each([
    [
      'a link',
      'https://x.com/VincentShipsIt/status/1860000000000000001',
      'https://x.com/VincentShipsIt/status/1860000000000000001',
    ],
    [
      'a bare post id',
      '1860000000000000001',
      'https://x.com/i/web/status/1860000000000000001',
    ],
  ])(
    'closes a refused X quote as published with the post id from %s the person gives',
    async (_label, givenUrl, storedUrl) => {
      const manualTarget = makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        platform: CredentialPlatform.TWITTER,
        targetError: {
          code: 'x_quote_refused',
          isRetryable: false,
          message: 'X refused this quote post.',
        },
        targetExecutionState: TargetExecutionState.FAILED,
      });
      prisma.postGroup.findFirst.mockResolvedValue(
        makeGroup({ id: 'group-1', status: ReleaseStatus.FAILED }),
      );
      prisma.post.findFirst.mockResolvedValue(manualTarget);
      prisma.post.findMany.mockResolvedValue([
        makeTarget({
          groupId: 'group-1',
          id: 'target-1',
          platform: CredentialPlatform.TWITTER,
          targetError: null,
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      ]);
      prisma.postGroup.update.mockImplementation(({ data }) =>
        Promise.resolve(
          makeGroup({
            id: 'group-1',
            status: data.status,
            statusTransitions: data.statusTransitions,
          }),
        ),
      );

      await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
        error: null,
        executionState: TargetExecutionState.PUBLISHED,
        url: givenUrl,
      });

      expect(postLifecycleService.transition).toHaveBeenCalledWith(
        expect.objectContaining({
          error: null,
          mutation: expect.objectContaining({
            externalId: '1860000000000000001',
            publishedAt: expect.any(Date),
            url: storedUrl,
          }),
          nextState: TargetExecutionState.PUBLISHED,
          postId: 'target-1',
        }),
        prisma,
      );
    },
  );

  it('replays a durable manual-retry command when queue dispatch previously failed', async () => {
    const scheduledTarget = makeTarget({
      groupId: 'group-1',
      id: 'target-1',
      publishApprovalId: 'approval-1',
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findFirst.mockResolvedValue(scheduledTarget);
    prisma.post.findMany.mockResolvedValue([scheduledTarget]);
    prisma.publishApproval.findFirst.mockResolvedValue({ id: 'approval-1' });
    publishApprovalsService.toPublicInterface.mockReturnValue({
      artifactVersionPinId: 'pin-1',
      id: 'approval-1',
      operationId: 'operation-1',
      provenance: {
        manualRetryCommand: {
          releaseId: 'group-1',
          requestedByUserId: 'user-1',
          targetId: 'target-1',
          version: 1,
        },
      },
      status: PublishApprovalStatus.QUEUED,
    });

    await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
      executionState: TargetExecutionState.SCHEDULED,
    });

    expect(publishApprovalsService.createForCurrentPost).not.toHaveBeenCalled();
    expect(publishApprovalsService.markQueued).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'target-1',
      source: 'manual_retry',
      userId: 'user-1',
      versionPinId: 'pin-1',
    });
  });

  describe('a published post is locked', () => {
    beforeEach(() => {
      prisma.postGroup.findFirst.mockResolvedValue(
        makeGroup({
          scheduledAt: new Date('2026-07-01T09:00:00.000Z'),
          status: ReleaseStatus.PUBLISHED,
        }),
      );
      const publishedTarget = makeTarget({
        groupId: 'group-1',
        id: 'target-1',
        targetExecutionState: TargetExecutionState.PUBLISHED,
      });
      prisma.post.findFirst.mockResolvedValue(publishedTarget);
      prisma.post.findMany.mockResolvedValue([publishedTarget]);
    });

    it.each([
      ['scheduledDate', { scheduledDate: '2026-08-02T09:00:00.000Z' }],
      ['timezone', { timezone: 'Europe/Malta' }],
    ])('refuses to change its %s', async (_field, body) => {
      await expect(
        service.update('org-1', 'user-1', 'group-1', body),
      ).rejects.toThrow(ConflictException);

      expect(prisma.postGroup.update).not.toHaveBeenCalled();
      expect(prisma.post.updateMany).not.toHaveBeenCalled();
    });

    it('refuses to reschedule its channel target', async () => {
      await expect(
        service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
          scheduledDate: '2026-08-02T09:00:00.000Z',
        }),
      ).rejects.toThrow(ConflictException);

      expect(prisma.post.updateMany).not.toHaveBeenCalled();
      expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
    });
  });

  it('republishes a live post as one new scheduled target without enqueueing', async () => {
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    const publishedGroup = makeGroup({
      status: ReleaseStatus.PUBLISHED,
    });
    prisma.postGroup.findFirst.mockImplementation(
      (args: { where?: { idempotencyKey?: string } } | undefined) => {
        if (args?.where?.idempotencyKey) {
          return Promise.resolve(null);
        }
        return Promise.resolve(publishedGroup);
      },
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        description: 'Base content',
        targetExecutionState: TargetExecutionState.PUBLISHED,
        targetSettings: { replyPolicy: 'everyone' },
      }),
    ]);
    prisma.postGroup.create.mockImplementation(({ data }) =>
      Promise.resolve(makeGroup({ ...data, id: 'group-2' })),
    );
    prisma.post.create.mockImplementation(({ data }) =>
      Promise.resolve(
        makeTarget({
          ...data,
          groupId: 'group-2',
          id: 'target-2',
        }),
      ),
    );

    const result = await service.republishAt('org-1', 'user-1', 'group-1', {
      scheduledDate: scheduledAt,
    });

    expect(prisma.postGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          idempotencyKey: `calendar-republish:group-1:${scheduledAt}`,
          scheduledAt: new Date(scheduledAt),
          status: ReleaseStatus.SCHEDULED,
        }),
      }),
    );
    expect(prisma.post.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          groupId: 'group-2',
          scheduledDate: new Date(scheduledAt),
          source: 'calendar-republish',
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      }),
    );
    expect(prisma.post.updateMany).not.toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
    expect(result.id).toBe('group-2');
    expect(result.status).toBe(ReleaseStatus.SCHEDULED);
    expect(result.targets).toHaveLength(1);
  });

  describe('moving a failed post to a new date', () => {
    const scheduledDate = '2026-07-09T12:00:00.000Z';
    let target: MockPostTarget;

    beforeEach(() => {
      target = makeTarget({
        lastAttemptAt: now,
        retryCount: 3,
        scheduledDate: now,
        targetError: {
          code: 'provider_refused',
          isRetryable: false,
          message: 'Refused',
        },
        targetExecutionState: TargetExecutionState.FAILED,
      });
      prisma.postGroup.findFirst.mockResolvedValue(
        makeGroup({ scheduledAt: now, status: ReleaseStatus.FAILED }),
      );
      prisma.post.findFirst.mockImplementation(async () => ({ ...target }));
      prisma.post.findMany.mockImplementation(async ({ where }) =>
        where.parentId ? [] : [{ ...target }],
      );
      prisma.post.updateMany.mockImplementation(async ({ data }) => {
        Object.assign(target, data);
        return { count: 1 };
      });
      postLifecycleService.transition.mockImplementation(
        async ({ mutation, nextState }) => {
          Object.assign(target, mutation, { targetExecutionState: nextState });
          return { kind: 'transitioned', target };
        },
      );
    });

    it.each(['release', 'target', 'republish'] as const)(
      'schedules the same post via %s without dispatching now',
      async (scope) => {
        const result =
          scope === 'republish'
            ? await service.republishAt('org-1', 'user-1', 'group-1', {
                scheduledDate,
              })
            : scope === 'release'
              ? await service.update('org-1', 'user-1', 'group-1', {
                  scheduledDate,
                })
              : await service.updateTarget(
                  'org-1',
                  'user-1',
                  'group-1',
                  'target-1',
                  { scheduledDate },
                );

        expect(result.targets).toMatchObject([
          {
            id: 'target-1',
            scheduledAt: scheduledDate,
            executionState: TargetExecutionState.SCHEDULED,
            lastAttemptAt: null,
            retryCount: 0,
          },
        ]);
        expect(result.status).toBe(ReleaseStatus.SCHEDULED);
        expect(
          publishApprovalsService.createForCurrentPost,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            actorUserId: 'user-1',
            mode: 'scheduled',
            postId: 'target-1',
          }),
        );
        expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
      },
    );

    it.each([
      'outcome_unknown',
      'publish_outcome_unverified',
      'publish_retries_exhausted',
      'content_rejected',
      'duplicate_content',
      'unknown',
      null,
    ])('refuses to infer non-delivery from %s', async (code) => {
      target.targetError = code ? { code, isRetryable: true } : null;
      await expect(
        service.update('org-1', 'user-1', 'group-1', { scheduledDate }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(target.targetExecutionState).toBe(TargetExecutionState.FAILED);
      expect(
        publishApprovalsService.createForCurrentPost,
      ).not.toHaveBeenCalled();
    });

    it.each(['accepted', 'uncertain', 'attempting'])(
      'blocks a new occurrence when a prior receipt is %s',
      async (status) => {
        prisma.postProviderPublishReceipt.findFirst.mockImplementation(
          async ({ where }) =>
            where.organizationId === 'org-1' &&
            where.postId === target.id &&
            where.OR.some(
              (filter: { status?: { not: string } }) =>
                filter.status && filter.status.not !== status,
            )
              ? { id: 'receipt' }
              : null,
        );
        await expect(
          service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
            scheduledDate,
          }),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(target.targetExecutionState).toBe(TargetExecutionState.FAILED);
        expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
      },
    );

    it('allows a verified absent publish after the retry budget ran out', async () => {
      target.targetError = { code: 'publish_retries_exhausted' };
      prisma.postProviderPublishReceipt.findFirst.mockImplementation(
        async ({ where }) =>
          where.status === 'released' ? { id: 'receipt' } : null,
      );
      const result = await service.update('org-1', 'user-1', 'group-1', {
        scheduledDate,
      });
      expect(result.status).toBe(ReleaseStatus.SCHEDULED);
    });

    it('does not turn a repeated date into a new attempt', async () => {
      target.scheduledDate = new Date(scheduledDate);
      const result = await service.update('org-1', 'user-1', 'group-1', {
        scheduledDate,
      });
      expect(result.status).toBe(ReleaseStatus.FAILED);
    });

    it('does not reschedule a post with a provider id', async () => {
      target.externalId = 'already-sent';
      await expect(
        service.republishAt('org-1', 'user-1', 'group-1', { scheduledDate }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(target.targetExecutionState).toBe(TargetExecutionState.FAILED);
    });

    it('does not approve a stale transition', async () => {
      postLifecycleService.transition.mockResolvedValueOnce({ kind: 'stale' });
      await expect(
        service.update('org-1', 'user-1', 'group-1', { scheduledDate }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        publishApprovalsService.createForCurrentPost,
      ).not.toHaveBeenCalled();
    });
  });

  it('reschedules an unpublished past-due item in place without enqueueing', async () => {
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        scheduledAt: new Date('2026-07-01T09:00:00.000Z'),
        status: ReleaseStatus.SCHEDULED,
      }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        scheduledDate: new Date('2026-07-01T09:00:00.000Z'),
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);

    await service.republishAt('org-1', 'user-1', 'group-1', {
      scheduledDate: scheduledAt,
    });

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
    expect(prisma.postGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scheduledAt: new Date(scheduledAt),
        }),
      }),
    );
    expect(prisma.post.updateMany).toHaveBeenCalled();
    expect(postPublishQueueService.enqueue).not.toHaveBeenCalled();
  });

  it('does not reschedule a target that is already scheduled when republishing', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-1', status: ReleaseStatus.SCHEDULED }),
    );
    prisma.post.findMany.mockResolvedValue([
      makeTarget({
        id: 'target-1',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    const scheduleTarget = vi.spyOn(service, 'scheduleTarget');

    await service.republishAt('org-1', 'user-1', 'group-1', {
      scheduledDate: '2026-07-09T12:00:00.000Z',
    });

    expect(scheduleTarget).not.toHaveBeenCalled();
  });

  it('resolves a legacy group id to one canonical release and reuses it', async () => {
    const legacyId = 'legacy-batch';
    const releaseId = 'release-created';
    let storedGroupId: string | null = legacyId;

    prisma.postGroup.create.mockImplementation(({ data }) =>
      Promise.resolve(makeGroup({ ...data, id: releaseId })),
    );
    prisma.postGroup.findFirst.mockImplementation(
      (args: { where?: { id?: string } } | undefined) =>
        Promise.resolve(
          args?.where?.id === releaseId
            ? makeGroup({ id: releaseId, status: ReleaseStatus.DRAFT })
            : null,
        ),
    );
    prisma.post.findFirst.mockImplementation(
      (args: { where?: { groupId?: string; id?: string } } | undefined) => {
        const where = args?.where;
        const matchesTarget =
          where?.id === 'target-1' &&
          (where.groupId === undefined || where.groupId === storedGroupId);
        return Promise.resolve(
          matchesTarget
            ? {
                ...makeTarget({ groupId: storedGroupId, id: 'target-1' }),
                ingredientLinks: [],
              }
            : null,
        );
      },
    );
    prisma.post.updateMany.mockImplementation(
      ({ data }: { data: { groupId?: string } }) => {
        if (typeof data.groupId === 'string') {
          storedGroupId = data.groupId;
        }
        return Promise.resolve({ count: 1 });
      },
    );

    await service.updateTarget('org-1', 'user-1', legacyId, 'target-1', {
      timezone: 'Europe/Malta',
    });
    await service.updateTarget('org-1', 'user-1', legacyId, 'target-1', {
      timezone: 'Europe/Malta',
    });

    expect(prisma.postGroup.create).toHaveBeenCalledTimes(1);
    expect(prisma.postGroup.create.mock.calls[0]?.[0].data).not.toHaveProperty(
      'id',
    );
    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { groupId: releaseId },
        where: expect.objectContaining({
          id: 'target-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId: releaseId,
          id: 'target-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('does not redirect a real release that does not contain the target', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-other' }),
    );
    prisma.post.findFirst.mockResolvedValue(null);

    await expect(
      service.updateTarget('org-1', 'user-1', 'group-other', 'target-missing', {
        timezone: 'UTC',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('schedules a legacy group id onto one release and reuses it', async () => {
    const legacyId = 'legacy-batch';
    const releaseId = 'release-created';
    const scheduledAt = '2026-07-09T12:00:00.000Z';
    let storedGroupId: string | null = legacyId;

    prisma.postGroup.create.mockImplementation(({ data }) =>
      Promise.resolve(makeGroup({ ...data, id: releaseId })),
    );
    prisma.postGroup.findFirst.mockImplementation(
      (args: GroupLookup | undefined) => {
        const where = args?.where;
        if (where?.organizationId !== 'org-1' || where.id !== releaseId) {
          return Promise.resolve(null);
        }
        return Promise.resolve(
          makeGroup({ id: releaseId, status: ReleaseStatus.DRAFT }),
        );
      },
    );
    prisma.post.findFirst.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1' || where.id !== 'target-1') {
        return Promise.resolve(null);
      }
      if (where.groupId !== undefined && where.groupId !== storedGroupId) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        ...makeTarget({
          groupId: storedGroupId,
          id: 'target-1',
          scheduledDate: null,
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
        ingredientLinks: [],
        parentId: null,
      });
    });
    prisma.post.findMany.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1') {
        return Promise.resolve([]);
      }
      if (where.groupId === releaseId || postIds(where)?.includes('target-1')) {
        return Promise.resolve([
          makeTarget({
            groupId: releaseId,
            id: 'target-1',
            scheduledDate: new Date(scheduledAt),
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ]);
      }
      return Promise.resolve([]);
    });
    prisma.post.updateMany.mockImplementation(
      ({ data }: { data: { groupId?: string } }) => {
        if (typeof data.groupId === 'string') {
          storedGroupId = data.groupId;
        }
        return Promise.resolve({ count: 1 });
      },
    );

    await service.scheduleTarget(
      'org-1',
      'user-1',
      legacyId,
      'target-1',
      scheduledAt,
    );
    await service.scheduleTarget(
      'org-1',
      'user-1',
      legacyId,
      'target-1',
      scheduledAt,
    );

    expect(prisma.postGroup.create).toHaveBeenCalledTimes(1);
    expect(prisma.postGroup.create.mock.calls[0]?.[0].data).not.toHaveProperty(
      'id',
    );
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: releaseId,
        organizationId: 'org-1',
        postId: 'target-1',
      }),
      prisma,
    );
    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { groupId: releaseId },
        where: expect.objectContaining({
          id: 'target-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
  });

  it('publishes one legacy target now and reuses the same release', async () => {
    const legacyId = 'legacy-batch';
    const releaseId = 'release-created';
    let storedGroupId: string | null = legacyId;

    prisma.postGroup.create.mockImplementation(({ data }) =>
      Promise.resolve(makeGroup({ ...data, id: releaseId })),
    );
    prisma.postGroup.findFirst.mockImplementation(
      (args: GroupLookup | undefined) => {
        const where = args?.where;
        if (where?.organizationId !== 'org-1' || where.id !== releaseId) {
          return Promise.resolve(null);
        }
        return Promise.resolve(
          makeGroup({ id: releaseId, status: ReleaseStatus.DRAFT }),
        );
      },
    );
    prisma.post.findFirst.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1' || where.id !== 'target-1') {
        return Promise.resolve(null);
      }
      if (where.groupId !== undefined && where.groupId !== storedGroupId) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        ...makeTarget({
          groupId: storedGroupId,
          id: 'target-1',
          publishApproval: null,
          publishApprovalId: null,
          scheduledDate: null,
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
        ingredientLinks: [],
        parentId: null,
      });
    });
    prisma.post.findMany.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1') {
        return Promise.resolve([]);
      }
      if (where.groupId === releaseId || postIds(where)?.includes('target-1')) {
        return Promise.resolve([
          makeTarget({
            groupId: releaseId,
            id: 'target-1',
            scheduledDate: now,
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ]);
      }
      return Promise.resolve([]);
    });
    prisma.post.updateMany.mockImplementation(
      ({ data }: { data: { groupId?: string } }) => {
        if (typeof data.groupId === 'string') {
          storedGroupId = data.groupId;
        }
        return Promise.resolve({ count: 1 });
      },
    );

    await service.publishTargetNow('org-1', 'user-1', legacyId, 'target-1');
    await service.publishTargetNow('org-1', 'user-1', legacyId, 'target-1');

    expect(prisma.postGroup.create).toHaveBeenCalledTimes(1);
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        postId: 'target-1',
        source: 'publish_now',
        userId: 'user-1',
      }),
    );
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: releaseId, postId: 'target-1' }),
      prisma,
    );
  });

  it('does not resolve a legacy target that belongs to another organization', async () => {
    prisma.postGroup.findFirst.mockImplementation(
      (args: GroupLookup | undefined) => {
        if (args?.where?.organizationId !== 'org-1') {
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      },
    );
    prisma.post.findFirst.mockImplementation((args: PostLookup | undefined) => {
      if (args?.where?.organizationId !== 'org-1') {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        ...makeTarget({ groupId: 'legacy-batch', id: 'target-1' }),
        ingredientLinks: [],
        parentId: null,
      });
    });

    await expect(
      service.scheduleTarget(
        'org-2',
        'user-1',
        'legacy-batch',
        'target-1',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'target-1',
          isDeleted: false,
          organizationId: 'org-2',
        }),
      }),
    );
    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('still 404s when a real release does not contain the scheduled target', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({ id: 'group-other' }),
    );
    prisma.post.findFirst.mockResolvedValue(null);

    await expect(
      service.scheduleTarget(
        'org-1',
        'user-1',
        'group-other',
        'target-missing',
        '2026-07-09T12:00:00.000Z',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('publishes a legacy group id when it still matches one root post', async () => {
    const legacyId = 'legacy-batch';
    const releaseId = 'release-created';
    let storedGroupId = legacyId;

    prisma.postGroup.create.mockImplementation(({ data }) =>
      Promise.resolve(makeGroup({ ...data, id: releaseId })),
    );
    prisma.postGroup.findFirst.mockImplementation(
      (args: GroupLookup | undefined) => {
        const where = args?.where;
        if (where?.organizationId !== 'org-1' || where.id !== releaseId) {
          return Promise.resolve(null);
        }
        return Promise.resolve(
          makeGroup({ id: releaseId, status: ReleaseStatus.DRAFT }),
        );
      },
    );
    prisma.post.findFirst.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1' || where.id !== 'target-1') {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        ...makeTarget({
          groupId: storedGroupId,
          id: 'target-1',
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
        ingredientLinks: [],
        parentId: null,
      });
    });
    prisma.post.findMany.mockImplementation((args: PostLookup | undefined) => {
      const where = args?.where;
      if (where?.organizationId !== 'org-1') {
        return Promise.resolve([]);
      }
      if (postIds(where)?.includes('target-1') || where.groupId === releaseId) {
        return Promise.resolve([
          makeTarget({
            groupId: releaseId,
            id: 'target-1',
            targetExecutionState: TargetExecutionState.SCHEDULED,
          }),
        ]);
      }
      if (where.groupId !== storedGroupId) {
        return Promise.resolve([]);
      }
      const roots = [
        { id: 'reply-1', isDeleted: false, parentId: 'target-1' },
        { id: 'deleted-root', isDeleted: true, parentId: null },
        { id: 'target-1', isDeleted: false, parentId: null },
      ].filter(
        (row) =>
          (where.isDeleted === undefined ||
            row.isDeleted === where.isDeleted) &&
          (where.parentId === undefined || row.parentId === where.parentId),
      );
      return Promise.resolve(roots.map((row) => ({ id: row.id })));
    });
    prisma.post.updateMany.mockImplementation(
      ({ data }: { data: { groupId?: string } }) => {
        if (typeof data.groupId === 'string') {
          storedGroupId = data.groupId;
        }
        return Promise.resolve({ count: 1 });
      },
    );

    const result = await service.publishNow('org-1', 'user-1', legacyId);

    expect(result.id).toBe(releaseId);
    expect(prisma.postGroup.create).toHaveBeenCalledTimes(1);
    expect(postLifecycleService.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: releaseId,
        organizationId: 'org-1',
        postId: 'target-1',
      }),
      prisma,
    );
    expect(postPublishQueueService.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        postId: 'target-1',
        source: 'publish_now',
      }),
    );

    await expect(
      service.publishNow('org-1', 'user-1', legacyId),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.postGroup.create).toHaveBeenCalledTimes(1);
  });

  it('rejects a legacy group id that matches several root posts', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(null);
    prisma.post.findMany.mockResolvedValue([
      { id: 'target-1' },
      { id: 'target-2' },
    ]);

    await expect(
      service.publishNow('org-1', 'user-1', 'legacy-batch'),
    ).rejects.toThrow(
      'This grouping has several posts. Publish each target separately.',
    );

    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('keeps a legacy group id with no root post as a missing release', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(null);
    prisma.post.findMany.mockResolvedValue([]);

    await expect(
      service.publishNow('org-1', 'user-1', 'legacy-batch'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId: 'legacy-batch',
          isDeleted: false,
          organizationId: 'org-1',
          parentId: null,
        }),
      }),
    );
    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('does not publish a legacy group id from another organization', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(null);
    prisma.post.findMany.mockResolvedValue([]);

    await expect(
      service.publishNow('org-2', 'user-1', 'legacy-batch'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          groupId: 'legacy-batch',
          isDeleted: false,
          organizationId: 'org-2',
          parentId: null,
        }),
      }),
    );
    expect(prisma.postGroup.create).not.toHaveBeenCalled();
  });

  it('writes YouTube privacy from visibility without dropping stored settings', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(
      makeGroup({
        baseContent: 'Launch video',
        id: 'group-1',
        media: [{ assetId: 'video-1', kind: 'video', order: 0 }],
      }),
    );
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({
        category: PostCategory.VIDEO,
        description: 'Launch video',
        platform: CredentialPlatform.YOUTUBE,
        targetSettings: { madeForKids: true, playlistId: 'playlist-1' },
        visibility: PostVisibility.PUBLIC,
      }),
    );

    await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
      visibility: PostVisibility.PRIVATE,
    });

    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetSettings: {
            madeForKids: true,
            playlistId: 'playlist-1',
            privacyStatus: PostVisibility.PRIVATE,
          },
          visibility: PostVisibility.PRIVATE,
        }),
      }),
    );
  });

  it('sets the quoted post on an X target update and clears it when dropped', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({ platform: CredentialPlatform.TWITTER }),
    );

    await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
      settings: { quotedPost: 'https://x.com/a/status/1856322244019101979' },
    });
    await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
      settings: { replyPolicy: 'everyone' },
    });

    const writes = prisma.post.updateMany.mock.calls.map(([call]) => {
      const { quoteTweetId, targetSettings } = (
        call as { data: Record<string, unknown> }
      ).data;
      return { quoteTweetId, targetSettings };
    });
    expect(writes).toEqual([
      {
        quoteTweetId: '1856322244019101979',
        targetSettings: { quotedPost: '1856322244019101979' },
      },
      { quoteTweetId: null, targetSettings: { replyPolicy: 'everyone' } },
    ]);
  });

  it('does not invent YouTube settings for a timezone-only target update', async () => {
    prisma.postGroup.findFirst.mockResolvedValue(makeGroup());
    prisma.post.findFirst.mockResolvedValue(
      makeTarget({ platform: CredentialPlatform.YOUTUBE }),
    );

    await service.updateTarget('org-1', 'user-1', 'group-1', 'target-1', {
      timezone: 'Europe/Malta',
    });

    expect(prisma.post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { timezone: 'Europe/Malta' },
      }),
    );
  });
});

type GroupLookup = {
  where?: { id?: string; organizationId?: string };
};

type PostLookup = {
  where?: {
    credentialId?: unknown;
    groupId?: string;
    id?: string | { in?: string[] };
    isDeleted?: boolean;
    organizationId?: string;
    parentId?: string | null;
  };
};

function postIds(where: PostLookup['where']): string[] | undefined {
  const id = where?.id;
  return id !== undefined && typeof id !== 'string' ? id.in : undefined;
}

function makeCredential(
  overrides: Partial<MockCredential> = {},
): MockCredential {
  return {
    accessToken: 'access-token-value',
    accessTokenExpiry: new Date('2026-09-01T00:00:00.000Z'),
    accessTokenSecret: null,
    brandId: 'brand-1',
    id: 'cred-x',
    isConnected: true,
    oauthToken: null,
    oauthTokenSecret: null,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    refreshToken: null,
    refreshTokenExpiry: null,
    ...overrides,
  };
}

function makeGroup(overrides: Partial<MockPostGroup> = {}): MockPostGroup {
  return {
    attachments: [],
    baseContent: 'Base content',
    brandId: 'brand-1',
    campaignId: null,
    createdAt: new Date('2026-07-08T22:25:13.000Z'),
    id: 'group-1',
    idempotencyKey: null,
    isDeleted: false,
    media: [],
    organizationId: 'org-1',
    ownerId: 'user-1',
    publishedAt: null,
    recurrence: null,
    scheduledAt: null,
    status: ReleaseStatus.SCHEDULED,
    statusTransitions: [],
    timezone: 'UTC',
    title: 'Launch note',
    updatedAt: new Date('2026-07-08T22:25:13.000Z'),
    ...overrides,
  };
}

function makeTarget(overrides: Partial<MockPostTarget> = {}): MockPostTarget {
  return {
    agentContextSource: null,
    agentContextVersion: null,
    agentStrategyId: null,
    agentThreadId: null,
    brandId: 'brand-1',
    category: PostCategory.POST,
    createdAt: new Date('2026-07-08T22:25:13.000Z'),
    credentialId: 'cred-x',
    description: 'Base content',
    externalId: null,
    externalShortcode: null,
    groupId: 'group-1',
    id: 'target-1',
    isDeleted: false,
    label: 'Launch note',
    lastAttemptAt: null,
    order: 0,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    publishApproval: {
      artifactVersionPinId: 'pin-1',
      id: 'approval-1',
      operationId: 'operation-1',
    },
    publishApprovalId: 'approval-1',
    publishedAt: null,
    retryCount: 0,
    scheduledDate: null,
    targetAttachments: [],
    targetError: null,
    targetExecutionState: TargetExecutionState.SCHEDULED,
    targetIdempotencyKey: null,
    targetReadiness: null,
    targetSettings: {},
    targetValidationIssues: [],
    targetValidationState: TargetValidationState.VALID,
    timezone: 'UTC',
    updatedAt: new Date('2026-07-08T22:25:13.000Z'),
    url: null,
    userId: 'user-1',
    visibility: PostVisibility.PUBLIC,
    workflowExecutionId: 'execution-1',
    ...overrides,
  };
}
