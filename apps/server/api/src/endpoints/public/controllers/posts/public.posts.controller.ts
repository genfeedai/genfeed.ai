import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { orderedPostIngredientLinks } from '@api/collections/posts/services/post-ingredient-links.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { CACHE_TAGS } from '@api/common/constants/cache-patterns.constants';
import {
  crossPostsOfGroup,
  nonLeadPostIds,
  type PublicPostGroup,
} from '@api/endpoints/public/utils/public-cross-posts.util';
import { loadBrandPostGroups } from '@api/endpoints/public/utils/public-post-groups.loader';
import {
  combineGroupMetrics,
  loadPublicPostMetrics,
  type PublicPostMetrics,
  withPostMetrics,
  withPublicPostMetricsApplied,
} from '@api/endpoints/public/utils/public-post-metrics.util';
import { PUBLIC_POSTS_ORDER_BY } from '@api/endpoints/public/utils/public-posts-order.util';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { BaseQueryDto } from '@api/helpers/dto/base-query.dto';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { PUBLIC_BRAND_FILTER } from '@api/helpers/utils/public-brand/public-brand-filter.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { MediaDerivativePreparationService } from '@api/services/media-urls/media-derivative-preparation.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
  isPlatform,
  PostVisibility,
} from '@genfeedai/contracts';
import { postVisibilityReadFilter } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  PublicIngredientSerializer,
  PublicPostSerializer,
} from '@genfeedai/serializers';
import { Public } from '@libs/decorators/public.decorator';
import { PrismaWhereQuery } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Controller, Get, Param, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

/** Deleted media never reaches a public page. */
const PUBLIC_POST_MEDIA_WHERE = { isDeleted: false } as const;

/** A public post renders with its media in order and links to its creator. */
const PUBLIC_POST_INCLUDE = {
  brand: {
    select: {
      id: true,
      isPublicAnalyticsEnabled: true,
      label: true,
      slug: true,
    },
  },
  // A deleted media item stays linked to the post, but the public copy
  // lookup skips it, so it would render as a blank slide. Leave it out here;
  // the owner's own reads keep it.
  ingredientLinks: orderedPostIngredientLinks(
    {
      select: {
        category: true,
        id: true,
        isDeleted: true,
        // Frame size lives on the metadata row; `Ingredient` has no width or
        // height column, so selecting them on it fails Prisma validation.
        metadata: { select: { height: true, width: true } },
        s3Key: true,
        status: true,
      },
    },
    PUBLIC_POST_MEDIA_WHERE,
  ),
};

interface PublicPostMedia {
  metadata?: { height?: number; width?: number } | null;
}

/**
 * Lifts the frame size from the media's metadata row onto the media itself,
 * the shape the public post serializer reads. Media without a metadata row
 * carries no dimensions.
 */
function withMediaDimensions<T extends PublicPostMedia>(media: T): T {
  const { metadata, ...rest } = media;
  return {
    ...rest,
    ...(metadata ? { height: metadata.height, width: metadata.width } : {}),
  } as unknown as T;
}

function withPublicMediaDimensions<D extends object>(
  data: AggregatePaginateResult<D>,
  metricsByPostId: ReadonlyMap<string, PublicPostMetrics>,
): AggregatePaginateResult<D> {
  return {
    ...data,
    docs: data.docs.map((post) => {
      const { ingredients } = post as { ingredients?: unknown };
      return withPublicPostMetricsApplied(
        withPostMetrics(
          Array.isArray(ingredients)
            ? {
                ...post,
                ingredients: (ingredients as PublicPostMedia[]).map(
                  withMediaDimensions,
                ),
              }
            : post,
          metricsByPostId,
        ),
      );
    }),
  };
}

@AutoSwagger()
@Public()
@Controller('public/posts')
export class PublicPostsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly postsService: PostsService,
    private readonly ingredientsService: IngredientsService,
    private readonly mediaPreparation: MediaDerivativePreparationService,
    private readonly logger: LoggerService,
  ) {}

  @Get()
  @Cache({
    keyGenerator: (req) => `public:posts:${JSON.stringify(req.query)}`,
    tags: ['posts', 'public', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 600, // 10 minutes
  })
  async findPublicPosts(
    @Req() request: Request,
    @Query() query: BaseQueryDto,
    @Query('tag') tag?: string,
    @Query('brand') brand?: string,
    @Query('ingredient') ingredient?: string,
    @Query('platform') platform?: string,
  ): Promise<JsonApiCollectionResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { query });

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const matchQuery: PrismaWhereQuery = {
      AND: [
        PUBLISHED_AND_LIVE_WHERE,
        postVisibilityReadFilter(PostVisibility.PUBLIC),
      ],
      isDeleted: false,
      isHiddenFromProfile: false,
      removedFromPlatformAt: null,
      // A first comment is a child row of its post, never a card of its own.
      parentId: null,
      ...PUBLIC_BRAND_FILTER,
    };

    // Filter by ingredient if provided
    if (ingredient && isEntityId(ingredient)) {
      matchQuery.OR = [
        { entityIngredientId: ingredient },
        { ingredientLinks: { some: { ingredientId: ingredient } } },
      ];
    }

    // Filter by brand if provided. A creator's profile lists each post group
    // once: the copies of one post on the networks (and on the Genfeed profile)
    // are shown through the group's lead post.
    let groups: PublicPostGroup[] = [];
    if (brand && isEntityId(brand)) {
      matchQuery.brandId = brand;
      groups = await loadBrandPostGroups(this.postsService.prisma, brand);
      const nonLeadIds = nonLeadPostIds(groups);
      if (nonLeadIds.length > 0) {
        matchQuery.id = { notIn: nonLeadIds };
      }
    }

    if (platform && isPlatform(platform)) {
      matchQuery.platform = platform;
    }

    // Filter by related tag label.
    if (tag) {
      matchQuery.tags = {
        some: { label: { contains: tag, mode: 'insensitive' } },
      };
    }

    const aggregate = {
      include: PUBLIC_POST_INCLUDE,
      orderBy: PUBLIC_POSTS_ORDER_BY,
      where: matchQuery,
    };

    const found = await this.postsService.findAll(aggregate, options);
    await this.prepareMedia(found.docs);
    const { data, metrics } = await this.withPostGroups(found, groups);
    return serializeCollection(
      request,
      PublicPostSerializer,
      withPublicMediaDimensions(data, metrics),
    );
  }

  @Get('ingredients')
  @Cache({
    keyGenerator: (req) =>
      `public:posts:ingredients:${JSON.stringify(req.query)}`,
    tags: ['ingredients', 'posts', 'public', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 600, // 10 minutes
  })
  async findPublicIngredients(
    @Req() request: Request,
    @Query() query: BaseQueryDto,
    @Query('category') category?: string,
    @Query('brand') brand?: string,
    @Query('tag') tag?: string,
  ): Promise<JsonApiCollectionResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { query });

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    const matchQuery: PrismaWhereQuery = {
      isDeleted: false,
      scope: AssetScope.PUBLIC,
      status: IngredientStatus.GENERATED,
    };

    // Filter by category if provided
    if (
      category &&
      Object.values(IngredientCategory).includes(category as IngredientCategory)
    ) {
      matchQuery.category = category;
    }

    // Filter by brand if provided
    if (brand && isEntityId(brand)) {
      matchQuery.brandId = brand;
    }

    // Filter by tag if provided
    if (tag) {
      matchQuery.tags = {
        some: { label: { contains: tag, mode: 'insensitive' } },
      };
    }

    // `totalPosts` was computed by the former Mongo aggregation and is not an
    // Ingredient scalar. The Prisma schema now exposes two distinct post
    // relations, neither of whose unfiltered relation count preserves that
    // public-post metric. Keep the endpoint newest-first and use `id` as the
    // stable tiebreaker until a canonical popularity projection exists.
    const aggregate = {
      where: matchQuery,
      orderBy: [{ createdAt: -1 }, { id: -1 }],
    };

    const data = await this.ingredientsService.findAll(aggregate, options);
    return serializeCollection(request, PublicIngredientSerializer, data);
  }

  // Wildcard param routes — keep last. Nest matches in declaration order, so a
  // `:postId` route declared earlier swallows every static sibling path
  // (`GET /public/posts/ingredients` would resolve to getPostMetadata).

  @Get(':postId')
  @Cache({
    keyGenerator: (req) =>
      `public:post:${req.params?.postId ?? 'unknown'}:brand:${req.query?.brand ?? ''}`,
    tags: ['posts', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes
  })
  async getPostMetadata(
    @Req() request: Request,
    @Param('postId') postId: string,
    @Query('brand') brand?: string,
  ): Promise<JsonApiSingleResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(postId)) {
      return returnNotFound(this.constructorName, postId);
    }

    this.logger.log(url, { params: { postId } });
    // Public detail uses the same independent lifecycle and audience filters
    // as the list endpoint above.
    const post = await this.postsService.findOne(
      {
        AND: [
          PUBLISHED_AND_LIVE_WHERE,
          postVisibilityReadFilter(PostVisibility.PUBLIC),
        ],
        id: postId,
        isHiddenFromProfile: false,
        removedFromPlatformAt: null,
        parentId: null,
        ...PUBLIC_BRAND_FILTER,
        // A creator page names its brand, so another creator's post id
        // answers 404 under the wrong handle.
        ...(brand && isEntityId(brand) ? { brandId: brand.trim() } : {}),
      },
      [{ path: 'ingredients', where: PUBLIC_POST_MEDIA_WHERE }, 'brand'],
    );

    if (!post) {
      return returnNotFound(this.constructorName, postId);
    }

    await this.prepareMedia([post]);

    // The same post on the other networks, whichever copy this is. The lead
    // of a group shows the group's combined totals, the same as its card.
    const groups = post.brandId
      ? await loadBrandPostGroups(this.postsService.prisma, post.brandId)
      : [];
    const group = groups.find((candidate) =>
      candidate.members.some((member) => member.id === post.id),
    );
    const crossPosts = group ? crossPostsOfGroup(group, post.id) : [];
    const metrics = await loadPublicPostMetrics(
      this.postsService.prisma,
      group
        ? group.members.map((member) => ({
            brand: post.brand as { isPublicAnalyticsEnabled?: boolean | null },
            id: member.id,
          }))
        : [post],
    );
    if (group?.lead.id === post.id) {
      const combined = combineGroupMetrics(
        group.members.map((member) => member.id),
        metrics,
      );
      if (combined) {
        metrics.set(post.id, combined);
      }
    }

    return serializeSingle(
      request,
      PublicPostSerializer,
      withPublicPostMetricsApplied(
        withPostMetrics({ ...post, crossPosts }, metrics),
      ),
    );
  }

  /**
   * Each lead post of a page carries the other networks its group went live
   * on, and the totals of the whole group. A post that is in no group is left
   * as it is.
   */
  private async withPostGroups<D extends { id?: string }>(
    data: AggregatePaginateResult<D>,
    groups: readonly PublicPostGroup[],
  ): Promise<{
    data: AggregatePaginateResult<D>;
    metrics: Map<string, PublicPostMetrics>;
  }> {
    const groupByLeadId = new Map(groups.map((g) => [g.lead.id, g]));
    const pageGroups = data.docs.flatMap((doc) => {
      const group = doc.id ? groupByLeadId.get(doc.id) : undefined;
      return group && group.members.length > 1 ? [{ doc, group }] : [];
    });
    const brandOf = (doc: unknown) =>
      (doc as { brand?: { isPublicAnalyticsEnabled?: boolean | null } }).brand;
    const metrics = await loadPublicPostMetrics(this.postsService.prisma, [
      ...data.docs,
      ...pageGroups.flatMap(({ doc, group }) =>
        group.members
          .filter((member) => member.id !== group.lead.id)
          .map((member) => ({ brand: brandOf(doc), id: member.id })),
      ),
    ]);
    for (const { group } of pageGroups) {
      const combined = combineGroupMetrics(
        group.members.map((member) => member.id),
        metrics,
      );
      if (combined) {
        metrics.set(group.lead.id, combined);
      }
    }
    const crossPostsByLeadId = new Map(
      pageGroups.map(({ group }) => [
        group.lead.id,
        crossPostsOfGroup(group, group.lead.id),
      ]),
    );
    return {
      data: {
        ...data,
        docs: data.docs.map((doc) =>
          doc.id && crossPostsByLeadId.has(doc.id)
            ? { ...doc, crossPosts: crossPostsByLeadId.get(doc.id) }
            : doc,
        ),
      },
      metrics,
    };
  }

  /**
   * A public post's media is delivered through a prepared public copy. Media
   * that has none yet is queued here, so the next read of the post (after the
   * cache expires) carries its URL instead of leaving the post without images.
   */
  private async prepareMedia(posts: readonly object[]): Promise<void> {
    const ids = [
      ...new Set(
        posts.flatMap((post) => {
          const { ingredients } = post as {
            ingredients?: readonly { id?: string }[];
          };
          return (ingredients ?? []).flatMap((media) =>
            media.id ? [media.id] : [],
          );
        }),
      ),
    ];
    if (ids.length === 0) {
      return;
    }
    try {
      await this.mediaPreparation.enqueuePublicMissing(ids, 'public-share');
    } catch (error: unknown) {
      this.logger.warn(`${this.constructorName} could not queue public media`, {
        error,
      });
    }
  }
}
