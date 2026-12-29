import type { PostDocument } from '@api/collections/posts/post.schema';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PublicPostsController } from '@api/endpoints/public/controllers/posts/public.posts.controller';
import { PUBLIC_POSTS_ORDER_BY } from '@api/endpoints/public/utils/public-posts-order.util';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { PostVisibility, TargetExecutionState } from '@genfeedai/contracts';
import { postVisibilityReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

const createBaseQuery = (partial: Partial<BaseQueryDto> = {}): BaseQueryDto =>
  ({
    isDeleted: false,
    limit: 10,
    page: 1,
    sort: 'createdAt: -1',
    ...partial,
  }) as BaseQueryDto;

vi.mock('@api/helpers/utils/response/response.util', () => ({
  returnNotFound: vi.fn((type, id) => ({
    errors: [
      { detail: `${type} ${id} not found`, status: '404', title: 'Not Found' },
    ],
  })),
  serializeCollection: vi.fn((_req, _serializer, data) => ({
    data: data.docs || data,
  })),
  serializeSingle: vi.fn((_req, _serializer, data) => ({ data })),
  setTopLinks: vi.fn((_req, opts) => opts),
}));

vi.mock('@genfeedai/serializers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/serializers')>();
  return {
    ...actual,
    PublicPostSerializer: {
      opts: {},
      serialize: vi.fn((data) => data),
    },
  };
});

describe('PublicPostsController', () => {
  let controller: PublicPostsController;
  let postsService: vi.Mocked<PostsService>;
  let loggerService: vi.Mocked<LoggerService>;
  const enqueuePublicMissing = vi.fn();

  const mockRequest = {
    originalUrl: '/api/public/posts',
    query: {},
  } as Request;

  const postFindMany = vi.fn();
  const queryRaw = vi.fn();

  beforeEach(async () => {
    postFindMany.mockReset();
    enqueuePublicMissing.mockReset();
    enqueuePublicMissing.mockResolvedValue(undefined);
    postFindMany.mockResolvedValue([]);
    queryRaw.mockReset();
    queryRaw.mockResolvedValue([]);
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicPostsController],
      providers: [
        {
          provide: PostsService,
          useValue: {
            findAll: vi.fn(),
            findOne: vi.fn(),
            prisma: { $queryRaw: queryRaw, post: { findMany: postFindMany } },
          },
        },
        {
          provide: MediaDerivativePreparationService,
          useValue: { enqueuePublicMissing },
        },
        {
          provide: LoggerService,
          useValue: {
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PublicPostsController>(PublicPostsController);
    postsService = module.get(PostsService);
    loggerService = module.get(LoggerService);

    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findPublicPosts', () => {
    it('should return public posts list', async () => {
      const query = createBaseQuery();
      const mockPosts = {
        docs: [
          { id: 'pub1', title: 'Post 1' },
          { id: 'pub2', title: 'Post 2' },
        ],
        page: 1,
        totalDocs: 2,
      };

      postsService.findAll.mockResolvedValue(
        mockPosts as unknown as AggregatePaginateResult<PostDocument>,
      );

      const result = await controller.findPublicPosts(mockRequest, query);

      expect(postsService.findAll).toHaveBeenCalled();
      expect(result).toEqual({ data: mockPosts.docs });
    });

    it('returns each post with the totals of its latest analytics day', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [
          { brand: { isPublicAnalyticsEnabled: true }, id: 'measured' },
          { brand: { isPublicAnalyticsEnabled: true }, id: 'not-measured' },
        ],
        page: 1,
        totalDocs: 2,
      } as unknown as AggregatePaginateResult<PostDocument>);
      queryRaw.mockResolvedValue([
        {
          engagementRate: 4.5,
          postId: 'measured',
          totalComments: 4,
          totalLikes: 90,
          totalSaves: 6,
          totalShares: 8,
          totalViews: 2000,
        },
      ]);

      const result = await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
      );

      expect(result.data).toEqual([
        {
          avgEngagementRate: 4.5,
          brand: { isPublicAnalyticsEnabled: true },
          id: 'measured',
          totalComments: 4,
          totalLikes: 90,
          totalSaves: 6,
          totalShares: 8,
          totalViews: 2000,
        },
        { brand: { isPublicAnalyticsEnabled: true }, id: 'not-measured' },
      ]);
    });

    it('returns no counts for a brand with Public analytics off, and does not read them', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [{ brand: { isPublicAnalyticsEnabled: false }, id: 'private' }],
        page: 1,
        totalDocs: 1,
      } as unknown as AggregatePaginateResult<PostDocument>);
      queryRaw.mockResolvedValue([
        { engagementRate: 9, postId: 'private', totalViews: 5000 },
      ]);

      const result = await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
      );

      expect(result.data).toEqual([
        { brand: { isPublicAnalyticsEnabled: false }, id: 'private' },
      ]);
      expect(queryRaw).not.toHaveBeenCalled();
    });

    it('lists top-level posts only, never the first-comment rows of a post', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      const { where } = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(where.parentId).toBeNull();
    });

    it('reads frame size from the media metadata, not the Ingredient row', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      const include = (
        postsService.findAll.mock.calls[0][0] as {
          include: {
            ingredientLinks: {
              include: { ingredient: { select: Record<string, unknown> } };
            };
          };
        }
      ).include;
      const select = include.ingredientLinks.include.ingredient.select;
      expect(select.metadata).toEqual({
        select: { height: true, width: true },
      });
      expect(select).not.toHaveProperty('height');
      expect(select).not.toHaveProperty('width');
    });

    it('leaves deleted media out of the post list', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      const { include } = postsService.findAll.mock.calls[0][0] as {
        include: {
          ingredientLinks: { where: { ingredient: { isDeleted: boolean } } };
        };
      };
      expect(include.ingredientLinks.where).toEqual({
        ingredient: { isDeleted: false },
      });
    });

    it('returns media dimensions from metadata and none when it is missing', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [
          {
            id: 'with-media',
            ingredients: [
              { id: 'a', metadata: { height: 720, width: 1280 } },
              { id: 'b', metadata: null },
            ],
          },
          { id: 'text-only' },
        ],
        page: 1,
        totalDocs: 2,
      } as unknown as AggregatePaginateResult<PostDocument>);

      const result = await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
      );

      expect(result).toEqual({
        data: [
          {
            id: 'with-media',
            ingredients: [{ height: 720, id: 'a', width: 1280 }, { id: 'b' }],
          },
          { id: 'text-only' },
        ],
      });
    });

    it('queues the public copy of the media a listed post shows', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [
          { id: 'one', ingredients: [{ id: 'a' }, { id: 'b' }] },
          { id: 'two', ingredients: [{ id: 'b' }] },
          { id: 'text-only' },
        ],
        page: 1,
        totalDocs: 3,
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      expect(enqueuePublicMissing).toHaveBeenCalledWith(
        ['a', 'b'],
        'public-share',
      );
    });

    it('lists one card per post across creators, never merging two creators', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);
      const copy = {
        description: 'Shipped the new studio today',
        publishedAt: new Date('2026-11-08T10:00:00.000Z'),
      };
      postFindMany.mockResolvedValueOnce([
        { id: 'a-instagram' },
        { id: 'a-x' },
        { id: 'b-x' },
      ]);
      queryRaw.mockResolvedValueOnce([
        { ...copy, brandId: 'a', id: 'a-instagram', platform: 'instagram' },
        { ...copy, brandId: 'a', id: 'a-x', platform: 'twitter' },
        { ...copy, brandId: 'b', id: 'b-x', platform: 'linkedin' },
      ]);

      await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
        undefined,
        undefined,
        undefined,
        undefined,
        'video',
        'true',
      );

      const { where } = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(where.id).toEqual({ notIn: ['a-x'] });
      // Grouping reads the same public posts the list shows.
      const { where: groupWhere } = postFindMany.mock.calls[0][0];
      expect(groupWhere).toMatchObject({
        brand: { is: { isDeleted: false, scope: 'PUBLIC' } },
        ingredientLinks: where.ingredientLinks,
        isDeleted: false,
        isHiddenFromProfile: false,
        removedFromPlatformAt: null,
      });
    });

    it('queues every media item of a page that holds more than one batch', async () => {
      const ids = Array.from({ length: 120 }, (_, index) => `media-${index}`);
      postsService.findAll.mockResolvedValue({
        docs: [{ id: 'one', ingredients: ids.map((id) => ({ id })) }],
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      const batches = enqueuePublicMissing.mock.calls.map(([batch]) => batch);
      expect(batches.flat()).toEqual(ids);
      expect(batches.every((batch) => batch.length <= 50)).toBe(true);
    });

    it('still answers when the media cannot be queued', async () => {
      enqueuePublicMissing.mockRejectedValue(new Error('queue down'));
      postsService.findAll.mockResolvedValue({
        docs: [{ id: 'one', ingredients: [{ id: 'a' }] }],
        page: 1,
        totalDocs: 1,
      } as unknown as AggregatePaginateResult<PostDocument>);

      const result = await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
      );

      expect(result).toEqual({
        data: [{ id: 'one', ingredients: [{ id: 'a' }] }],
      });
    });

    it('lists the copies of one post once, through the group lead', async () => {
      const query = createBaseQuery();
      const brandId = testId('brand');
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);
      postFindMany.mockResolvedValueOnce([
        { id: 'native' },
        { id: 'x-copy' },
        { id: 'x-other' },
      ]);
      queryRaw.mockResolvedValueOnce([
        {
          description: 'Shipped the new studio today',
          id: 'native',
          platform: 'genfeed',
          publishedAt: new Date('2026-11-08T10:00:00.000Z'),
        },
        {
          description: 'Something else',
          id: 'x-other',
          platform: 'twitter',
          publishedAt: new Date('2026-11-08T10:01:00.000Z'),
        },
        {
          description: 'Shipped the new studio today',
          id: 'x-copy',
          platform: 'twitter',
          publishedAt: new Date('2026-11-08T10:01:00.000Z'),
        },
      ]);

      await controller.findPublicPosts(mockRequest, query, undefined, brandId);

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.id).toEqual({ notIn: ['x-copy'] });
    });

    it('lists the copies of a post on two networks as one card with the totals of both', async () => {
      const brandId = testId('brand');
      postFindMany.mockResolvedValueOnce([{ id: 'x-post' }, { id: 'li-post' }]);
      queryRaw
        .mockResolvedValueOnce([
          {
            description: 'Shipped the new studio today',
            groupId: 'g1',
            id: 'x-post',
            platform: 'twitter',
            publishedAt: new Date('2026-11-08T10:00:00.000Z'),
            url: 'https://x.com/acme/status/1',
          },
          {
            description: 'Shipped the new studio today, on LinkedIn',
            groupId: 'g1',
            id: 'li-post',
            platform: 'linkedin',
            publishedAt: new Date('2026-11-08T10:05:00.000Z'),
            url: 'https://www.linkedin.com/feed/update/1',
          },
        ])
        .mockResolvedValueOnce([
          {
            engagementRate: 10,
            postId: 'x-post',
            totalComments: 1,
            totalLikes: 14,
            totalSaves: 0,
            totalShares: 3,
            totalViews: 100,
          },
          {
            engagementRate: 20,
            postId: 'li-post',
            totalComments: 2,
            totalLikes: 7,
            totalSaves: 1,
            totalShares: 2,
            totalViews: 300,
          },
        ]);
      // The lead is the first published, and the only post the page returns.
      postsService.findAll.mockResolvedValue({
        docs: [{ brand: { isPublicAnalyticsEnabled: true }, id: 'x-post' }],
        page: 1,
        totalDocs: 1,
      } as unknown as AggregatePaginateResult<PostDocument>);

      const result = await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
        undefined,
        brandId,
      );

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.id).toEqual({ notIn: ['li-post'] });
      expect(result.data).toEqual([
        {
          avgEngagementRate: 17.5,
          brand: { isPublicAnalyticsEnabled: true },
          crossPosts: [
            {
              platform: 'linkedin',
              url: 'https://www.linkedin.com/feed/update/1',
            },
          ],
          id: 'x-post',
          totalComments: 3,
          totalLikes: 21,
          totalSaves: 1,
          totalShares: 5,
          totalViews: 400,
        },
      ]);
    });

    it('shows no counts for a post group of a brand with Public analytics off', async () => {
      const brandId = testId('brand');
      postFindMany.mockResolvedValueOnce([{ id: 'x-post' }, { id: 'li-post' }]);
      queryRaw.mockResolvedValueOnce([
        {
          description: 'Shipped the new studio today',
          groupId: 'g1',
          id: 'x-post',
          platform: 'twitter',
          publishedAt: new Date('2026-11-08T10:00:00.000Z'),
          url: 'https://x.com/acme/status/1',
        },
        {
          description: 'Shipped the new studio today',
          groupId: 'g1',
          id: 'li-post',
          platform: 'linkedin',
          publishedAt: new Date('2026-11-08T10:05:00.000Z'),
          url: 'https://www.linkedin.com/feed/update/1',
        },
      ]);
      postsService.findAll.mockResolvedValue({
        docs: [{ brand: { isPublicAnalyticsEnabled: false }, id: 'x-post' }],
        page: 1,
        totalDocs: 1,
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(
        mockRequest,
        createBaseQuery(),
        undefined,
        brandId,
      );

      // Only the group read ran: no analytics query for a brand that hid them.
      expect(queryRaw).toHaveBeenCalledTimes(1);
    });

    it('reads no full caption to pair cross-posts', async () => {
      const query = createBaseQuery();
      const brandId = testId('brand');
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);
      postFindMany.mockResolvedValue([{ id: 'native' }]);
      queryRaw.mockResolvedValue([
        {
          description: 'Shipped the new studio today',
          id: 'native',
          platform: 'genfeed',
          publishedAt: new Date('2026-11-08T10:00:00.000Z'),
        },
      ]);

      await controller.findPublicPosts(mockRequest, query, undefined, brandId);

      for (const [args] of postFindMany.mock.calls) {
        expect(args.select).toEqual({ id: true });
      }
      const [statement] = queryRaw.mock.calls[0] as [
        { sql: string; values: unknown[] },
      ];
      expect(statement.sql).toContain('left("description"');
      expect(statement.sql).not.toMatch(/SELECT[^F]*,\s*"description"\s*,/);
      expect(statement.sql).toContain('"isDeleted" = false');
      expect(statement.values).toContain(brandId);
    });

    it('should filter by account when provided', async () => {
      const query = createBaseQuery();
      const brandId = testId('brand');
      const mockPosts = {
        docs: [{ brandId, id: 'pub1' }],
        page: 1,
        totalDocs: 1,
      };

      postsService.findAll.mockResolvedValue(
        mockPosts as unknown as AggregatePaginateResult<PostDocument>,
      );

      await controller.findPublicPosts(mockRequest, query, undefined, brandId);

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.brandId).toBe(brandId);
      // A brand id lists posts only while that brand's profile is public.
      expect(callArgs.where.brand).toEqual({
        is: { isDeleted: false, scope: 'PUBLIC' },
      });
    });

    it('should filter by tag when provided', async () => {
      const query = createBaseQuery();
      const tag = 'technology';
      const mockPosts = {
        docs: [{ id: 'pub1', metadata: { tags: ['technology'] } }],
        page: 1,
        totalDocs: 1,
      };

      postsService.findAll.mockResolvedValue(
        mockPosts as unknown as AggregatePaginateResult<PostDocument>,
      );

      await controller.findPublicPosts(mockRequest, query, tag);

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.tags).toEqual({
        some: { label: { contains: tag, mode: 'insensitive' } },
      });
    });

    it('should apply correct match query for public posts', async () => {
      const query = createBaseQuery();
      const mockPosts = {
        docs: [],
        page: 1,
        totalDocs: 0,
      };

      postsService.findAll.mockResolvedValue(
        mockPosts as unknown as AggregatePaginateResult<PostDocument>,
      );

      await controller.findPublicPosts(mockRequest, query);

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where).toEqual({
        AND: [
          PUBLISHED_AND_LIVE_WHERE,
          postVisibilityReadFilter(PostVisibility.PUBLIC),
        ],
        brand: { is: { isDeleted: false, scope: 'PUBLIC' } },
        isDeleted: false,
        isHiddenFromProfile: false,
        removedFromPlatformAt: null,
        parentId: null,
      });
      expect(callArgs.where.scope).toBeUndefined();
    });

    it('lists posts in publish order, the order their tiles show dates in', async () => {
      postsService.findAll.mockResolvedValue({
        docs: [],
      } as unknown as AggregatePaginateResult<PostDocument>);

      await controller.findPublicPosts(mockRequest, createBaseQuery());

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        orderBy: unknown;
      };
      expect(callArgs.orderBy).toBe(PUBLIC_POSTS_ORDER_BY);
    });

    it('should handle invalid account id gracefully', async () => {
      const query = createBaseQuery();
      const invalidAccountId = 'invalid-id';
      const mockPosts = {
        docs: [],
        page: 1,
        totalDocs: 0,
      };

      postsService.findAll.mockResolvedValue(
        mockPosts as unknown as AggregatePaginateResult<PostDocument>,
      );

      await controller.findPublicPosts(
        mockRequest,
        query,
        undefined,
        invalidAccountId,
      );

      const callArgs = postsService.findAll.mock.calls[0][0] as {
        where: Record<string, unknown>;
      };
      expect(callArgs.where.brandId).toBeUndefined();
    });
  });

  describe('getPostMetadata', () => {
    it('does not answer for a first-comment row of a post', async () => {
      const postId = testId('post');
      postsService.findOne.mockResolvedValue(null as never);

      await controller.getPostMetadata(mockRequest, postId);

      const [where] = postsService.findOne.mock.calls[0] as [
        Record<string, unknown>,
      ];
      expect(where.parentId).toBeNull();
    });

    it('links a Genfeed profile post to its copies on the networks', async () => {
      const postId = testId('post');
      const brandId = testId('brand');
      postsService.findOne.mockResolvedValue({
        brandId,
        createdAt: new Date('2026-11-08T10:00:00.000Z'),
        description: 'Shipped the new studio today',
        id: postId,
        platform: 'genfeed',
        publishedAt: new Date('2026-11-08T10:00:00.000Z'),
      } as never);
      postFindMany.mockResolvedValue([{ id: postId }, { id: 'x-copy' }]);
      queryRaw.mockResolvedValueOnce([
        {
          createdAt: new Date('2026-11-08T10:00:00.000Z'),
          description: 'Shipped the new studio today',
          id: postId,
          platform: 'genfeed',
          publishedAt: new Date('2026-11-08T10:00:00.000Z'),
          url: null,
        },
        {
          createdAt: new Date('2026-11-08T10:01:00.000Z'),
          description: 'Shipped the new studio today',
          id: 'x-copy',
          platform: 'twitter',
          publishedAt: new Date('2026-11-08T10:01:00.000Z'),
          url: 'https://x.com/acme/status/1',
        },
      ]);

      const result = await controller.getPostMetadata(
        mockRequest,
        postId,
        brandId,
      );

      expect(result.data).toHaveProperty('crossPosts', [
        { platform: 'twitter', url: 'https://x.com/acme/status/1' },
      ]);
    });

    it('links a network post to the same post on the other networks, and shows the group totals on the lead', async () => {
      const brandId = testId('brand');
      const xId = testId('xpost');
      const liId = testId('lipost');
      const group = [
        {
          description: 'Shipped the new studio today',
          groupId: 'g1',
          id: xId,
          platform: 'twitter',
          publishedAt: new Date('2026-11-08T10:00:00.000Z'),
          url: 'https://x.com/acme/status/1',
        },
        {
          description: 'Shipped the new studio today',
          groupId: 'g1',
          id: liId,
          platform: 'linkedin',
          publishedAt: new Date('2026-11-08T10:05:00.000Z'),
          url: 'https://www.linkedin.com/feed/update/1',
        },
      ];
      const metrics = [
        {
          engagementRate: 10,
          postId: xId,
          totalComments: 0,
          totalLikes: 10,
          totalSaves: 0,
          totalShares: 0,
          totalViews: 100,
        },
        {
          engagementRate: 20,
          postId: liId,
          totalComments: 0,
          totalLikes: 5,
          totalSaves: 0,
          totalShares: 0,
          totalViews: 100,
        },
      ];
      postFindMany.mockResolvedValue([{ id: xId }, { id: liId }]);

      // The copy that is not the lead keeps its own counts and links to the other.
      postsService.findOne.mockResolvedValueOnce({
        brand: { isPublicAnalyticsEnabled: true },
        brandId,
        id: liId,
        platform: 'linkedin',
      } as never);
      queryRaw.mockResolvedValueOnce(group).mockResolvedValueOnce(metrics);
      const copy = await controller.getPostMetadata(mockRequest, liId, brandId);
      expect(copy.data).toMatchObject({
        crossPosts: [
          { platform: 'twitter', url: 'https://x.com/acme/status/1' },
        ],
        totalLikes: 5,
      });

      // The lead shows the totals of the group, the same as its card.
      postsService.findOne.mockResolvedValueOnce({
        brand: { isPublicAnalyticsEnabled: true },
        brandId,
        id: xId,
        platform: 'twitter',
      } as never);
      queryRaw.mockResolvedValueOnce(group).mockResolvedValueOnce(metrics);
      const lead = await controller.getPostMetadata(mockRequest, xId, brandId);
      expect(lead.data).toMatchObject({
        crossPosts: [
          {
            platform: 'linkedin',
            url: 'https://www.linkedin.com/feed/update/1',
          },
        ],
        totalLikes: 15,
      });
    });

    it('returns the totals of the post latest analytics day', async () => {
      const postId = testId('post');
      postsService.findOne.mockResolvedValue({
        brand: { isPublicAnalyticsEnabled: true },
        id: postId,
        platform: 'instagram',
      } as never);
      queryRaw.mockResolvedValue([
        {
          engagementRate: 2.5,
          postId,
          totalComments: 1,
          totalLikes: 20,
          totalSaves: 2,
          totalShares: 3,
          totalViews: 800,
        },
      ]);

      const result = await controller.getPostMetadata(mockRequest, postId);

      expect(result.data).toMatchObject({
        avgEngagementRate: 2.5,
        totalLikes: 20,
        totalViews: 800,
      });
    });

    it('returns no counts for a post whose brand turned Public analytics off', async () => {
      const postId = testId('post');
      postsService.findOne.mockResolvedValue({
        brand: { isPublicAnalyticsEnabled: false },
        id: postId,
        platform: 'instagram',
      } as never);
      queryRaw.mockResolvedValue([{ postId, totalViews: 800 }]);

      const result = await controller.getPostMetadata(mockRequest, postId);

      expect(result.data).not.toHaveProperty('totalViews');
    });

    it('should return post metadata for valid id', async () => {
      const postId = testId('post');

      postsService.findOne.mockResolvedValue({
        id: postId,
        targetExecutionState: TargetExecutionState.PUBLISHED,
        title: 'Test Post',
        visibility: PostVisibility.PUBLIC,
      } as never);

      const result = await controller.getPostMetadata(mockRequest, postId);

      expect(postsService.findOne).toHaveBeenCalledWith(
        {
          AND: [
            PUBLISHED_AND_LIVE_WHERE,
            postVisibilityReadFilter(PostVisibility.PUBLIC),
          ],
          brand: { is: { isDeleted: false, scope: 'PUBLIC' } },
          id: postId,
          isHiddenFromProfile: false,
          removedFromPlatformAt: null,
          parentId: null,
        },
        [{ path: 'ingredients', where: { isDeleted: false } }, 'brand'],
      );
      expect(result).toEqual({
        data: {
          crossPosts: [],
          id: postId,
          targetExecutionState: TargetExecutionState.PUBLISHED,
          title: 'Test Post',
          visibility: PostVisibility.PUBLIC,
        },
      });
    });

    it('answers 404 for a post its owner hid from the profile', async () => {
      const postId = testId('post');
      postsService.findOne.mockResolvedValue(null);

      await controller.getPostMetadata(mockRequest, postId);

      expect(postsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ id: postId, isHiddenFromProfile: false }),
        [{ path: 'ingredients', where: { isDeleted: false } }, 'brand'],
      );
    });

    it('scopes the read to the brand a creator page names', async () => {
      const postId = testId('post');
      const brandId = testId('brand');
      postsService.findOne.mockResolvedValue(null);

      await controller.getPostMetadata(mockRequest, postId, brandId);

      expect(postsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ brandId, id: postId }),
        [{ path: 'ingredients', where: { isDeleted: false } }, 'brand'],
      );
    });

    it('should not expose a post that is not public', async () => {
      const postId = testId('post');
      const responseUtil = await import(
        '@api/helpers/utils/response/response.util'
      );

      postsService.findOne.mockResolvedValue(null);

      await controller.getPostMetadata(mockRequest, postId);

      expect(responseUtil.returnNotFound).toHaveBeenCalledWith(
        'PublicPostsController',
        postId,
      );
    });

    it('should return not found for invalid object id', async () => {
      const invalidId = 'invalid-id';
      const responseUtil = await import(
        '@api/helpers/utils/response/response.util'
      );
      const returnNotFound = responseUtil.returnNotFound;

      const result = await controller.getPostMetadata(mockRequest, invalidId);

      expect(postsService.findOne).not.toHaveBeenCalled();
      expect(returnNotFound).toHaveBeenCalledWith(
        'PublicPostsController',
        invalidId,
      );
      expect(result).toEqual({
        errors: [
          {
            detail: `PublicPostsController ${invalidId} not found`,
            status: '404',
            title: 'Not Found',
          },
        ],
      });
    });

    it('should return not found when post does not exist', async () => {
      const postId = testId('post');
      const responseUtil = await import(
        '@api/helpers/utils/response/response.util'
      );
      const returnNotFound = responseUtil.returnNotFound;

      postsService.findOne.mockResolvedValue(null);

      await controller.getPostMetadata(mockRequest, postId);

      expect(postsService.findOne).toHaveBeenCalledWith(
        {
          AND: [
            PUBLISHED_AND_LIVE_WHERE,
            postVisibilityReadFilter(PostVisibility.PUBLIC),
          ],
          brand: { is: { isDeleted: false, scope: 'PUBLIC' } },
          id: postId,
          isHiddenFromProfile: false,
          removedFromPlatformAt: null,
          parentId: null,
        },
        [{ path: 'ingredients', where: { isDeleted: false } }, 'brand'],
      );
      expect(returnNotFound).toHaveBeenCalledWith(
        'PublicPostsController',
        postId,
      );
    });

    it('should log the request with correct parameters', async () => {
      const postId = testId('post');
      const mockPost = {
        id: postId,
        title: 'Test Post',
      };

      postsService.findOne.mockResolvedValue(mockPost as never);

      await controller.getPostMetadata(mockRequest, postId);

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('PublicPostsController'),
        { params: { postId } },
      );
    });
  });
});
