import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ConfirmedReplyCampaignDto,
  ReplyAudienceChoiceDto,
  SocialReplyCampaignCreateDto,
  SocialReplyCampaignQueryDto,
  SocialReplyCampaignRecipientQueryDto,
  SocialReplyCampaignStatusDto,
  SocialReplyCampaignUpdateDto,
} from '@api/collections/social-inbox/dto/social-reply-campaign.dto';
import type { SocialInboxScope } from '@api/collections/social-inbox/services/social-inbox.types';
import { SocialReplyCampaignService } from '@api/collections/social-inbox/services/social-reply-campaign.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { RolesDecorator } from '@api/helpers/decorators/roles/roles.decorator';
import { RefusePartnerKeys } from '@api/helpers/decorators/scopes/refuse-partner-keys.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type { ITenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.types';
import { API_KEY_POST_READ_SCOPES } from '@api/helpers/utils/auth/api-key-publishing-scope.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import {
  SocialReplyCampaignRecipientSerializer,
  SocialReplyCampaignSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

/**
 * Campaigns live on their own top-level path rather than under `/messages`:
 * that controller ends in a `GET :conversationId` catch-all, so a nested
 * `/messages/campaigns` route would be swallowed by it.
 */
@ApiTags('Messages')
@AutoSwagger()
@ApiBearerAuth()
@OrganizationModule('messages')
@Controller('message-campaigns')
@UseGuards(RolesGuard)
export class SocialReplyCampaignController {
  constructor(private readonly campaignService: SocialReplyCampaignService) {}

  @TenantReadPolicy('selected')
  @Get()
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @RefusePartnerKeys()
  @ApiOperation({ summary: 'List throttled inbox reply campaigns' })
  async list(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: SocialReplyCampaignQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const scope = this.buildScope(user, resolveTenantReadScope(user));
    const data = await this.campaignService.list(scope, query);
    return serializeCollection(request, SocialReplyCampaignSerializer, data);
  }

  @Post('audience')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({ summary: 'Preview the eligible reply campaign audience' })
  async previewAudience(
    @CurrentUser() user: User,
    @Body() body: ReplyAudienceChoiceDto,
  ) {
    return {
      data: await this.campaignService.previewAudience(
        this.audienceScope(user, body),
        body,
      ),
    };
  }

  @Post('confirmed')
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({ summary: 'Create a draft for the confirmed audience' })
  async createFromAudience(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: ConfirmedReplyCampaignDto,
  ): Promise<JsonApiSingleResponse> {
    const data = await this.campaignService.createFromAudience(
      this.audienceScope(user, body),
      body,
    );
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  @Post()
  @RequiredScopes(ApiKeyScope.POSTS_DRAFT)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({
    summary: 'Create a reply campaign and enroll its conversations',
  })
  async create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() body: SocialReplyCampaignCreateDto,
  ): Promise<JsonApiSingleResponse> {
    const scope = this.buildScope(user);
    const data = await this.campaignService.create(scope, body);
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  @TenantReadPolicy('selected')
  @Get(':campaignId')
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @RefusePartnerKeys()
  @ApiOperation({ summary: 'Inspect one reply campaign' })
  async get(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('campaignId') campaignId: string,
  ): Promise<JsonApiSingleResponse> {
    const scope = this.buildScope(user, resolveTenantReadScope(user));
    const data = await this.campaignService.get(scope, campaignId);
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  @TenantReadPolicy('selected')
  @Get(':campaignId/recipients')
  @RequiredScopes(...API_KEY_POST_READ_SCOPES)
  @RefusePartnerKeys()
  @ApiOperation({ summary: 'List a campaign’s recipients in drain order' })
  async listRecipients(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('campaignId') campaignId: string,
    @Query() query: SocialReplyCampaignRecipientQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const scope = this.buildScope(user, resolveTenantReadScope(user));
    const data = await this.campaignService.listRecipients(
      scope,
      campaignId,
      query,
    );
    return serializeCollection(
      request,
      SocialReplyCampaignRecipientSerializer,
      data,
    );
  }

  @Patch(':campaignId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR)
  @ApiOperation({ summary: 'Update a campaign’s copy or rate limits' })
  async patch(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('campaignId') campaignId: string,
    @Body() body: SocialReplyCampaignUpdateDto,
  ): Promise<JsonApiSingleResponse> {
    const scope = this.buildScope(user);
    const data = await this.campaignService.patch(scope, campaignId, body);
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  @Patch(':campaignId/status')
  @OrganizationModule('messages', 'write', {
    field: 'transition',
    values: ['pause', 'cancel'],
  })
  @RequiredScopes(ApiKeyScope.POSTS_PUBLISH)
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @ApiOperation({ summary: 'Start, pause, resume, or cancel a campaign' })
  async transition(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('campaignId') campaignId: string,
    @Body() body: SocialReplyCampaignStatusDto,
  ): Promise<JsonApiSingleResponse> {
    const scope = this.buildScope(user);
    const data = await this.campaignService.transition(
      scope,
      campaignId,
      body.transition,
    );
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  @Delete(':campaignId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('messages', 'cancel')
  @RolesDecorator(MemberRole.OWNER, MemberRole.ADMIN)
  @ApiOperation({ summary: 'Cancel and soft-delete a reply campaign' })
  async remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('campaignId') campaignId: string,
  ): Promise<JsonApiSingleResponse> {
    const scope = this.buildScope(user);
    const data = await this.campaignService.remove(scope, campaignId);
    return serializeSingle(request, SocialReplyCampaignSerializer, data);
  }

  private audienceScope(user: User, { brandId }: ReplyAudienceChoiceDto) {
    const scope = this.buildScope(user);
    if (
      brandId &&
      user.allowedBrandIds &&
      !user.allowedBrandIds.includes(brandId)
    ) {
      throw new ForbiddenException('Brand access denied');
    }
    return { ...scope, brandId, allowedBrandIds: user.allowedBrandIds };
  }

  private buildScope(
    user: User,
    readScope?: ITenantReadScope,
  ): SocialInboxScope {
    if (!user.organizationId) {
      throw new UnauthorizedException(
        'Invalid organization context. Please sign in again.',
      );
    }

    return {
      brandId: readScope ? readScope.brandId : user.brandId,
      organizationId: readScope
        ? readScope.organizationId
        : user.organizationId,
      userId: user.userId ?? user.id,
    };
  }
}
