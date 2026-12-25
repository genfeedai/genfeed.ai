import { BrandReachService } from '@api/collections/brands/services/brand-reach.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CACHE_TAGS } from '@api/common/constants/cache-patterns.constants';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { AssetScope } from '@genfeedai/contracts';
import type {
  IPublicBrandAnalytics,
  IPublicBrandReach,
} from '@genfeedai/contracts/interfaces';
import { Public } from '@libs/decorators/public.decorator';
import { Controller, Get, Param } from '@nestjs/common';

/**
 * The totals a public profile shows next to the creator's name. Sums only: no
 * post, platform or account is named, and a brand that is missing, not public
 * or with Public analytics turned off answers null.
 */
@AutoSwagger()
@Public()
@Controller('public/brands')
export class PublicBrandReachController {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly brandReachService: BrandReachService,
  ) {}

  /** Lifetime followers, views and engagements across the platforms. */
  @Get(':brandId/reach')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:reach`,
    tags: ['brands', 'reach', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes: analytics sync a few times a day
  })
  async findBrandReach(
    @Param('brandId') brandId: string,
  ): Promise<{ data: IPublicBrandReach | null }> {
    if (!isEntityId(brandId)) {
      return { data: null };
    }

    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, scope: AssetScope.PUBLIC },
      'none',
    );

    if (!brand || brand.isPublicAnalyticsEnabled === false) {
      return { data: null };
    }

    return {
      data: await this.brandReachService.findPublicForBrand(
        brandId,
        brand.organizationId,
      ),
    };
  }

  /**
   * The same totals and each platform's share, for the public analytics page.
   * Counts only the posts published with Genfeed. A brand that is missing, not
   * public or with Public analytics turned off answers null.
   */
  @Get(':brandId/analytics')
  @Cache({
    keyGenerator: (req) =>
      `public:brand:${req.params?.brandId ?? 'unknown'}:analytics`,
    tags: ['brands', 'reach', CACHE_TAGS.PUBLIC_BRAND_CONTENT],
    ttl: 1800, // 30 minutes: analytics sync a few times a day
  })
  async findBrandAnalytics(
    @Param('brandId') brandId: string,
  ): Promise<{ data: IPublicBrandAnalytics | null }> {
    if (!isEntityId(brandId)) {
      return { data: null };
    }

    const brand = await this.brandsService.findOne(
      { id: brandId, isDeleted: false, scope: AssetScope.PUBLIC },
      'none',
    );

    if (!brand || brand.isPublicAnalyticsEnabled === false) {
      return { data: null };
    }

    return {
      data: await this.brandReachService.findAnalyticsForBrand(
        brandId,
        brand.organizationId,
      ),
    };
  }
}
