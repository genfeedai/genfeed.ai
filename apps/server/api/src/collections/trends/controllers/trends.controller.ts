import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { resolveGenerationBrandIdForCaller } from '@api/collections/api-keys/utils/resolve-generation-brand-for-caller.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { MembersService } from '@api/collections/members/services/members.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { GenerateTrendIdeasDto } from '@api/collections/trends/dto/trend-ideas.dto';
import { SaveTrendPreferencesDto } from '@api/collections/trends/dto/trend-preferences.dto';
import { TrendPreferencesService } from '@api/collections/trends/services/trend-preferences.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { settleDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import {
  assertOrganizationCreditsAvailable,
  getDefaultTextMinimumCredits,
} from '@api/helpers/utils/credits/organization-credits-gate.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ResearchScanService } from '@api/services/research-access/research-scan.service';
import {
  ActivitySource,
  ApiKeyScope,
  ByokProvider,
} from '@genfeedai/contracts';
import { TrendSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@OrganizationModule('discovery')
@Controller('trends')
@UseInterceptors(CreditsInterceptor)
export class TrendsController {
  constructor(
    private readonly trendsService: TrendsService,
    private readonly trendPreferencesService: TrendPreferencesService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly modelsService: ModelsService,
    private readonly brandsService: BrandsService,
    private readonly membersService: MembersService,
    private readonly apiKeysService: ApiKeysService,
    private readonly researchScanService: ResearchScanService,
  ) {}

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getTrends(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('platform') platform?: string,
    @Query('refresh') refresh?: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organizationId = readScope.organizationId;
    const brandId = readScope.brandId;

    if (refresh === 'true') {
      throw new BadRequestException(
        'Use POST /trends/refresh to start ingestion.',
      );
    }

    void this.trendsService.noteBrandRead(organizationId, brandId);
    const result = await this.trendsService.getTrendsWithAccessControl(
      organizationId,
      brandId,
      platform,
    );

    return serializeCollection(req, TrendSerializer, { docs: result.trends });
  }

  @Get('ideas')
  @ApiKeyReadAccess()
  @UseGuards(CreditsGuard)
  @Credits({
    allowByokBypass: true,
    description: 'Trend content ideas generation (text model)',
    provider: ByokProvider.OPENROUTER,
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getTrendIdeas(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query() query: GenerateTrendIdeasDto,
  ) {
    if (
      query.organizationId &&
      query.organizationId.trim() !== user.organizationId.trim()
    ) {
      throw new BadRequestException(
        'Trend ideas are generated in your active organization; switch organizations instead.',
      );
    }
    assertPlatformAvailable(query.platform);
    const organizationId = user.organizationId;
    // #5219/#5292: generation always has an explicit brand, resolved through
    // the single API-key/MCP/session resolver: query.brandId, else (API-key
    // caller) the key's validated defaultBrandId, else (every other caller)
    // user.brandId — re-validated, since it can be briefly stale — else the
    // acting member's currentBrandId. Never an org-wide guess.
    const brandId = await resolveGenerationBrandIdForCaller({
      explicitBrandId: query.brandId,
      noApiKeyDefaultBrandMessage:
        'brandId is required to generate trend ideas. Configure a default brand for this API key, or pass brandId explicitly.',
      noBrandMessage: 'brandId is required to generate trend ideas.',
      services: {
        apiKeysService: this.apiKeysService,
        brandsService: this.brandsService,
        membersService: this.membersService,
      },
      user,
    });
    // Re-fetch the resolved brand's fields (description/label/text) for the
    // idea-generation prompt context below — the resolver above only proves
    // the id, not the full row.
    const brand = await this.brandsService.findOneSelect(
      { id: brandId, organizationId },
      { description: true, label: true, text: true },
    );
    const creditsConfig = (req as CreditsGuardRequest).creditsConfig;
    if (!creditsConfig?.isByokBypass) {
      await assertOrganizationCreditsAvailable(
        this.creditsUtilsService,
        organizationId,
        await getDefaultTextMinimumCredits(this.modelsService),
      );
    }

    const trends = await this.trendsService.getTrends(
      organizationId,
      brandId,
      query.platform,
      { allowFetchIfMissing: false },
    );

    // Generate ideas
    const ideasMap = await settleDeferredTextCredits(req, (onBilling) =>
      this.trendsService.generateContentIdeas(
        trends,
        query.limit || 10,
        onBilling,
        {
          description:
            typeof brand?.description === 'string'
              ? brand.description
              : undefined,
          label: typeof brand?.label === 'string' ? brand.label : 'Brand',
          text: typeof brand?.text === 'string' ? brand.text : undefined,
        },
        creditsConfig?.byokApiKeyOverride,
      ),
    );

    const result = Array.from(ideasMap.entries()).map(([platform, ideas]) => {
      const platformTrends = trends.filter((t) => t.platform === platform);
      const avgVirality =
        platformTrends.length > 0
          ? Math.round(
              platformTrends.reduce((sum, t) => sum + t.viralityScore, 0) /
                platformTrends.length,
            )
          : 0;

      return {
        avgViralityScore: avgVirality,
        ideas,
        platform,
        trends: platformTrends.slice(0, 5).map((t) => ({
          growthRate: t.growthRate,
          mentions: t.mentions,
          topic: t.topic,
          viralityScore: t.viralityScore,
        })),
      };
    });

    return {
      ideas: result,
      success: true,
      totalIdeas: result.reduce(
        (sum: number, r) => sum + (r.ideas.length || 0),
        0,
      ),
    };
  }

  // A scan, not a plan feature: the scan limit admits it (#11623).
  @Post('refresh')
  @OrganizationModule('discovery', 'read')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async refreshTrends(@CurrentUser() user: User) {
    const organizationId = user.organizationId;
    const brandId = user.brandId;

    // The scan is taken before anything is touched: a refused scan leaves the
    // current trends as they are.
    const refreshedTrends = await this.researchScanService.runScan(
      { library: 'trends', organizationId, subjectKey: brandId },
      () => this.trendsService.refreshTrends(organizationId, brandId),
    );

    return {
      count: refreshedTrends.length,
      message: 'Trends refreshed successfully',
      success: true,
    };
  }

  @TenantReadPolicy('selected')
  @Get('preferences')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getPreferences(@CurrentUser() user: User) {
    const { organizationId, brandId } = resolveTenantReadScope(user);

    if (!organizationId) {
      return { preferences: null };
    }

    const preferences = await this.trendPreferencesService.getPreferences(
      organizationId,
      brandId,
    );

    return {
      preferences: preferences
        ? {
            autoRequeueWinners: preferences.autoRequeueWinners ?? true,
            categories: preferences.categories || [],
            hashtags: preferences.hashtags || [],
            keywords: preferences.keywords || [],
            platforms: preferences.platforms || [],
          }
        : null,
    };
  }

  @Put('preferences')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async savePreferences(
    @CurrentUser() user: User,
    @Body() dto: SaveTrendPreferencesDto,
  ) {
    const organizationId = user.organizationId;

    if (!organizationId) {
      throw new Error('Organization ID is required');
    }

    const preferences = await this.trendPreferencesService.savePreferences(
      organizationId,
      {
        autoRequeueWinners: dto.autoRequeueWinners,
        brandId: dto.brandId || user.brandId,
        categories: dto.categories,
        hashtags: dto.hashtags,
        keywords: dto.keywords,
        platforms: dto.platforms,
      },
    );

    return {
      message: 'Trend preferences saved successfully',
      preferences: {
        autoRequeueWinners: preferences.autoRequeueWinners ?? true,
        categories: preferences.categories || [],
        hashtags: preferences.hashtags || [],
        keywords: preferences.keywords || [],
        platforms: preferences.platforms || [],
      },
      success: true,
    };
  }

  @Get('analyze')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async analyzeTrends(
    @CurrentUser() _user: User,
    @Query('topic') topic: string,
    @Query('platform') platform: string,
    @Query('daysBack') daysBack?: string,
  ) {
    if (!topic || !platform) {
      return {
        message: 'Topic and platform are required',
        success: false,
      };
    }

    const analysis = await this.trendsService.analyzeTrendPatterns(
      topic,
      platform,
      daysBack ? parseInt(daysBack, 10) : 7,
    );

    return {
      analysis,
      success: true,
    };
  }

  @TenantReadPolicy('selected')
  @Get(':id/sources')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getTrendSources(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Query('limit') limitParam?: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organizationId = readScope.organizationId;
    const parsedLimit = Number.parseInt(limitParam ?? '5', 10);
    const limit = Number.isNaN(parsedLimit)
      ? 5
      : Math.min(Math.max(parsedLimit, 1), 10);

    const items = await this.trendsService.getTrendSourceItems(
      id,
      organizationId,
      limit,
    );

    return { items };
  }

  @TenantReadPolicy('selected')
  @Get(':id')
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getTrendById(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Param('id') id: string,
  ) {
    const readScope = resolveTenantReadScope(user);
    const organizationId = readScope.organizationId;

    const trend = await this.trendsService.getTrendById(id, organizationId);

    if (!trend) {
      throw new NotFoundException('Trend not found');
    }

    // Get related trends (same topic, different platforms)
    const relatedTrends = await this.trendsService.getRelatedTrends(
      trend.topic,
      trend.platform,
      organizationId,
      10,
    );

    // Get trend analysis for historical data
    const analysis = await this.trendsService.analyzeTrendPatterns(
      trend.topic,
      trend.platform,
      14, // 14 days of history
    );

    return {
      analysis,
      relatedTrends: serializeCollection(req, TrendSerializer, {
        docs: relatedTrends,
      }),
      trend: serializeSingle(req, TrendSerializer, trend),
    };
  }
}
