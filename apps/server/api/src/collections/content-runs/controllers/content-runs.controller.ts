import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  CreateBrandRemixRunDto,
  PreparePausedMetaCampaignDraftDto,
  ReviseBrandRemixRunDto,
  StartBrandRemixRunDto,
  SubmitBrandRemixRunForReviewDto,
} from '@api/collections/content-runs/dto/brand-remix-run.dto';
import {
  AttachBrandRemixAnalysisSourceDto,
  ControlBrandRemixScenesDto,
  ExecuteBrandRemixScenesDto,
  QuoteBrandRemixScenesDto,
} from '@api/collections/content-runs/dto/brand-remix-scene.dto';
import { CreateContentRunBriefDto } from '@api/collections/content-runs/dto/create-content-run-brief.dto';
import { BrandRemixRunsService } from '@api/collections/content-runs/services/brand-remix-runs.service';
import { BrandRemixSceneService } from '@api/collections/content-runs/services/brand-remix-scene.service';
import { ContentRunRecommendationsService } from '@api/collections/content-runs/services/content-run-recommendations.service';
import { ContentRunsService } from '@api/collections/content-runs/services/content-runs.service';
import {
  serializeVisibleContentRun,
  serializeVisibleContentRuns,
} from '@api/collections/content-runs/utils/hidden-youtube-content-run.util';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  resolvePageWindow,
  SearchPaginationQueryDto,
} from '@api/helpers/dto/pagination-query.dto';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { serializeCollection } from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import {
  ActivitySource,
  ApiKeyScope,
  ContentRunStatus,
} from '@genfeedai/contracts';
import { BrandRemixRunSummarySerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';

@UseInterceptors(RunCreditsInterceptor)
@Controller()
@OrganizationModule('playground')
export class ContentRunsController {
  constructor(
    private readonly contentRunsService: ContentRunsService,
    private readonly recommendationsService: ContentRunRecommendationsService,
    private readonly brandRemixScenes: BrandRemixSceneService,
    private readonly brandRemixRunsService: BrandRemixRunsService,
  ) {}

  @Patch('content-runs/:id/remix/scenes/source')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async attachSceneSource(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: AttachBrandRemixAnalysisSourceDto,
  ) {
    return serializeVisibleContentRun(
      req,
      await this.brandRemixScenes.attachSource(
        user.organizationId,
        id,
        user,
        body,
      ),
    );
  }
  @RateLimit(RateLimitPresets.quote)
  @Post('content-runs/:id/remix/scenes/quote')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async quoteScenes(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: QuoteBrandRemixScenesDto,
  ) {
    return serializeVisibleContentRun(
      req,
      await this.brandRemixScenes.quote(user.organizationId, id, user, body),
    );
  }
  @RateLimit(RateLimitPresets.generationStart)
  @Post('content-runs/:id/remix/scenes/execute')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(CreditsGuard)
  @DeferCreditsUntilModelResolution()
  async executeScenes(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: ExecuteBrandRemixScenesDto,
  ) {
    return serializeVisibleContentRun(
      req,
      await this.brandRemixScenes.execute(
        user.organizationId,
        id,
        user,
        req,
        body,
      ),
    );
  }
  @OrganizationModule('playground', 'cancel')
  @Post('content-runs/:id/remix/scenes/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async cancelScenes(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: ControlBrandRemixScenesDto,
  ) {
    return serializeVisibleContentRun(
      req,
      await this.brandRemixScenes.cancel(user.organizationId, id, body),
    );
  }
  @Post('content-runs/:id/remix/scenes/resume')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @UseGuards(CreditsGuard)
  @DeferCreditsUntilModelResolution()
  async resumeScenes(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: ControlBrandRemixScenesDto,
  ) {
    return serializeVisibleContentRun(
      req,
      await this.brandRemixScenes.resume(user.organizationId, id, user, body),
    );
  }

  @TenantReadPolicy('selected')
  @Get('brands/:brandId/content-runs')
  @ApiKeyReadAccess()
  @ApiQuery({
    enum: ContentRunStatus,
    enumName: 'ContentRunStatus',
    name: 'status',
    required: false,
  })
  async listBrandRuns(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Query('skillSlug') skillSlug?: string,
    @Query('status') status?: ContentRunStatus,
    @Query() pagination?: SearchPaginationQueryDto,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;

    const result = await this.contentRunsService.listByBrand(
      organization,
      brandId,
      skillSlug,
      status,
      resolvePageWindow(pagination),
      pagination?.search,
    );

    return serializeVisibleContentRuns(req, result);
  }

  @Get('brands/:brandId/content-runs/remixes')
  @ApiKeyReadAccess()
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'search', required: false, type: String })
  async listBrandRemixRuns(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Query() query: Record<string, string>,
  ) {
    const docs = await this.brandRemixRunsService.list(
      user.organizationId,
      brandId,
      query,
    );
    return serializeCollection(req, BrandRemixRunSummarySerializer, { docs });
  }

  @Post('brands/:brandId/content-runs/briefs')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async createBriefRun(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Body() body: CreateContentRunBriefDto,
  ) {
    const organization = user.organizationId;

    const data = await this.contentRunsService.createBriefRun(
      organization,
      brandId,
      body,
    );

    return serializeVisibleContentRun(req, data);
  }

  @Post('brands/:brandId/content-runs/remixes')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async createBrandRemixRun(
    @Req() req: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Body() body: CreateBrandRemixRunDto,
  ) {
    const data = await this.brandRemixRunsService.create(
      user.organizationId,
      brandId,
      body,
      user.userId,
    );
    return serializeVisibleContentRun(req, data);
  }

  @TenantReadPolicy('selected')
  @Get('content-runs/:id')
  @ApiKeyReadAccess()
  async getRun(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const organization = resolveTenantReadScope(user).organizationId;

    const data = await this.contentRunsService.getRunById(organization, id);

    return serializeVisibleContentRun(req, data);
  }

  @TenantReadPolicy('mutating')
  @Get('content-runs/:id/remix')
  @ApiKeyReadAccess()
  async getBrandRemixRun(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const data = await this.brandRemixRunsService.get(user.organizationId, id);
    return serializeVisibleContentRun(req, data);
  }

  @Patch('content-runs/:id/remix')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async reviseBrandRemixRun(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: ReviseBrandRemixRunDto,
  ) {
    const data = await this.brandRemixRunsService.revise(
      user.organizationId,
      id,
      body,
    );
    return serializeVisibleContentRun(req, data);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post('content-runs/:id/remix/start')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Credits({
    description: 'Brand remix generation',
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  async startBrandRemixRun(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: StartBrandRemixRunDto,
  ) {
    const data = await this.brandRemixRunsService.start(
      user.organizationId,
      id,
      user,
      req,
      body,
    );
    return serializeVisibleContentRun(req, data);
  }

  @Post('content-runs/:id/remix/review')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async submitBrandRemixRunForReview(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: SubmitBrandRemixRunForReviewDto,
  ) {
    const data = await this.brandRemixRunsService.submitForReview(
      user.organizationId,
      id,
      user.userId ?? user.id,
      body,
    );
    return serializeVisibleContentRun(req, data);
  }

  @OrganizationModule('publishing')
  @Post('content-runs/:id/remix/paid-draft')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async preparePausedMetaCampaignDraft(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: PreparePausedMetaCampaignDraftDto,
  ) {
    const data = await this.brandRemixRunsService.preparePausedMetaDraft(
      user.organizationId,
      id,
      user.userId ?? user.id,
      body,
    );
    return serializeVisibleContentRun(req, data);
  }

  @Post('content-runs/:id/recommendations')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async analyzeRunRecommendations(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;

    const result = await this.recommendationsService.analyzeRun(
      organization,
      id,
    );

    return serializeVisibleContentRun(req, result.updatedRun);
  }

  @Post('content-runs/:id/remix-pack')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async createRemixPack(
    @Req() req: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;

    const data = await this.contentRunsService.createRemixPack(
      organization,
      id,
    );

    return serializeVisibleContentRun(req, data);
  }
}
