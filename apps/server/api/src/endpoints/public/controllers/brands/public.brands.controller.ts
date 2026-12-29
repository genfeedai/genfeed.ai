import { ArticlesService } from '@api/collections/articles/services/articles.service';
import { withholdGatedContent } from '@api/collections/articles/utils/article-preview.util';
import type { BrandDocument } from '@api/collections/brands/schemas/brand.schema';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { LinksService } from '@api/collections/links/services/links.service';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { CACHE_TAGS } from '@api/common/constants/cache-patterns.constants';
import { PublicBrandSocialsService } from '@api/endpoints/public/services/public-brand-socials.service';
import { PublicViewsService } from '@api/endpoints/public/services/public-views.service';
import { publicBrandListing } from '@api/endpoints/public/utils/public-brand-listing.util';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { equalsIgnoringCase } from '@api/helpers/utils/like-pattern/like-pattern.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  AssetScope,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  LinkSerializer,
  PublicArticleSerializer,
  PublicBrandSerializer,
  PublicIngredientSerializer,
  PublicVideoSerializer,
} from '@genfeedai/serializers';
import { Public } from '@libs/decorators/public.decorator';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Controller, Get, Param, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';

type BrandCollectionFailure = {
  data: unknown[];
  message: string;
  pagination?: null;
};

type BrandSingleFailure = {
  data: null;
  message: string;
};

/** Offset pagination for a public brand listing, capped at 50 per page. */
function publicBrandPageOptions(page: number, limit: number) {
  return {
    customLabels,
    limit: Math.min(Number(limit), 50),
    page: Number(page),
    pagination: true,
  };
}

@AutoSwagger()
@Public()
@Controller('public/brands')
export class PublicBrandsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly articlesService: ArticlesService,
    private readonly brandsService: BrandsService,
    private readonly imagesService: ImagesService,
    private readonly linksService: LinksService,
    private readonly referralsService: ReferralsService,
    private readonly videosService: VideosService,
    private readonly logger: LoggerService,
    private readonly publicViewsService: PublicViewsService,
    private readonly publicBrandSocialsService: PublicBrandSocialsService,
  ) {}

  /**
   * Counts a visit to the creator profile and answers its view count. A
   * visitor counts once a day; crawlers never count.
   */
  @Post(':brandId/views')
  @RateLimit({ limit: 30, scope: 'ip', windowMs: 60_000 })
  async recordView(
    @Req() request: Request,
    @Param('brandId') brandId: string,
  ): Promise<{ data: { views: number } | null }> {
    if (!isEntityId(brandId)) {
      return { data: null };
    }
    const userAgent = request.headers['user-agent'];
    const views = await this.publicViewsService.recordProfile(brandId, {
      ip: request.ip ?? '',
      userAgent: typeof userAgent === 'string' ? userAgent : '',
    });
    return { data: views === null ? null : { views } };
  }

  @Get()
  @Cache({
    keyGenerator: (req) =>
      `public:brands:highlighted:${req.query.isHighlighted ?? 'false'}:limit:${req.query.limit ?? '10'}:page:${req.query.page ?? '1'}:sort:${req.query.sortBy === 'highlighted' ? 'highlighted' : 'newest'}`,
    tags: ['brands', 'public', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes
  })
  async findPublicBrands(
    @Req() request: Request,
    @Query('isHighlighted') isHighlighted?: string,
    @Query('limit') limit: string = '10',
    @Query('page') page: string = '1',
    @Query('sortBy') sortBy?: string,
  ): Promise<JsonApiCollectionResponse> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(url, { query: { isHighlighted, limit, page, sortBy } });

    const { aggregate, options } = publicBrandListing({
      isHighlighted,
      limit,
      page,
      sortBy,
    });
    const data = await this.brandsService.findAll(aggregate, options);
    data.docs = await this.attachPublicBrandAssets(data.docs);

    return serializeCollection(request, PublicBrandSerializer, data);
  }

  @Get('slug')
  @Cache({
    // The `public:` prefix retires entries stored under the old raw-slug key,
    // including stored misses. The lookup below is case-insensitive, so the key must be too: a raw slug
    // gave `@NorthwindStudio` and `@northwindstudio` separate entries, and a cached
    // "not found" for one casing hid a brand that the other casing served.
    keyGenerator: (req) =>
      `public:brand:slug:${String(req.query.slug ?? '').toLowerCase()}`,
    tags: ['brands', 'slugs', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    // A miss is never stored: the brand may be created or made public within
    // the hour, and a stored miss would keep returning 404 until the TTL ended.
    condition: (result) =>
      typeof result === 'object' && result !== null && 'data' in result
        ? result.data != null
        : false,
    ttl: 3600, // 1 hour
  })
  async findOneBySlug(
    @Req() request: Request,
    @Query('slug') slug: string,
  ): Promise<JsonApiSingleResponse | BrandSingleFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!slug) {
      return { data: null, message: 'No slug provided' };
    }

    this.logger.log(url, { query: { slug } });
    // The scope gate belongs in the WHERE clause: `data.scope` carries the
    // Prisma casing ('PUBLIC') while `AssetScope.PUBLIC` is 'public', so a
    // post-fetch string comparison never matches. BaseService normalizes the
    // filter value for us — the same way the list endpoint above filters.
    const data = await this.brandsService.findOneBySlug({
      slug: equalsIgnoringCase(slug),
      isDeleted: false,
      scope: AssetScope.PUBLIC,
    });

    if (!data) {
      return { data: null, message: 'Brand not found' };
    }

    return serializeSingle(
      request,
      PublicBrandSerializer,
      await this.attachPublicProfile(data),
    );
  }

  @Get(':brandId')
  @Cache({
    keyGenerator: (req) => `public:brand:${req.params?.brandId ?? 'unknown'}`,
    tags: ['brands', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes
  })
  async findOne(
    @Req() request: Request,
    @Param('brandId') brandId: string,
  ): Promise<JsonApiSingleResponse | BrandSingleFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(brandId)) {
      return { data: null, message: 'Invalid brand ID format' };
    }

    this.logger.log(url, { params: { brandId } });
    // Scope is filtered in the query, not after the fetch — see findOneBySlug.
    const data = await this.brandsService.findOne({
      id: brandId,
      isDeleted: false,
      scope: AssetScope.PUBLIC,
    });

    if (!data) {
      return { data: null, message: 'Brand not found' };
    }

    return serializeSingle(
      request,
      PublicBrandSerializer,
      await this.attachPublicProfile(data),
    );
  }

  @Get(':brandId/referral')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:referral`,
    tags: ['brands', 'referral', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 300, // 5 minutes: a newly created code should reach the profile soon
  })
  async findBrandReferral(
    @Param('brandId') brandId: string,
  ): Promise<{ data: { code: string | null } }> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    if (!isEntityId(brandId)) {
      return { data: { code: null } };
    }

    this.logger.log(url, { params: { brandId } });

    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, scope: AssetScope.PUBLIC },
      'none',
    );

    if (!brand) {
      return { data: { code: null } };
    }

    const code = await this.referralsService.findPublicCode({
      organizationId: brand.organizationId,
      userId: brand.userId,
    });

    return { data: { code } };
  }

  @Get(':brandId/links')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:links:${req.query.sort ?? '-createdAt'}`,
    tags: ['brands', 'links', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes
  })
  async findBrandLinks(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Query('sort') sort: string = '-createdAt',
  ): Promise<JsonApiCollectionResponse | BrandCollectionFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const failure = await this.findPublicBrandFailure(brandId, url, {
      params: { brandId },
      query: { sort },
    });

    if (failure) {
      return { data: [], message: failure };
    }

    const options = {
      customLabels,
      pagination: false,
    };

    const aggregate = {
      // Link has no `scope` column; the PUBLIC gate is the brand lookup above.
      where: { brandId, isDeleted: false },
      orderBy: { createdAt: -1, category: 1 },
    };

    const data = await this.linksService.findAll(aggregate, options);
    return serializeCollection(request, LinkSerializer, data);
  }

  @Get(':brandId/videos')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:videos:${req.query.page ?? 1}:${req.query.limit ?? 20}:${req.query.sort ?? '-createdAt'}`,
    tags: ['brands', 'videos', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 900, // 15 minutes
  })
  async findBrandVideos(
    @Param('brandId') brandId: string,
    @Req() request: Request,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 20,
    @Query('sort') sort: string = '-createdAt',
  ): Promise<JsonApiCollectionResponse | BrandCollectionFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const failure = await this.findPublicBrandFailure(brandId, url, {
      params: { brandId },
      query: { limit, page, sort },
    });

    if (failure) {
      return { data: [], message: failure, pagination: null };
    }

    const options = publicBrandPageOptions(page, limit);

    const aggregate = {
      where: {
        brandId,
        category: IngredientCategory.VIDEO,
        isDeleted: false,
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
      // `id` breaks createdAt ties so offset pages never repeat or skip rows.
      orderBy: { createdAt: -1, id: -1 },
    };

    const data = await this.videosService.findAll(aggregate, options);
    return serializeCollection(request, PublicVideoSerializer, data);
  }

  @Get(':brandId/images')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:images:${req.query.page ?? 1}:${req.query.limit ?? 20}:${req.query.sort ?? '-createdAt'}`,
    tags: ['brands', 'images', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 900, // 15 minutes
  })
  async findBrandImages(
    @Param('brandId') brandId: string,
    @Req() request: Request,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 20,
    @Query('sort') sort: string = '-createdAt',
  ): Promise<JsonApiCollectionResponse | BrandCollectionFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const failure = await this.findPublicBrandFailure(brandId, url, {
      params: { brandId },
      query: { limit, page, sort },
    });

    if (failure) {
      return { data: [], message: failure, pagination: null };
    }

    const options = publicBrandPageOptions(page, limit);

    const aggregate = {
      where: {
        brandId,
        category: IngredientCategory.IMAGE,
        isDeleted: false,
        scope: AssetScope.PUBLIC,
        status: IngredientStatus.GENERATED,
      },
      // `id` breaks createdAt ties so offset pages never repeat or skip rows.
      orderBy: { createdAt: -1, id: -1 },
    };

    const data = await this.imagesService.findAll(aggregate, options);
    return serializeCollection(request, PublicIngredientSerializer, data);
  }

  @Get(':brandId/articles')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:articles:${req.query.page ?? 1}:${req.query.limit ?? 20}:${req.query.sort ?? '-createdAt'}`,
    tags: ['brands', 'articles', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 900, // 15 minutes
  })
  async findBrandArticles(
    @Param('brandId') brandId: string,
    @Req() request: Request,
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 20,
    @Query('sort') sort: string = '-createdAt',
  ): Promise<JsonApiCollectionResponse | BrandCollectionFailure> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    const failure = await this.findPublicBrandFailure(brandId, url, {
      params: { brandId },
      query: { limit, page, sort },
    });

    if (failure) {
      return { data: [], message: failure, pagination: null };
    }

    const options = publicBrandPageOptions(page, limit);

    const aggregate = {
      where: {
        brandId,
        isDeleted: false,
        scope: AssetScope.PUBLIC,
        ...(await this.articlesService.publicArticleScope.buildWhere()),
      },
      orderBy: { createdAt: -1, publishedAt: -1 },
    };

    const data = await this.articlesService.findAll(aggregate, options);
    data.docs = data.docs.map(withholdGatedContent);
    return serializeCollection(request, PublicArticleSerializer, data);
  }

  /**
   * Why a public brand listing cannot be served, or `null` when the brand id
   * is well formed and names a PUBLIC brand. A malformed id is rejected
   * before anything is logged or queried.
   */
  private async findPublicBrandFailure(
    brandId: string,
    url: string,
    logContext: Record<string, unknown>,
  ): Promise<string | null> {
    if (!isEntityId(brandId)) {
      return 'Invalid brand ID format';
    }

    this.logger.log(url, logContext);

    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, scope: AssetScope.PUBLIC },
      'none',
    );

    return brand ? null : 'Brand not found';
  }

  /** A public profile: the brand with its logo, banner and connected socials. */
  private async attachPublicProfile(brand: BrandDocument) {
    return this.publicBrandSocialsService.attach(
      await this.attachPublicBrandAsset(brand),
    );
  }

  /**
   * Resolve the brand's logo and banner onto a public response.
   *
   * The Brand table has no logo/banner columns — they are `Asset` rows keyed by
   * `parentBrandId` — so a row served straight from `findOne` carries neither,
   * and the public profile rendered without an avatar or banner. Only the
   * assets are attached here: credentials stay out of public payloads.
   */
  private async attachPublicBrandAsset(
    brand: BrandDocument,
  ): Promise<BrandDocument> {
    const [decorated] = await this.attachPublicBrandAssets([brand]);

    return decorated ?? brand;
  }

  private async attachPublicBrandAssets(
    brands: BrandDocument[],
  ): Promise<BrandDocument[]> {
    const brandsByOrganization = new Map<string, BrandDocument[]>();

    for (const brand of brands) {
      const organizationId = brand.organizationId;

      if (typeof organizationId !== 'string' || !organizationId) {
        continue;
      }

      const group = brandsByOrganization.get(organizationId) ?? [];
      group.push(brand);
      brandsByOrganization.set(organizationId, group);
    }

    for (const [organizationId, group] of brandsByOrganization) {
      await this.brandsService.attachBrandKitAssetRelations(
        group,
        organizationId,
      );
    }

    return brands;
  }
}
