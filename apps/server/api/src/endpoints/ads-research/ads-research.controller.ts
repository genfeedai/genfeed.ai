import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AdPerformanceService } from '@api/collections/ad-performance/services/ad-performance.service';
import { toWorkflowSchedulePrincipal } from '@api/collections/workflows/utils/workflow-schedule-actor.util';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AdsDiscoveryService } from '@api/endpoints/ads-research/ads-discovery.service';
import { AdsLiveSearchService } from '@api/endpoints/ads-research/ads-live-search.service';
import { AdsResearchService } from '@api/endpoints/ads-research/ads-research.service';
import { AdsResearchImportService } from '@api/endpoints/ads-research/ads-research-import.service';
import {
  AdsResearchActionDto,
  AdsResearchImportDto,
  AdsResearchLaunchPrepDto,
} from '@api/endpoints/ads-research/dto/ads-research-action.dto';
import { AdsResearchSearchDto } from '@api/endpoints/ads-research/dto/ads-research-search.dto';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import type {
  PaidCreativeIngestionResult,
  PaidCreativePlatformReadiness,
} from '@api/services/paid-creative-research/interfaces/paid-creative-research.interface';
import { PaidCreativeProviderRegistry } from '@api/services/paid-creative-research/providers/paid-creative-provider.registry';
import { PaidCreativeResearchIngestionService } from '@api/services/paid-creative-research/services/paid-creative-research-ingestion.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import {
  AdsPlatform,
  type AdWatchlistPlatform,
} from '@genfeedai/contracts/interfaces';
import type { AdsLiveSearchResponse } from '@genfeedai/contracts/interfaces/integrations/ads-discovery.interface';
import type {
  AdsChannel,
  AdsResearchMetric,
  AdsResearchPlatform,
  AdsResearchSource,
  AdsResearchTimeframe,
} from '@genfeedai/contracts/interfaces/integrations/ads-research.interface';
import { AdsDiscoverySerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@OrganizationModule('discovery')
@Controller('ads/research')
@UseGuards(RolesGuard)
export class AdsResearchController {
  constructor(
    private readonly adsResearchService: AdsResearchService,
    private readonly adPerformanceService: AdPerformanceService,
    private readonly paidCreativeProviderRegistry: PaidCreativeProviderRegistry,
    private readonly adsDiscoveryService: AdsDiscoveryService,
    private readonly adsLiveSearchService: AdsLiveSearchService,
    private readonly paidCreativeResearchIngestionService: PaidCreativeResearchIngestionService,
    private readonly brandAccess: BrandAccessService,
    private readonly adsResearchImportService: AdsResearchImportService,
  ) {}

  /**
   * Per-platform state of the competitor archives the watchlist polls.
   *
   * Deliberately unfiltered: the blocked platforms are the ones an operator
   * most needs to see, because a watch row on an unavailable archive will
   * never produce creative and the UI has to say so instead of showing an
   * empty list that reads like "no competitor is running ads".
   */
  @Get('discover')
  @ApiKeyReadAccess()
  async discover(
    @CurrentUser() user: User,
    @Query('brandId') brandId?: string,
    @Query('keyword') keyword?: string,
    @Query('platform') platform?: AdWatchlistPlatform,
    @Query('countries') countries?: string,
    @Query('limit') limit?: string,
    @Query('mediaType') mediaType?: 'visual' | 'image' | 'video',
  ) {
    const authorizedBrandId =
      brandId === undefined
        ? undefined
        : this.resolveAuthorizedBrandId(user, brandId);
    return AdsDiscoverySerializer.serialize(
      await this.adsDiscoveryService.discover(user.organizationId, {
        brandId: authorizedBrandId,
        keyword: keyword ?? '',
        mediaType,
        platform: platform ?? AdsPlatform.META,
        countries,
        limit: limit === undefined ? undefined : Number(limit),
      }),
    );
  }

  /**
   * Run a gated live keyword search against a public transparency ad archive
   * (Meta Ad Library or TikTok Ads Library), persist the ads into the tenant's
   * public research corpus, and return them with stable public IDs that
   * `GET /ads/research/public/:id` resolves.
   */
  @RateLimit(RateLimitPresets.external)
  @Post('search')
  @OrganizationModule('discovery', 'read')
  @RolesDecorator(
    MemberRole.OWNER,
    MemberRole.ADMIN,
    MemberRole.CREATOR,
    MemberRole.USER,
  )
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  async searchAds(
    @CurrentUser() user: User,
    @Body() body: AdsResearchSearchDto,
  ): Promise<AdsLiveSearchResponse> {
    const brandId = await this.authorizeBodyBrand(user, body.brandId);
    return this.adsLiveSearchService.search(user.organizationId, {
      brandId,
      countries: body.countries,
      keyword: body.keyword,
      limit: body.limit,
      mediaType: body.mediaType,
      platform: body.platform,
    });
  }

  @Get('watchlist-readiness')
  @ApiKeyReadAccess()
  listWatchlistReadiness(
    @CurrentUser() user: User,
  ): Promise<PaidCreativePlatformReadiness[]> {
    return this.paidCreativeProviderRegistry.getReadiness(user.organizationId);
  }

  /**
   * Poll one watched competitor now instead of waiting for the scheduled
   * workflow. The result carries the same machine error codes the watchlist
   * row shows, so a blocked archive is explained rather than silent.
   */
  @Post('watchlist/:id/poll')
  @OrganizationModule('discovery', 'read')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async pollWatchedAdvertiser(
    @CurrentUser() user: User,
    @Param('id') id: string,
  ): Promise<PaidCreativeIngestionResult> {
    if (!isEntityId(id)) {
      throw new BadRequestException('id is invalid');
    }
    return this.paidCreativeResearchIngestionService.pollWatchedAdvertiser(
      user.organizationId,
      id,
      {
        brandId: user.brandId ?? undefined,
        principal: toWorkflowSchedulePrincipal(user),
      },
    );
  }

  /**
   * Niches the Ads query accepts, read from the corpus rather than from the
   * ads a request happened to return, so a niche stays selectable when the
   * current result set is empty or narrowed.
   */
  @TenantReadPolicy('selected')
  @Get('industries')
  @ApiKeyReadAccess()
  async listIndustries(
    @CurrentUser() user: User,
    @Query('brandId') brandId?: string,
  ): Promise<string[]> {
    const readScope = resolveTenantReadScope(user);
    return this.adPerformanceService.listIndustries({
      brandId: this.resolveAuthorizedBrandId(user, brandId, readScope),
      organizationId: readScope.organizationId,
    });
  }

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  async listAds(
    @CurrentUser() user: User,
    @Query('brandId') brandId?: string,
    @Query('brandName') brandName?: string,
    @Query('industry') industry?: string,
    @Query('source') source?: AdsResearchSource,
    @Query('platform') platform?: AdsResearchPlatform,
    @Query('channel') channel?: AdsChannel,
    @Query('metric') metric?: AdsResearchMetric,
    @Query('timeframe') timeframe?: AdsResearchTimeframe,
    @Query('limit') limit?: string,
    @Query('credentialId') credentialId?: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const authorizedBrandId = this.resolveAuthorizedBrandId(
      user,
      brandId,
      resolveTenantReadScope(user),
    );
    return this.adsResearchService.listAds(
      readScope.organizationId,
      {
        adAccountId,
        brandId: authorizedBrandId,
        brandName,
        channel,
        credentialId,
        industry,
        limit: limit ? Number(limit) : undefined,
        loginCustomerId,
        metric,
        platform,
        source,
        timeframe,
      },
      user,
    );
  }

  @TenantReadPolicy('owner')
  @Get(':source/:id')
  @ApiKeyReadAccess()
  async getAdDetail(
    @CurrentUser() user: User,
    @Param('source') source: Exclude<AdsResearchSource, 'all'>,
    @Param('id') id: string,
    @Query('platform') platform?: AdsResearchPlatform,
    @Query('channel') channel?: AdsChannel,
    @Query('credentialId') credentialId?: string,
    @Query('adAccountId') adAccountId?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
    @Query('brandId') brandId?: string,
  ) {
    return this.adsResearchService.getAdDetail(
      user.organizationId,
      {
        adAccountId,
        brandId: this.resolveAuthorizedBrandId(user, brandId),
        channel,
        credentialId,
        id,
        loginCustomerId,
        platform,
        source,
      },
      user,
    );
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post('ad-pack')
  @OrganizationModule('discovery', 'read')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async generateAdPack(
    @CurrentUser() user: User,
    @Body() body: AdsResearchActionDto,
  ) {
    const brandId = await this.authorizeBodyBrand(user, body.brandId);
    return this.adsResearchService.generateAdPack(
      user.organizationId,
      {
        ...body,
        userId: user.userId ?? user.id,
        brandId,
      },
      user,
    );
  }

  @Post('remix-workflow')
  @OrganizationModule('discovery', 'read')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createRemixWorkflow(
    @CurrentUser() user: User,
    @Body() body: AdsResearchActionDto,
  ) {
    const brandId = await this.authorizeBodyBrand(user, body.brandId);
    return this.adsResearchService.createRemixWorkflow(
      {
        ...body,
        brandId,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      },
      user,
    );
  }

  /**
   * Copies a public ad's media into the brand's Library, labelled with the
   * ad it came from, so it can be reversed into an original storyboard.
   */
  @RateLimit(RateLimitPresets.generationStart)
  @Post('import')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @OrganizationModule('discovery', 'read')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async importPublicAd(
    @CurrentUser() user: User,
    @Body() body: AdsResearchImportDto,
  ) {
    const brandId = await this.authorizeBodyBrand(user, body.brandId);
    if (!brandId)
      throw new BadRequestException('brandId is required to import an ad');
    return this.adsResearchImportService.importPublicAd(user.organizationId, {
      adId: body.adId,
      brandId,
      userId: user.userId ?? user.id,
    });
  }

  @Post('launch-prep')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async prepareCampaignForReview(
    @CurrentUser() user: User,
    @Body() body: AdsResearchLaunchPrepDto,
  ) {
    const brandId = await this.authorizeBodyBrand(user, body.brandId);
    return this.adsResearchService.prepareCampaignForReview(
      {
        ...body,
        brandId,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      },
      user,
    );
  }

  /**
   * A brand named in a request body must be a brand of the caller's
   * organization that they can reach, not only one of their key's brands.
   */
  private async authorizeBodyBrand(
    user: User,
    requestedBrandId?: string,
  ): Promise<string | undefined> {
    const brandId = this.resolveAuthorizedBrandId(user, requestedBrandId);
    if (brandId) {
      await this.brandAccess.assert(toWorkflowSchedulePrincipal(user), brandId);
    }
    return brandId;
  }

  private resolveAuthorizedBrandId(
    user: User,
    requestedBrandId?: string,
    readScope?: ITenantReadScope,
  ): string | undefined {
    if (requestedBrandId && !isEntityId(requestedBrandId)) {
      throw new BadRequestException('brandId is invalid');
    }

    const candidate =
      requestedBrandId ?? (readScope ? readScope.brandId : user.brandId);
    if (!candidate) {
      return undefined;
    }

    const authorized = CollectionFilterUtil.buildAuthorizedBrandFilter(
      candidate,
      user,
      getIsSuperAdmin(user),
    );
    if (typeof authorized !== 'string') {
      throw new ForbiddenException('An authenticated brand is required');
    }

    return authorized;
  }
}
