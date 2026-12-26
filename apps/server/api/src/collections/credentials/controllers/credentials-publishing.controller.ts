import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AssessAccountHealthDto } from '@api/collections/credentials/dto/assess-account-health.dto';
import { UpdateChannelVideoSettingDto } from '@api/collections/credentials/dto/channel-video-setting.dto';
import {
  CredentialPostingTimeDto,
  NextPostingSlotQueryDto,
  ReplaceCredentialPostingTimesDto,
} from '@api/collections/credentials/dto/credential-posting-time.dto';
import { InstagramAudioQueryDto } from '@api/collections/credentials/dto/instagram-audio-query.dto';
import { AccountHealthService } from '@api/collections/credentials/services/account-health.service';
import { AccountPublishingContextService } from '@api/collections/credentials/services/account-publishing-context.service';
import { CredentialPostingTimesService } from '@api/collections/credentials/services/credential-posting-times.service';
import { CredentialPublishingOperationsService } from '@api/collections/credentials/services/credential-publishing-operations.service';
import { CredentialPublishingReadinessService } from '@api/collections/credentials/services/credential-publishing-readiness.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import {
  API_KEY_CONNECTED_ACCOUNT_READ_SCOPES,
  API_KEY_POSTING_CONFIGURATION_SCOPES,
} from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import { ChannelVideoService } from '@api/services/channel-video/channel-video.service';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type {
  ChannelVideoSetting,
  ChannelVideoStatus,
} from '@genfeedai/contracts/api-types/contracts';
import type {
  AccountHealthSummary,
  ContentSurface,
  IPublishingProviderReadiness,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { CredentialInstagramAudioSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';

/** Everyone but the read-only roles. */
const WRITE_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
] as const;

function toContentSurface(surface: unknown): ContentSurface {
  const value = typeof surface === 'string' ? surface : '';
  const allowed: ContentSurface[] = [
    'article',
    'image',
    'newsletter',
    'post',
    'thread',
    'video',
    'x-article',
  ];

  return allowed.includes(value as ContentSurface)
    ? (value as ContentSurface)
    : 'post';
}

@AutoSwagger()
@AssignedBrandsOnly()
@Controller('credentials')
@UseGuards(RolesGuard)
@OrganizationModule('publishing')
export class CredentialsPublishingController {
  constructor(
    private readonly accountHealthService: AccountHealthService,
    private readonly accountPublishingContextService: AccountPublishingContextService,
    private readonly channelVideoService: ChannelVideoService,
    private readonly credentialPostingTimesService: CredentialPostingTimesService,
    private readonly credentialPublishingOperationsService: CredentialPublishingOperationsService,
    private readonly credentialPublishingReadinessService: CredentialPublishingReadinessService,
  ) {}

  @TenantReadPolicy('mutating')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get('brand/:brandId/account-health')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.listBrandAccountHealth',
    summary: 'listBrandAccountHealth',
  })
  async listBrandAccountHealth(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ): Promise<AccountHealthSummary[]> {
    return this.accountHealthService.listBrandHealth(
      user.organizationId,
      brandId,
    );
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get('brand/:brandId/publishing-readiness')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.listBrandPublishingReadiness',
    summary: 'listBrandPublishingReadiness',
  })
  async listBrandPublishingReadiness(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
  ): Promise<IPublishingProviderReadiness[]> {
    return this.credentialPublishingReadinessService.resolveForBrand(
      resolveTenantReadScope(user).organizationId,
      brandId,
    );
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/posting-times')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.listPostingTimes',
    summary: 'listPostingTimes',
  })
  async listPostingTimes(
    @Param('credentialId') credentialId: string,
    @CurrentUser() user: User,
  ) {
    const times = await this.credentialPostingTimesService.list(
      resolveTenantReadScope(user).organizationId,
      credentialId,
    );
    return { times };
  }

  @Put(':credentialId/posting-times')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.replacePostingTimes',
    summary: 'replacePostingTimes',
  })
  async replacePostingTimes(
    @Param('credentialId') credentialId: string,
    @Body() dto: ReplaceCredentialPostingTimesDto,
    @CurrentUser() user: User,
  ) {
    const times = await this.credentialPostingTimesService.replace(
      user.organizationId,
      credentialId,
      dto.times,
    );
    return { times };
  }

  @Post(':credentialId/posting-times')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.addPostingTime',
    summary: 'addPostingTime',
  })
  async addPostingTime(
    @Param('credentialId') credentialId: string,
    @Body() dto: CredentialPostingTimeDto,
    @CurrentUser() user: User,
  ) {
    const times = await this.credentialPostingTimesService.add(
      user.organizationId,
      credentialId,
      dto,
    );
    return { times };
  }

  @Delete(':credentialId/posting-times')
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.removePostingTime',
    summary: 'removePostingTime',
  })
  async removePostingTime(
    @Param('credentialId') credentialId: string,
    @Body() dto: CredentialPostingTimeDto,
    @CurrentUser() user: User,
  ) {
    const times = await this.credentialPostingTimesService.remove(
      user.organizationId,
      credentialId,
      dto,
    );
    return { times };
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/video-conversion')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.getVideoConversionSetting',
    summary: 'getVideoConversionSetting',
  })
  async getVideoConversionSetting(
    @Param('credentialId') credentialId: string,
    @CurrentUser() user: User,
  ): Promise<ChannelVideoSetting> {
    return this.channelVideoService.getSetting(
      resolveTenantReadScope(user).organizationId,
      credentialId,
      user,
    );
  }

  @Put(':credentialId/video-conversion')
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.updateVideoConversionSetting',
    summary: 'updateVideoConversionSetting',
  })
  async updateVideoConversionSetting(
    @Param('credentialId') credentialId: string,
    @Body() dto: UpdateChannelVideoSettingDto,
    @CurrentUser() user: User,
  ): Promise<ChannelVideoSetting> {
    return this.channelVideoService.updateSetting(
      user.organizationId,
      credentialId,
      dto.isAutoConvertEnabled,
      user,
    );
  }

  /** Measures the video when it has no stored probe yet, so it writes. */
  @TenantReadPolicy('mutating')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/video-conversion/:assetId')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.getVideoConversion',
    summary: 'getVideoConversion',
  })
  async getVideoConversion(
    @Param('credentialId') credentialId: string,
    @Param('assetId') assetId: string,
    @CurrentUser() user: User,
  ): Promise<ChannelVideoStatus> {
    return this.channelVideoService.getStatus({
      allowedBrandIds: user.allowedBrandIds,
      assetId,
      credentialId,
      organizationId: user.organizationId,
    });
  }

  @Post(':credentialId/video-conversion/:assetId')
  @RolesDecorator(...WRITE_ROLES)
  @RequiredScopes(...API_KEY_POSTING_CONFIGURATION_SCOPES)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.convertVideo',
    summary: 'convertVideo',
  })
  async convertVideo(
    @Param('credentialId') credentialId: string,
    @Param('assetId') assetId: string,
    @CurrentUser() user: User,
  ): Promise<ChannelVideoStatus> {
    return this.channelVideoService.convert({
      allowedBrandIds: user.allowedBrandIds,
      assetId,
      credentialId,
      organizationId: user.organizationId,
      userId: user.userId,
    });
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/next-slot')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.findNextPostingSlot',
    summary: 'findNextPostingSlot',
  })
  async findNextPostingSlot(
    @Param('credentialId') credentialId: string,
    @Query() query: NextPostingSlotQueryDto,
    @CurrentUser() user: User,
  ) {
    return this.credentialPostingTimesService.findNextSlot(
      resolveTenantReadScope(user).organizationId,
      credentialId,
      query.after,
    );
  }

  @TenantReadPolicy('mutating')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/publishing-context')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.getPublishingContext',
    summary: 'getPublishingContext',
  })
  async getPublishingContext(
    @Param('credentialId') credentialId: string,
    @Query('surface') surface: string | undefined,
    @CurrentUser() user: User,
  ) {
    return this.accountPublishingContextService.resolve({
      brandId: user.brandId,
      credentialId,
      organizationId: user.organizationId,
      surface: toContentSurface(surface),
    });
  }

  @Post(':credentialId/account-health/assess')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.assessAccountHealth',
    summary: 'assessAccountHealth',
  })
  async assessAccountHealth(
    @Param('credentialId') credentialId: string,
    @Body() dto: AssessAccountHealthDto,
    @CurrentUser() user: User,
  ): Promise<AccountHealthSummary> {
    return this.accountHealthService.assessCredentialHealth({
      brandId: user.brandId,
      credentialId,
      organizationId: user.organizationId,
      request: dto,
    });
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get('mentions')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.getMentions',
    summary: 'getMentions',
  })
  getMentions(@CurrentUser() user: User) {
    return this.credentialPublishingOperationsService.getMentions(
      resolveTenantReadScope(user).organizationId,
    );
  }

  @TenantReadPolicy('selected')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/quota')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.getQuotaStatus',
    summary: 'getQuotaStatus',
  })
  getQuotaStatus(
    @Param('credentialId') credentialId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    return this.credentialPublishingOperationsService.getQuotaStatus(
      credentialId,
      resolveTenantReadScope(user).organizationId,
    );
  }

  @TenantReadPolicy('mutating')
  @RequiredScopes(...API_KEY_CONNECTED_ACCOUNT_READ_SCOPES)
  @Get(':credentialId/instagram/audio')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({
    operationId: 'CredentialsController.findAllInstagramAudio',
    summary: 'findAllInstagramAudio',
  })
  async findAllInstagramAudio(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('credentialId') credentialId: string,
    @Query() query: InstagramAudioQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tracks =
      await this.credentialPublishingOperationsService.listInstagramAudio(
        credentialId,
        user.organizationId,
        query.audioType,
        query.searchQuery,
      );

    return serializeCollection(request, CredentialInstagramAudioSerializer, {
      docs: tracks,
    });
  }
}
