import 'reflect-metadata';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { PostsController } from '@api/collections/posts/controllers/posts.controller';
import {
  NOT_LIVE_WHERE,
  PROVIDER_DRAFT_WHERE,
  PUBLISHED_AND_LIVE_WHERE,
} from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import {
  ApiKeyScope,
  CredentialPlatform,
  IngredientStatus,
  PostCategory,
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  CHANNEL_VIDEO_GENERATION_SOURCE,
  isConvertingChannelVideo,
} from '@genfeedai/contracts/constants/channel-video.constant';
import { ingredientResponseIds } from '@genfeedai/serializers/helpers/media-delivery-projection.helper';
import { PostListSerializer } from '@genfeedai/serializers/server/content/post.serializer';
import { BadRequestException } from '@nestjs/common';
import { validate } from 'class-validator';
import { PostsQueryDto } from '../dto/posts-query.dto';

const evaluationProjection = {
  attachToItem: vi.fn(async (item: object) => ({ ...item, evaluation: null })),
  attachToPage: vi.fn(async (page: { docs: object[] }) => ({
    ...page,
    docs: page.docs.map((item) => ({ ...item, evaluation: null })),
  })),
} as unknown as ContentEvaluationProjectionService;

const makeUser = (overrides: Partial<User> = {}): User =>
  ({
    organizationId: 'org-1',
    brandId: 'brand-1',
    userId: 'user-1',
    role: 'member',
    ...overrides,
  }) as unknown as User;

describe('PostsController.buildFindAllQuery', () => {
  let controller: PostsController;

  beforeEach(() => {
    // Minimal stub — only buildFindAllQuery is under test here
    controller = {
      buildFindAllQuery: PostsController.prototype.buildFindAllQuery,
    } as unknown as PostsController;
  });

  it("lists only a brand-restricted API key's brands", () => {
    const { where } = controller.buildFindAllQuery(
      makeUser({ allowedBrandIds: ['brand-1', 'brand-2'] }),
      {} as PostsQueryDto,
    );

    expect(where.brandId).toEqual({ in: ['brand-1', 'brand-2'] });
  });

  it('adds no brand filter for a caller without a brand limit', () => {
    const { where } = controller.buildFindAllQuery(
      makeUser(),
      {} as PostsQueryDto,
    );

    expect(where).not.toHaveProperty('brandId');
  });

  it("loads each row's account and only its first media item", () => {
    const result = controller.buildFindAllQuery(
      makeUser(),
      {} as PostsQueryDto,
    );

    expect(result.include.credential.select).toMatchObject({
      externalAvatar: true,
      externalHandle: true,
      platform: true,
    });
    expect(result.include.ingredientLinks).toMatchObject({
      include: { ingredient: { select: { category: true, id: true } } },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      take: 1,
    });
  });

  it('loads media the response projection recognises, so the row gets a delivery grant', () => {
    const { select } = controller.buildFindAllQuery(
      makeUser(),
      {} as PostsQueryDto,
    ).include.ingredientLinks.include.ingredient;
    const ingredientRow = Object.fromEntries(
      Object.keys(select).map((column) => [
        column,
        column === 'category' ? 'IMAGE' : `${column}-value`,
      ]),
    );

    const response = PostListSerializer.serialize([
      { id: 'post-1', ingredients: [ingredientRow] },
    ]);

    expect(ingredientResponseIds(response)).toEqual(['id-value']);
  });

  it('loads what tells a converting video from a scheduled one', () => {
    const { select } = controller.buildFindAllQuery(
      makeUser(),
      {} as PostsQueryDto,
    ).include.ingredientLinks.include.ingredient;
    const stored: Record<string, unknown> = {
      generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
      status: IngredientStatus.PROCESSING,
    };
    const loaded = Object.fromEntries(
      Object.keys(select).map((column) => [column, stored[column]]),
    );

    expect(
      isConvertingChannelVideo(TargetExecutionState.SCHEDULED, [loaded]),
    ).toBe(true);
  });

  it('counts undecided review items for the requested agent only in assigned brands', () => {
    const { where } = controller.buildFindAllQuery(
      makeUser({ allowedBrandIds: ['brand-1'] }),
      { agentStrategyId: 'agent-1', reviewState: 'pending' } as PostsQueryDto,
    );
    expect(where).toMatchObject({
      organizationId: 'org-1',
      brandId: { in: ['brand-1'] },
      agentStrategyId: 'agent-1',
      isDeleted: false,
      parentId: null,
      AND: expect.arrayContaining([
        {
          reviewDecision: null,
          OR: [
            { reviewItemId: { not: '' } },
            { reviewTurboRunId: { not: '' } },
          ],
        },
      ]),
    });
  });
  it('accepts pending review in validated list queries and rejects other review filters', async () => {
    const query = Object.assign(new PostsQueryDto(), {
      reviewState: 'pending',
    });
    const options = { whitelist: true, forbidNonWhitelisted: true };
    expect(await validate(query, options)).toEqual([]);
    expect(
      await validate(Object.assign(query, { reviewState: 'invalid' }), options),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'reviewState' }),
      ]),
    );
  });
  it('filters an agent without dropping tenant and brand scope', () => {
    const result = controller.buildFindAllQuery(makeUser(), {
      agentStrategyId: 'agent-1',
      brandId: 'brand-1',
    } as PostsQueryDto);
    expect(result.where).toMatchObject({
      agentStrategyId: 'agent-1',
      brandId: 'brand-1',
      organizationId: 'org-1',
      isDeleted: false,
    });
  });

  it('narrows persisted source without dropping tenant and brand predicates', () => {
    const result = controller.buildFindAllQuery(makeUser(), {
      source: 'extension',
      brandId: 'brand-1',
    } as PostsQueryDto);
    expect(result.where).toMatchObject({
      organizationId: 'org-1',
      brandId: 'brand-1',
      isDeleted: false,
      source: 'extension',
    });
  });

  it('uses parentId (scalar FK) not parent (relation alias)', () => {
    const query: PostsQueryDto = {} as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).not.toHaveProperty('parent');
    expect(result.where).toHaveProperty('parentId', null);
  });

  it('includes { parentId: null } branch for top-level posts', () => {
    const query: PostsQueryDto = {} as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).toMatchObject({ parentId: null });
  });

  it('keeps ownership on the canonical scalar FK', () => {
    const query: PostsQueryDto = {} as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).toHaveProperty('organizationId', 'org-1');
  });

  it('maps publicationState posted onto live posts, leaving out TikTok Inbox receipts', () => {
    const query = { publicationState: 'posted' } as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).toMatchObject({ AND: [PUBLISHED_AND_LIVE_WHERE] });
  });

  it('maps publicationState not-posted onto everything not live, TikTok Inbox receipts included', () => {
    const query = { publicationState: 'not-posted' } as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).toMatchObject({ AND: [NOT_LIVE_WHERE] });
  });

  it('lets an explicit executionState filter win over publicationState', () => {
    const query = {
      executionState: TargetExecutionState.FAILED,
      publicationState: 'posted',
    } as PostsQueryDto;
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(result.where).toMatchObject({
      AND: [{ OR: [{ targetExecutionState: TargetExecutionState.FAILED }] }],
    });
    expect(JSON.stringify(result.where)).not.toContain('"status"');
  });

  it('filters executionState published to live posts and draft to drafts plus Inbox receipts', () => {
    const published = controller.buildFindAllQuery(makeUser(), {
      executionState: TargetExecutionState.PUBLISHED,
    } as PostsQueryDto);
    const draft = controller.buildFindAllQuery(makeUser(), {
      executionState: TargetExecutionState.DRAFT,
    } as PostsQueryDto);

    expect(published.where).toMatchObject({
      AND: [{ OR: [PUBLISHED_AND_LIVE_WHERE] }],
    });
    expect(draft.where).toMatchObject({
      AND: [
        {
          OR: [
            {
              OR: [
                { targetExecutionState: TargetExecutionState.DRAFT },
                PROVIDER_DRAFT_WHERE,
              ],
            },
          ],
        },
      ],
    });
  });

  it('ignores leftover Post.status query params', () => {
    const query = { status: 'draft' } as PostsQueryDto & { status: string };
    const result = controller.buildFindAllQuery(makeUser(), query);

    expect(JSON.stringify(result.where)).not.toContain('"status"');
  });
});

describe('PostsController editor media and account', () => {
  it('loads the actual account and scoped video duration metadata for the editor', async () => {
    const findAll = vi.fn().mockResolvedValue({ docs: [] });
    const controller = new PostsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findAll } as never,
      {} as never,
    );
    const request = {
      headers: {},
      get: vi.fn().mockReturnValue('localhost'),
      path: '/posts/post-1',
      protocol: 'https',
    } as never;
    await expect(
      controller.findOne(request, makeUser(), 'post-1'),
    ).rejects.toMatchObject({
      status: 404,
      response: { detail: 'Post not found' },
    });
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'post-1', organizationId: 'org-1', isDeleted: false },
        include: {
          credential: {
            select: expect.objectContaining({
              externalName: true,
              externalHandle: true,
              id: true,
            }),
          },
          ingredientLinks: {
            include: { ingredient: { include: { metadata: true } } },
            orderBy: [{ position: 'asc' }, { id: 'asc' }],
            where: {
              ingredient: { organizationId: 'org-1' },
            },
          },
        },
      }),
      { pagination: false },
    );
  });
});

describe('PostsController.create scheduling', () => {
  const request = {
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/posts',
    protocol: 'https',
  } as never;

  it('keeps a scheduled post scheduled however warmed up the account is', async () => {
    const activitiesService = { record: vi.fn().mockResolvedValue({}) };
    const credentialsService = {
      findOne: vi.fn().mockResolvedValue({
        id: 'credential-1',
        description: 'Account description',
        label: 'X Account',
        platform: CredentialPlatform.TWITTER,
      }),
    };
    const ingredientsService = {
      findApprovedImagesByCampaign: vi.fn(),
      findByIds: vi.fn(),
    };
    const quotaService = { verifyQuota: vi.fn().mockResolvedValue(undefined) };
    const postsService = {
      create: vi.fn().mockResolvedValue({
        id: 'post-1',
        status: PostStatus.PENDING,
      }),
      handleYoutubePost: vi.fn(),
    };
    const controller = new PostsController(
      activitiesService as never,
      credentialsService as never,
      ingredientsService as never,
      quotaService as never,
      {} as never,
      postsService as never,
      { error: vi.fn(), log: vi.fn() } as never,
      evaluationProjection,
    );

    await controller.create(request, makeUser(), {
      category: PostCategory.TEXT,
      credentialId: 'credential-1',
      description: 'Scheduled content',
      ingredients: [],
      label: 'Scheduled content',
      scheduledDate: new Date('2026-07-01T10:00:00.000Z'),
      targetExecutionState: TargetExecutionState.SCHEDULED,
      tags: [],
    });

    expect(postsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        targetExecutionState: TargetExecutionState.SCHEDULED,
        visibility: PostVisibility.PUBLIC,
      }),
    );
  });

  it('rejects a draft-only API key before scheduling side effects', async () => {
    const credentialsService = { findOne: vi.fn() };
    const controller = new PostsController(
      {} as never,
      credentialsService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { error: vi.fn(), log: vi.fn() } as never,
      evaluationProjection,
    );

    await expect(
      controller.create(
        request,
        makeUser({
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_DRAFT],
        }),
        {
          category: PostCategory.TEXT,
          credentialId: 'credential-1',
          description: 'Scheduled content',
          ingredients: [],
          label: 'Scheduled content',
          scheduledDate: new Date('2026-07-01T10:00:00.000Z'),
          targetExecutionState: TargetExecutionState.SCHEDULED,
          tags: [],
        },
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
      }),
    });
    expect(credentialsService.findOne).not.toHaveBeenCalled();
  });

  it('treats omitted execution state as draft when no scheduled date is set', async () => {
    const credentialsService = { findOne: vi.fn().mockResolvedValue(null) };
    const controller = new PostsController(
      {} as never,
      credentialsService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { error: vi.fn(), log: vi.fn() } as never,
      evaluationProjection,
    );

    await expect(
      controller.create(
        request,
        makeUser({
          isApiKey: true,
          scopes: [ApiKeyScope.POSTS_DRAFT],
        }),
        {
          category: PostCategory.TEXT,
          credentialId: 'credential-1',
          description: 'Draft content',
          ingredients: [],
          label: 'Draft content',
          tags: [],
        },
      ),
    ).rejects.toBeDefined();
    expect(credentialsService.findOne).toHaveBeenCalled();
  });

  it('declares all dynamically resolved post creation scopes', () => {
    expect(
      Reflect.getMetadata(API_KEY_SCOPES_KEY, PostsController.prototype.create),
    ).toEqual([
      ApiKeyScope.POSTS_DRAFT,
      ApiKeyScope.POSTS_SCHEDULE,
      ApiKeyScope.POSTS_PUBLISH,
    ]);
  });
});

describe('PostsController.patch publishing scopes', () => {
  const request = {
    context: {},
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/posts/ckpost0000000000000000001',
    protocol: 'https',
  } as never;
  const postId = 'ckpost0000000000000000001';

  const makeController = (existingState: TargetExecutionState) => {
    const postsService = {
      findOne: vi.fn().mockResolvedValue({
        id: postId,
        targetExecutionState: existingState,
        userId: 'user-1',
      }),
      patch: vi.fn(),
    };
    return {
      controller: new PostsController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        postsService as never,
        { error: vi.fn(), log: vi.fn() } as never,
        evaluationProjection,
      ),
      postsService,
    };
  };

  it.each([
    [
      'moving a draft to scheduled',
      TargetExecutionState.DRAFT,
      { targetExecutionState: TargetExecutionState.SCHEDULED },
      [ApiKeyScope.POSTS_DRAFT],
      ApiKeyScope.POSTS_SCHEDULE,
    ],
    [
      'editing an existing scheduled post',
      TargetExecutionState.SCHEDULED,
      { label: 'Changed label' },
      [ApiKeyScope.POSTS_DRAFT],
      ApiKeyScope.POSTS_SCHEDULE,
    ],
    [
      'moving a draft to published',
      TargetExecutionState.DRAFT,
      { targetExecutionState: TargetExecutionState.PUBLISHED },
      [ApiKeyScope.POSTS_SCHEDULE],
      ApiKeyScope.POSTS_PUBLISH,
    ],
  ])(
    'fails closed before writes when %s',
    async (_case, existingState, updateDto, scopes, requiredScope) => {
      const { controller, postsService } = makeController(existingState);

      await expect(
        controller.patch(
          request,
          makeUser({ isApiKey: true, scopes }),
          postId,
          updateDto,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
          requiredScopes: [requiredScope],
        }),
      });
      expect(postsService.patch).not.toHaveBeenCalled();
    },
  );
});

describe('PostsController.patch to published', () => {
  const request = {
    context: {},
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/posts/ckpost0000000000000000001',
    protocol: 'https',
  } as never;
  const postId = 'ckpost0000000000000000001';

  const makeController = (existingState: TargetExecutionState) => {
    const postsService = {
      findOne: vi.fn().mockResolvedValue({
        id: postId,
        targetExecutionState: existingState,
        userId: 'user-1',
      }),
      patch: vi.fn().mockResolvedValue({ id: postId }),
    };
    return {
      controller: new PostsController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        postsService as never,
        { error: vi.fn(), log: vi.fn() } as never,
        evaluationProjection,
      ),
      postsService,
    };
  };
  const fullScopes = [
    ApiKeyScope.POSTS_DRAFT,
    ApiKeyScope.POSTS_SCHEDULE,
    ApiKeyScope.POSTS_PUBLISH,
  ];

  it.each([
    TargetExecutionState.DRAFT,
    TargetExecutionState.SCHEDULED,
    TargetExecutionState.FAILED,
  ])(
    'refuses to move a %s post to published, even with every scope',
    async (existingState) => {
      const { controller, postsService } = makeController(existingState);

      await expect(
        controller.patch(
          request,
          makeUser({ isApiKey: true, scopes: fullScopes }),
          postId,
          { targetExecutionState: TargetExecutionState.PUBLISHED },
        ),
      ).rejects.toThrow(/cannot be moved from \w+ to published by an edit/);
      expect(postsService.patch).not.toHaveBeenCalled();
    },
  );

  it('still lets an edit change a post that is already published', async () => {
    const { controller, postsService } = makeController(
      TargetExecutionState.PUBLISHED,
    );

    await controller.patch(
      request,
      makeUser({ isApiKey: true, scopes: fullScopes }),
      postId,
      { targetExecutionState: TargetExecutionState.PUBLISHED },
    );

    expect(postsService.patch).toHaveBeenCalledTimes(1);
  });
});

describe('PostsController.patch execution state (#11692)', () => {
  const postId = 'ckpost0000000000000000001';
  const request = {
    context: {},
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: `/posts/${postId}`,
    protocol: 'https',
  } as never;

  const makeController = (existingState: TargetExecutionState) => {
    const postsService = {
      findOne: vi.fn().mockResolvedValue({
        id: postId,
        targetExecutionState: existingState,
        userId: 'user-1',
      }),
      patch: vi.fn().mockResolvedValue({ id: postId, userId: 'user-1' }),
    };
    return {
      controller: new PostsController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        postsService as never,
        { error: vi.fn(), log: vi.fn() } as never,
        evaluationProjection,
      ),
      postsService,
    };
  };

  it.each([
    [TargetExecutionState.DRAFT, TargetExecutionState.FAILED],
    [TargetExecutionState.DRAFT, TargetExecutionState.PUBLISHED],
    [TargetExecutionState.DRAFT, TargetExecutionState.PUBLISHING],
    [TargetExecutionState.SCHEDULED, TargetExecutionState.PUBLISHED],
    [TargetExecutionState.SCHEDULED, TargetExecutionState.FAILED],
    [TargetExecutionState.FAILED, TargetExecutionState.PUBLISHED],
    [TargetExecutionState.PUBLISHED, TargetExecutionState.DRAFT],
    [TargetExecutionState.PUBLISHING, TargetExecutionState.SCHEDULED],
    [TargetExecutionState.CANCELLED, TargetExecutionState.PUBLISHED],
  ])(
    'refuses an edit that moves a %s post to %s, before any write',
    async (from, to) => {
      const { controller, postsService } = makeController(from);

      await expect(
        controller.patch(request, makeUser(), postId, {
          targetExecutionState: to,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(postsService.patch).not.toHaveBeenCalled();
    },
  );

  it.each([
    [TargetExecutionState.DRAFT, TargetExecutionState.SCHEDULED],
    [TargetExecutionState.SCHEDULED, TargetExecutionState.DRAFT],
    [TargetExecutionState.SCHEDULED, TargetExecutionState.PAUSED],
    [TargetExecutionState.SCHEDULED, TargetExecutionState.CANCELLED],
    [TargetExecutionState.FAILED, TargetExecutionState.DRAFT],
    [TargetExecutionState.CANCELLED, TargetExecutionState.DRAFT],
  ])('lets an edit move a %s post to %s', async (from, to) => {
    const { controller, postsService } = makeController(from);

    await controller.patch(request, makeUser(), postId, {
      targetExecutionState: to,
    });

    expect(postsService.patch).toHaveBeenCalledTimes(1);
  });

  it.each([
    TargetExecutionState.PUBLISHED,
    TargetExecutionState.FAILED,
    TargetExecutionState.PUBLISHING,
  ])(
    'still lets an edit of a %s post send the state it already has',
    async (state) => {
      const { controller, postsService } = makeController(state);

      await controller.patch(request, makeUser(), postId, {
        label: 'Edited label',
        targetExecutionState: state,
      });

      expect(postsService.patch).toHaveBeenCalledTimes(1);
    },
  );
});

describe('PostsController.create execution state (#11692)', () => {
  const request = {
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    path: '/posts',
    protocol: 'https',
  } as never;

  it.each([
    TargetExecutionState.FAILED,
    TargetExecutionState.PUBLISHED,
    TargetExecutionState.PUBLISHING,
  ])('refuses to create a post that is already %s', async (state) => {
    const postsService = { create: vi.fn() };
    const controller = new PostsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      postsService as never,
      { error: vi.fn(), log: vi.fn() } as never,
      evaluationProjection,
    );

    await expect(
      controller.create(request, makeUser(), {
        targetExecutionState: state,
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(postsService.create).not.toHaveBeenCalled();
  });
});

describe('PostsController.findAll (#1223)', () => {
  const request = {
    get: vi.fn().mockReturnValue('localhost'),
    headers: {},
    originalUrl: '/v1/posts',
    path: '/posts',
    protocol: 'https',
  } as never;

  const makeController = (findAll: ReturnType<typeof vi.fn>) =>
    new PostsController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { findAll } as never,
      { debug: vi.fn(), error: vi.fn(), log: vi.fn() } as never,
      evaluationProjection,
    );

  const paginated = (docs: Array<Record<string, unknown>>) => ({
    docs,
    hasNextPage: false,
    hasPrevPage: false,
    limit: 20,
    nextPage: null,
    page: 1,
    pages: 1,
    pagingCounter: 1,
    prevPage: null,
    total: docs.length,
    totalDocs: docs.length,
    totalPages: 1,
  });

  it('returns a JSON:API collection document ({ data: [...] }), not a raw docs array', async () => {
    const findAll = vi.fn().mockResolvedValue(
      paginated([
        {
          id: 'ckpost0000000000000000001',
          label: 'A',
          status: PostStatus.DRAFT,
        },
        {
          id: 'ckpost0000000000000000002',
          label: 'B',
          status: PostStatus.SCHEDULED,
        },
      ]),
    );
    const controller = makeController(findAll);

    const result = (await controller.findAll(
      request,
      makeUser(),
      {} as PostsQueryDto,
    )) as { data: Array<{ id: string; type: string }> };

    // Before the fix, `PostListSerializer` was `undefined`, so
    // `serializeCollection` returned the raw `docs` array — the exact shape the
    // calendar client rejects with "expected collection data".
    expect(Array.isArray(result)).toBe(false);
    expect(Array.isArray(result.data)).toBe(true);
    expect(result.data).toHaveLength(2);
    expect(result.data[0]).toMatchObject({
      id: 'ckpost0000000000000000001',
      type: 'post',
    });
  });

  it('serializes an empty result set as { data: [] }', async () => {
    const findAll = vi.fn().mockResolvedValue(paginated([]));
    const controller = makeController(findAll);

    const result = (await controller.findAll(
      request,
      makeUser(),
      {} as PostsQueryDto,
    )) as { data: unknown[] };

    expect(result.data).toEqual([]);
  });

  it('is no longer restricted to superadmins (no roles metadata on the handler)', () => {
    // The prior `@RolesDecorator('superadmin')` 403'd every non-superadmin,
    // breaking the normal-user calendar. Removing it falls back to the
    // class-level RolesGuard (org-membership) + ownership-scoped query.
    const roles = Reflect.getMetadata(
      'roles',
      PostsController.prototype.findAll,
    );
    expect(roles).toBeUndefined();
  });
});

describe('PostsService.listContentMentions', () => {
  const prisma = {
    post: {
      findMany: vi.fn(),
    },
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
  };

  let service: PostsService;

  beforeEach(() => {
    prisma.post.findMany.mockReset();
    service = new PostsService(
      prisma as never,
      logger as never,
      { completeMissions: vi.fn().mockResolvedValue([]) } as never,
    );
  });

  it('returns recent organization posts as content mentions', async () => {
    prisma.post.findMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        category: PostCategory.TEXT,
        description: 'Fallback text',
        entityArticle: null,
        entityIngredient: {
          cdnUrl: 'https://cdn.test/image.png',
          sampleAudioUrl: null,
        },
        id: 'post-1',
        label: 'Launch thread',
      },
      {
        brandId: null,
        category: PostCategory.IMAGE,
        description: 'Article fallback',
        entityArticle: {
          coverImageUrl: 'https://cdn.test/article.png',
          label: 'Article title',
        },
        entityIngredient: null,
        id: 'post-2',
        label: null,
      },
    ]);

    const result = await service.listContentMentions('org-1');

    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 50,
        where: {
          isDeleted: false,
          organizationId: 'org-1',
        },
      }),
    );
    expect(result).toEqual([
      {
        brandId: 'brand-1',
        contentTitle: 'Launch thread',
        contentType: 'text',
        id: 'post-1',
        thumbnailUrl: 'https://cdn.test/image.png',
      },
      {
        brandId: null,
        contentTitle: 'Article title',
        contentType: 'image',
        id: 'post-2',
        thumbnailUrl: 'https://cdn.test/article.png',
      },
    ]);
  });

  it('filters the conversation brand without widening organization or soft-delete scope', async () => {
    prisma.post.findMany.mockResolvedValue([]);
    await service.listContentMentions('org-1', 'brand-1');
    expect(prisma.post.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ brandId: true }),
        where: {
          brandId: 'brand-1',
          organizationId: 'org-1',
          isDeleted: false,
        },
      }),
    );
  });

  it('does not query without organization scope', async () => {
    const result = await service.listContentMentions('');

    expect(result).toEqual([]);
    expect(prisma.post.findMany).not.toHaveBeenCalled();
  });
});

describe('PostsController keeps YouTube in the Genfeed app', () => {
  const asController = () =>
    ({
      buildFindAllQuery: PostsController.prototype.buildFindAllQuery,
    }) as unknown as PostsController;
  const request = {
    headers: {},
    get: vi.fn().mockReturnValue('localhost'),
    path: '/posts/post-1',
    protocol: 'https',
  } as never;

  describe('list', () => {
    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube out of the list for %s but keeps posts with no platform',
      (_name, origin) => {
        const { where } = runWithActionOrigin(origin, () =>
          asController().buildFindAllQuery(makeUser(), {} as PostsQueryDto),
        );

        expect(where).toMatchObject({
          AND: [
            {
              OR: [
                { platform: null },
                { platform: { notIn: ['youtube', 'YOUTUBE'] } },
              ],
            },
            {
              OR: [
                { credentialId: null },
                { credential: { is: { platform: { not: 'YOUTUBE' } } } },
              ],
            },
          ],
        });
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses a list asking for YouTube by name for %s',
      (_name, origin) => {
        expect(() =>
          runWithActionOrigin(origin, () =>
            asController().buildFindAllQuery(makeUser(), {
              platform: 'youtube',
            } as PostsQueryDto),
          ),
        ).toThrow(YoutubeAppOnlyException);
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'still lists another platform by name for %s',
      (_name, origin) => {
        const { where } = runWithActionOrigin(origin, () =>
          asController().buildFindAllQuery(makeUser(), {
            platform: 'twitter',
          } as PostsQueryDto),
        );

        expect(where).toMatchObject({ platform: 'twitter' });
      },
    );

    it.each(IN_APP_CALLERS)(
      'lists every platform, YouTube included, for %s',
      (_name, origin) => {
        const { where } = runWithActionOrigin(origin, () =>
          asController().buildFindAllQuery(makeUser(), {} as PostsQueryDto),
        );

        expect(JSON.stringify(where)).not.toContain('youtube');

        const named = runWithActionOrigin(origin, () =>
          asController().buildFindAllQuery(makeUser(), {
            platform: 'youtube',
          } as PostsQueryDto),
        );
        expect(named.where).toMatchObject({ platform: 'youtube' });
      },
    );
  });

  describe('read by id', () => {
    const controllerFor = (platform: string) =>
      new PostsController(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {
          findAll: vi.fn().mockResolvedValue({
            docs: [{ id: 'post-1', platform }],
          }),
        } as never,
        {} as never,
      );

    it.each(OUTSIDE_CALLERS)(
      'refuses a YouTube post named by id for %s',
      async (_name, origin) => {
        await expect(
          runWithActionOrigin(origin, () =>
            controllerFor('youtube').findOne(request, makeUser(), 'post-1'),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      },
    );

    it.each(IN_APP_CALLERS)(
      'still reads a YouTube post by id for %s',
      async (_name, origin) => {
        // The post exists, so the read gets past the platform check and fails
        // later on the stub's missing projection, never on YouTube.
        await expect(
          runWithActionOrigin(origin, () =>
            controllerFor('youtube').findOne(request, makeUser(), 'post-1'),
          ),
        ).rejects.not.toBeInstanceOf(YoutubeAppOnlyException);
      },
    );
  });
});
