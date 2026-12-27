import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AddCampaignTargetsDto } from '@api/collections/outreach-campaigns/dto/add-campaign-targets.dto';
import {
  DiscoverCampaignTargetsDto,
  ParseCampaignTargetUrlDto,
} from '@api/collections/outreach-campaigns/dto/campaign-target-bodies.dto';
import { CampaignTargetsQueryDto } from '@api/collections/outreach-campaigns/dto/campaign-targets-query.dto';
import {
  type CampaignTargetsPage,
  OutreachCampaignTargetOperationsService,
} from '@api/collections/outreach-campaigns/services/outreach-campaign-target-operations.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import type {
  CampaignPlatform,
  CampaignTargetType,
} from '@genfeedai/contracts';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';

@ApiTags('OutreachCampaigns')
@AutoSwagger()
@OrganizationModule('messages')
@Controller('outreach-campaigns')
export class OutreachCampaignTargetsController {
  constructor(
    private readonly targetOperationsService: OutreachCampaignTargetOperationsService,
  ) {}

  @AssignedBrandsOnly('content')
  @Post(':id/targets')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'OutreachCampaignsController.addTargets',
    summary: 'Add targets to a campaign',
  })
  @ApiResponse({ description: 'Targets added successfully', status: 200 })
  addTargets(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: AddCampaignTargetsDto,
  ): Promise<{ added: number; skipped: number }> {
    return this.targetOperationsService.addTargets(id, user, body);
  }

  @WithoutBrandLimit('no-record')
  @AnyMemberWrite()
  @Post('parse-url')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'OutreachCampaignsController.parseUrlEndpoint',
    summary: 'Parse a URL and return metadata',
  })
  @ApiResponse({ description: 'URL parsed successfully', status: 200 })
  parseUrlEndpoint(@Body() body: ParseCampaignTargetUrlDto): {
    externalId?: string;
    platform?: CampaignPlatform;
    targetType?: CampaignTargetType;
    valid: boolean;
  } {
    return this.targetOperationsService.parseUrl(body.url);
  }

  @TenantReadPolicy('selected')
  @AssignedBrandsOnly('content')
  @Get(':id/targets')
  @ApiOperation({
    operationId: 'OutreachCampaignsController.getTargets',
    summary: 'Get targets for a campaign',
  })
  @ApiResponse({ description: 'Returns campaign targets', status: 200 })
  getTargets(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Query() query: CampaignTargetsQueryDto,
  ): Promise<CampaignTargetsPage> {
    return this.targetOperationsService.getTargets(
      id,
      user,
      query,
      resolveTenantReadScope(user),
    );
  }

  @AssignedBrandsOnly('content')
  @Post(':id/targets/discover')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'OutreachCampaignsController.discoverTargets',
    summary: 'Discover targets using AI-powered search',
  })
  @ApiResponse({ description: 'Targets discovered and added', status: 200 })
  discoverTargets(
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: DiscoverCampaignTargetsDto,
  ): Promise<{ added: number; discovered: number; targets: unknown[] }> {
    return this.targetOperationsService.discoverTargets(id, user, body);
  }

  @AnyMemberWrite()
  @AssignedBrandsOnly('content')
  @Post(':id/targets/:targetId/preview')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'OutreachCampaignsController.previewReply',
    summary: 'Preview AI-generated reply for a target',
  })
  @ApiResponse({ description: 'Reply preview generated', status: 200 })
  previewReply(
    @Param('id') id: string,
    @Param('targetId') targetId: string,
    @CurrentUser() user: User,
  ): Promise<{ replyText: string; target: unknown }> {
    return this.targetOperationsService.previewReply(id, targetId, user);
  }
}
