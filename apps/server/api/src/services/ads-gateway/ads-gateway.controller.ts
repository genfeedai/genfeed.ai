import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  ApiKeyRoleGrant,
  RolesDecorator,
} from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { AdsGatewayService } from '@api/services/ads-gateway/ads-gateway.service';
import { AdsGatewayRequestContextService } from '@api/services/ads-gateway/ads-gateway-request-context.service';
import {
  type AdsInsightsDateQuery,
  parseAdsInsightsQuery,
} from '@api/services/ads-gateway/ads-insights-range.util';
import {
  assertAdAccount,
  parseAdIds,
} from '@api/services/ads-gateway/ads-read-query.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type { AdsInsightsParams } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Controller,
  Get,
  NotImplementedException,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';

/** Session roles allowed to read tenant ads analytics. */
const ADS_READ_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.ANALYTICS,
] as const;

/**
 * API-key scopes are cumulative with the role check above — `RolesGuard` still
 * demands an active membership with an allowed role, so a scope can never
 * substitute for one. `ads:read` only lets an owner's or admin's key be checked
 * on that live role instead of the capped one.
 */
const ADS_READ_SCOPES = [
  ApiKeyScope.ADS_READ,
  ApiKeyScope.ANALYTICS_READ,
  ApiKeyScope.ADMIN,
] as const;

@AutoSwagger()
@OrganizationModule('ads')
@Controller('ads')
@UseGuards(RolesGuard)
export class AdsGatewayController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly adsGatewayService: AdsGatewayService,
    private readonly requestContextService: AdsGatewayRequestContextService,
    private readonly logger: LoggerService,
  ) {}

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('compare')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async comparePlatforms(
    @CurrentUser() user: User,
    @Query('platforms') platformsStr: string,
    @Query('credentialIds') credentialIdsStr: string,
    @Query('adAccountIds') adAccountIdsStr: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerIds') loginCustomerIdsStr?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started`);

    const platforms = platformsStr.split(',');
    const credentialIds = credentialIdsStr.split(',');
    const adAccountIds = adAccountIdsStr.split(',');
    const loginCustomerIds = loginCustomerIdsStr?.split(',');

    if (
      platforms.length !== credentialIds.length ||
      platforms.length !== adAccountIds.length
    ) {
      throw new BadRequestException(
        'platforms, credentialIds, and adAccountIds must have the same number of elements',
      );
    }

    const validPlatforms = platforms.map((platform) =>
      this.requestContextService.validatePlatform(platform),
    );
    const insightsParams = this.buildInsightsParams({
      datePreset,
      since,
      until,
    });

    const contexts = await Promise.all(
      validPlatforms.map(async (platform, index) => ({
        ctx: await this.requestContextService.createAdapterContext(
          user,
          platform,
          {
            adAccountId: adAccountIds[index],
            credentialId: credentialIds[index],
            loginCustomerId: loginCustomerIds?.[index],
          },
        ),
        platform,
      })),
    );

    return this.adsGatewayService.comparePlatforms(contexts, insightsParams);
  }

  @TenantReadPolicy('owner')
  @Get(':platform/accounts')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async getAdAccounts(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      {
        adAccountId: '',
        credentialId,
        loginCustomerId,
      },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.getAdAccounts(ctx);
  }

  @TenantReadPolicy('owner')
  @Get(':platform/campaigns')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async listCampaigns(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.listCampaigns(ctx);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/results')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async listEntityResults(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('level') level: string,
    @Query('parentId') parentId?: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const validPlatform = this.requestContextService.validatePlatform(platform);
    assertAdAccount(credentialId, adAccountId);
    if (level !== 'campaign' && level !== 'adset' && level !== 'ad')
      throw new BadRequestException('Expected campaign, adset or ad level.');
    if (
      level === 'campaign'
        ? parentId !== undefined
        : !(level === 'ad' && parentId === undefined) &&
          (typeof parentId !== 'string' || !parentId.trim())
    ) {
      throw new BadRequestException(
        'Adset results need a parentId, ad results may have one, and campaign results have none.',
      );
    }
    const params = this.buildInsightsParams({ datePreset, since, until });
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    if (!adapter.listEntityResults)
      throw new NotImplementedException(
        'Bulk results are unavailable for this platform.',
      );
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    return adapter.listEntityResults(ctx, { level, parentId, ...params });
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/daily')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async listDailyResults(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const validPlatform = this.requestContextService.validatePlatform(platform);
    assertAdAccount(credentialId, adAccountId);
    const params = this.buildInsightsParams({ datePreset, since, until });
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    if (!adapter.listDailyResults)
      throw new NotImplementedException(
        'Results by day are unavailable for this platform.',
      );
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    return adapter.listDailyResults(ctx, params);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/campaigns/:campaignId/insights')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async getCampaignInsights(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('campaignId') campaignId: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const insightsParams = this.buildInsightsParams({
      datePreset,
      since,
      until,
    });
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.getCampaignInsights(ctx, campaignId, insightsParams);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/adsets/:adSetId/insights')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async getAdSetInsights(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('adSetId') adSetId: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const insightsParams = this.buildInsightsParams({
      datePreset,
      since,
      until,
    });
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.getAdSetInsights(ctx, adSetId, insightsParams);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/ads/:adId/insights')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async getAdInsights(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('adId') adId: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('datePreset') datePreset?: string,
    @Query('since') since?: string,
    @Query('until') until?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const insightsParams = this.buildInsightsParams({
      datePreset,
      since,
      until,
    });
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.getAdInsights(ctx, adId, insightsParams);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get(':platform/top-performers')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async getTopPerformers(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('metric') metric?: string,
    @Query('limit') limit?: string,
    @Query('datePreset') datePreset?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.getTopPerformers(ctx, {
      datePreset,
      limit: limit ? Number(limit) : undefined,
      metric,
    });
  }

  @TenantReadPolicy('owner')
  @Get(':platform/adsets')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async listAdSets(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('campaignId') campaignId: string,
    @Query('loginCustomerId') loginCustomerId?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return adapter.listAdSets(ctx, campaignId);
  }

  @TenantReadPolicy('owner')
  @Get(':platform/ads')
  @RolesDecorator(...ADS_READ_ROLES)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(...ADS_READ_SCOPES)
  async listAds(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
    @Query('adSetId') adSetId?: string,
    @Query('loginCustomerId') loginCustomerId?: string,
    @Query('adIds') adIds?: string,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const ids = adIds === undefined ? undefined : parseAdIds(adIds);
    if (ids && adSetId !== undefined)
      throw new BadRequestException('Use adSetId or adIds, not both.');
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
    );
    const adapter = this.adsGatewayService.getAdapter(validPlatform);

    return ids ? adapter.listAdsByIds(ctx, ids) : adapter.listAds(ctx, adSetId);
  }

  // Private Helpers

  /**
   * Runs before credential resolution and adapter lookup so malformed,
   * unknown, mixed, or reversed insight dates never reach a provider.
   */
  private buildInsightsParams(query: AdsInsightsDateQuery): AdsInsightsParams {
    const parsed = parseAdsInsightsQuery(query);
    if (!parsed.isValid) {
      throw new BadRequestException(parsed.message);
    }

    return parsed.params;
  }
}
