import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  INVALID_CAMPAIGN_STATUS_MESSAGE,
  isAcceptedCampaignStatus,
} from '@api/services/ads-gateway/ads-campaign-status.util';
import { AdsGatewayService } from '@api/services/ads-gateway/ads-gateway.service';
import { AdsGatewayRequestContextService } from '@api/services/ads-gateway/ads-gateway-request-context.service';
import { assertAdAccount } from '@api/services/ads-gateway/ads-read-query.util';
import { isReviewedEditSaved } from '@api/services/ads-gateway/ads-reviewed-edit.util';
import {
  AdsGatewayCreateAdDto,
  AdsGatewayCreateAdSetDto,
  AdsGatewayCreateCampaignDto,
  AdsGatewayUpdateAdDto,
  AdsGatewayUpdateAdSetDto,
  AdsGatewayUpdateCampaignDto,
} from '@api/services/ads-gateway/dto/ads-gateway-write.dto';
import { MetaLibraryDraftService } from '@api/services/integrations/meta-ads/services/meta-library-draft.service';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type { AdsUpdateResult } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotImplementedException,
  Param,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import { MetaLibraryDraftDto } from './dto/meta-library-draft.dto';

const ADS_WRITE_ROLES = [MemberRole.OWNER, MemberRole.ADMIN] as const;
const ADS_WRITE_SCOPES = [ApiKeyScope.ADMIN] as const;

function savedUpdate<TEntity, TChanges>(
  id: string,
  applied: TChanges,
  record: TEntity | null,
): AdsUpdateResult<TEntity, TChanges> {
  return { id, applied, record };
}

@AutoSwagger()
@OrganizationModule('ads')
@Controller('ads')
@UseGuards(RolesGuard)
export class AdsGatewayWriteController {
  private readonly constructorName = 'AdsGatewayController';

  constructor(
    private readonly adsGatewayService: AdsGatewayService,
    private readonly requestContextService: AdsGatewayRequestContextService,
    private readonly logger: LoggerService,
    private readonly drafts: MetaLibraryDraftService,
  ) {}

  @Post(':platform/campaigns')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.createCampaign',
    summary: 'createCampaign',
  })
  async createCampaign(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Body() body: AdsGatewayCreateCampaignDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    this.assertPausedOnlyStatus(body.status);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    const { credentialId, adAccountId, loginCustomerId, ...input } = body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );

    return adapter.createCampaign(ctx, input);
  }

  @Put(':platform/campaigns/:campaignId')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.updateCampaign',
    summary: 'updateCampaign',
  })
  async updateCampaign(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('campaignId') campaignId: string,
    @Body() body: AdsGatewayUpdateCampaignDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    this.assertPausedOnlyStatus(body.status);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    const { credentialId, adAccountId, loginCustomerId, expected, ...input } =
      body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );

    if (expected) {
      const campaigns = await adapter.listCampaigns(ctx);
      const current = campaigns.find(({ id }) => id === campaignId);
      if (!current) throw new NotFoundException('Campaign', campaignId);
      if (isReviewedEditSaved(current, { ...input, expected }))
        return savedUpdate(campaignId, input, current);
    }
    const record = await adapter.updateCampaign(ctx, campaignId, input);
    return savedUpdate(campaignId, input, record);
  }

  @Post(':platform/adsets')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.createAdSet',
    summary: 'createAdSet',
  })
  async createAdSet(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Body() body: AdsGatewayCreateAdSetDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    const { credentialId, adAccountId, loginCustomerId, ...input } = body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );

    return adapter.createAdSet(ctx, input);
  }

  @Post(':platform/ads')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.createAd',
    summary: 'createAd',
  })
  async createAd(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Body() body: AdsGatewayCreateAdDto,
  ) {
    const caller = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${caller} started for ${platform}`);

    const validPlatform = this.requestContextService.validatePlatform(platform);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    const { credentialId, adAccountId, loginCustomerId, ...input } = body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );

    return adapter.createAd(ctx, input);
  }

  @Put(':platform/adsets/:adSetId')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.updateAdSet',
    summary: 'updateAdSet',
  })
  async updateAdSet(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('adSetId') adSetId: string,
    @Body() body: AdsGatewayUpdateAdSetDto,
  ) {
    const validPlatform = this.requestContextService.validatePlatform(platform);
    this.assertPausedOnlyStatus(body.status);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    if (!adapter.updateAdSet)
      throw new NotImplementedException(
        'This platform does not support updateAdSet.',
      );
    const { credentialId, adAccountId, loginCustomerId, ...input } = body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );
    const record = await adapter.updateAdSet(ctx, adSetId, input);
    const { expected: _reviewed, ...applied } = input;
    return savedUpdate(adSetId, applied, record);
  }

  @Put(':platform/ads/:adId')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.updateAd',
    summary: 'updateAd',
  })
  async updateAd(
    @CurrentUser() user: User,
    @Param('platform') platform: string,
    @Param('adId') adId: string,
    @Body() body: AdsGatewayUpdateAdDto,
  ) {
    const validPlatform = this.requestContextService.validatePlatform(platform);
    this.assertPausedOnlyStatus(body.status);
    const adapter = this.adsGatewayService.getAdapter(validPlatform);
    if (!adapter.updateAd)
      throw new NotImplementedException(
        'This platform does not support updateAd.',
      );
    const { credentialId, adAccountId, loginCustomerId, ...input } = body;
    const ctx = await this.requestContextService.createAdapterContext(
      user,
      validPlatform,
      { adAccountId, credentialId, loginCustomerId },
      'write',
    );
    const record = await adapter.updateAd(ctx, adId, input);
    const { expected: _reviewed, ...applied } = input;
    return savedUpdate(adId, applied, record);
  }

  /** Needs the write roles: only someone who can create an ad starts one. */
  @TenantReadPolicy('owner')
  @Get('meta/library-drafts/defaults')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.getMetaDraftDefaults',
    summary: 'getMetaDraftDefaults',
  })
  async getMetaDraftDefaults(
    @CurrentUser() user: User,
    @Query('credentialId') credentialId: string,
    @Query('adAccountId') adAccountId: string,
  ) {
    assertAdAccount(credentialId, adAccountId);
    const ctx = await this.requestContextService.metaDraftContext(
      user,
      credentialId,
    );
    return this.drafts.defaults(ctx, adAccountId);
  }

  @Post('meta/library-drafts')
  @RolesDecorator(...ADS_WRITE_ROLES)
  @RequiredScopes(...ADS_WRITE_SCOPES)
  @ApiOperation({
    operationId: 'AdsGatewayController.createMetaDraft',
    summary: 'createMetaDraft',
  })
  async createMetaDraft(
    @CurrentUser() user: User,
    @Body() body: MetaLibraryDraftDto,
  ) {
    const ctx = await this.requestContextService.metaDraftContext(
      user,
      body.credentialId,
    );
    return this.drafts.create(ctx, body);
  }

  private assertPausedOnlyStatus(status: unknown): void {
    if (!isAcceptedCampaignStatus(status)) {
      throw new BadRequestException(INVALID_CAMPAIGN_STATUS_MESSAGE);
    }
  }
}
