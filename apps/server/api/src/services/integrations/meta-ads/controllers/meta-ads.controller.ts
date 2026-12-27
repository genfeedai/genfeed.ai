import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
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
import { brandRestrictionWhere } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
  resolveProviderCampaignStatus,
  resolveProviderPausedStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import {
  MetaAdsCreateAdDto,
  MetaAdsCreateAdSetDto,
  MetaAdsCreateCampaignDto,
  MetaAdsUpdateAdSetDto,
  MetaAdsUpdateCampaignDto,
  MetaAdsUploadImageDto,
  MetaAdsUploadVideoDto,
} from '@api/services/integrations/meta-ads/dto/meta-ads-write.dto';
import type { MetaInsightsParams } from '@api/services/integrations/meta-ads/interfaces/meta-ads.interface';
import { MetaAdsService } from '@api/services/integrations/meta-ads/services/meta-ads.service';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
} from '@genfeedai/contracts';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('services/meta-ads')
@UseGuards(RolesGuard)
export class MetaAdsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly loggerService: LoggerService,
    private readonly metaAdsService: MetaAdsService,
  ) {}

  @TenantReadPolicy('owner')
  @Get('accounts')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getAdAccounts(@CurrentUser() user: User) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getAdAccounts(accessToken);
  }

  @TenantReadPolicy('owner')
  @Get('campaigns')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async listCampaigns(
    @CurrentUser() user: User,
    @Query('adAccountId') adAccountId: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.listCampaigns(accessToken, adAccountId, {
      limit: limit ? Number(limit) : undefined,
      status,
    });
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('campaigns/compare')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async compareCampaigns(
    @CurrentUser() user: User,
    @Query('campaignIds') campaignIds: string,
    @Query('datePreset') datePreset?: MetaInsightsParams['datePreset'],
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const ids = campaignIds.split(',');
    const params: MetaInsightsParams = {};
    if (datePreset) params.datePreset = datePreset;

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.compareCampaigns(accessToken, ids, params);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('campaigns/:id/insights')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getCampaignInsights(
    @CurrentUser() user: User,
    @Param('id') campaignId: string,
    @Query('datePreset') datePreset?: MetaInsightsParams['datePreset'],
    @Query('since') since?: string,
    @Query('until') until?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const params: MetaInsightsParams = {};
    if (datePreset) params.datePreset = datePreset;
    if (since && until) params.timeRange = { since, until };

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getCampaignInsights(
      accessToken,
      campaignId,
      params,
    );
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('adsets/:id/insights')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getAdSetInsights(
    @CurrentUser() user: User,
    @Param('id') adSetId: string,
    @Query('datePreset') datePreset?: MetaInsightsParams['datePreset'],
    @Query('since') since?: string,
    @Query('until') until?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const params: MetaInsightsParams = {};
    if (datePreset) params.datePreset = datePreset;
    if (since && until) params.timeRange = { since, until };

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getAdSetInsights(accessToken, adSetId, params);
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('ads/:id/insights')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getAdInsights(
    @CurrentUser() user: User,
    @Param('id') adId: string,
    @Query('datePreset') datePreset?: MetaInsightsParams['datePreset'],
    @Query('since') since?: string,
    @Query('until') until?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const params: MetaInsightsParams = {};
    if (datePreset) params.datePreset = datePreset;
    if (since && until) params.timeRange = { since, until };

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getAdInsights(accessToken, adId, params);
  }

  @TenantReadPolicy('owner')
  @Get('creatives')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getAdCreatives(
    @CurrentUser() user: User,
    @Query('adAccountId') adAccountId: string,
    @Query('limit') limit?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getAdCreatives(accessToken, adAccountId, {
      limit: limit ? Number(limit) : undefined,
    });
  }

  @TenantReadPolicy('owner')
  @AssignedBrandsOnly()
  @Get('top-performers')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.ANALYTICS)
  @ApiKeyRoleGrant(ApiKeyScope.ADS_READ)
  @RequiredScopes(
    ApiKeyScope.ADS_READ,
    ApiKeyScope.ANALYTICS_READ,
    ApiKeyScope.ADMIN,
  )
  async getTopPerformers(
    @CurrentUser() user: User,
    @Query('adAccountId') adAccountId: string,
    @Query('metric') metric: string,
    @Query('limit') limit?: string,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.getTopPerformers(
      accessToken,
      adAccountId,
      metric,
      limit ? Number(limit) : undefined,
    );
  }

  // Write Endpoints

  @Post('campaigns')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createCampaign(
    @CurrentUser() user: User,
    @Body() body: MetaAdsCreateCampaignDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const { adAccountId, ...params } = body;
    this.assertPausedOnlyStatus(params.status);

    const accessToken = await this.getAccessTokenFromCredential(user);
    const id = await this.metaAdsService.createCampaign(
      accessToken,
      adAccountId,
      {
        ...params,
        // Sent explicitly rather than left to Meta's default so an omitted
        // status can never create a campaign that is able to spend.
        status: resolveProviderPausedStatus(AdsPlatform.META),
      },
    );
    return { id };
  }

  @Patch('campaigns/:id')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateCampaign(
    @CurrentUser() user: User,
    @Param('id') campaignId: string,
    @Body() body: MetaAdsUpdateCampaignDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    this.assertPausedOnlyStatus(body.status);

    const accessToken = await this.getAccessTokenFromCredential(user);
    await this.metaAdsService.updateCampaign(accessToken, campaignId, {
      ...body,
      // Omitted stays omitted so a budget or rename edit never mutates the
      // campaign's serving state.
      status: resolveProviderCampaignStatus(AdsPlatform.META, body.status),
    });
    return { success: true };
  }

  @Post('adsets')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createAdSet(
    @CurrentUser() user: User,
    @Body() body: MetaAdsCreateAdSetDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const { adAccountId, ...params } = body;
    const accessToken = await this.getAccessTokenFromCredential(user);
    const id = await this.metaAdsService.createAdSet(
      accessToken,
      adAccountId,
      params,
    );
    return { id };
  }

  @Patch('adsets/:id')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async updateAdSet(
    @CurrentUser() user: User,
    @Param('id') adSetId: string,
    @Body() body: MetaAdsUpdateAdSetDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    await this.metaAdsService.updateAdSet(accessToken, adSetId, body);
    return { success: true };
  }

  @Post('ads')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createAd(@CurrentUser() user: User, @Body() body: MetaAdsCreateAdDto) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const { adAccountId, ...params } = body;
    const accessToken = await this.getAccessTokenFromCredential(user);
    const id = await this.metaAdsService.createAd(
      accessToken,
      adAccountId,
      params,
    );
    return { id };
  }

  @Post('ads/:id/pause')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async pauseAd(@CurrentUser() user: User, @Param('id') adId: string) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    await this.metaAdsService.pauseAd(accessToken, adId);
    return { success: true };
  }

  @Delete('ads/:id')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async deleteAd(@CurrentUser() user: User, @Param('id') adId: string) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    await this.metaAdsService.deleteAd(accessToken, adId);
    return { success: true };
  }

  @RateLimit(RateLimitPresets.upload)
  @Post('media/image')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async uploadAdImage(
    @CurrentUser() user: User,
    @Body() body: MetaAdsUploadImageDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.uploadAdImage(
      accessToken,
      body.adAccountId,
      body.imageUrl,
    );
  }

  @RateLimit(RateLimitPresets.upload)
  @Post('media/video')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @RequiredScopes(ApiKeyScope.ADMIN)
  async uploadAdVideo(
    @CurrentUser() user: User,
    @Body() body: MetaAdsUploadVideoDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(`${url} started`);

    const accessToken = await this.getAccessTokenFromCredential(user);
    return this.metaAdsService.uploadAdVideo(
      accessToken,
      body.adAccountId,
      body.videoUrl,
      body.title,
    );
  }

  // Private Helpers

  /**
   * The direct Meta routes reach the provider without the unified gateway, so
   * they enforce the same paused-only contract before a token is resolved.
   */
  private assertPausedOnlyStatus(status: unknown): void {
    if (!isAcceptedCampaignStatus(status)) {
      throw new BadRequestException(INVALID_CAMPAIGN_STATUS_MESSAGE);
    }
  }

  /**
   * Extract the Facebook access token from the user's credentials.
   * Meta Ads reuses the existing Facebook OAuth credential stored in the database.
   * Token is encrypted at rest and decrypted when retrieved.
   */
  private async getAccessTokenFromCredential(user: User): Promise<string> {
    const organizationId = user.organizationId as string;
    const userId = (user.userId ?? user.id) as string;

    const credential = await this.credentialsService.findOneSelect(
      {
        isConnected: true,
        organizationId: organizationId,
        platform: CredentialPlatform.FACEBOOK,
        userId: userId,
        ...brandRestrictionWhere(user),
      },
      { accessToken: true },
    );

    if (!credential?.accessToken) {
      throw new NotFoundException({
        message:
          'Facebook credential not found. Please connect your Facebook account first.',
      });
    }

    // Decrypt the stored token
    return EncryptionUtil.decrypt(credential.accessToken);
  }
}
