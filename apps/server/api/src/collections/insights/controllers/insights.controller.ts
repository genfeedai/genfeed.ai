import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { GetForecastDto } from '@api/collections/insights/dto/forecast.dto';
import { PredictViralDto } from '@api/collections/insights/dto/predict-viral.dto';
import { UpdateInsightDto } from '@api/collections/insights/dto/update-insight.dto';
import { InsightsService } from '@api/collections/insights/services/insights.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { finalizeDeferredTextCredits } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import {
  assertOrganizationCreditsAvailable,
  getDefaultTextMinimumCredits,
} from '@api/helpers/utils/credits/organization-credits-gate.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { ActivitySource, ApiKeyScope } from '@genfeedai/contracts';
import { InsightSerializer } from '@genfeedai/serializers';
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
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@AutoSwagger()
@ApiTags('Insights')
@OrganizationModule('analytics')
@Controller('insights')
@UseInterceptors(CreditsInterceptor)
export class InsightsController {
  constructor(
    private readonly insightsService: InsightsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly modelsService: ModelsService,
  ) {}

  /**
   * Get trend forecasts
   */
  @AnyMemberWrite()
  @AssignedBrandsOnly()
  @Post('forecast')
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getForecast(@Body() dto: GetForecastDto, @CurrentUser() user: User) {
    const organization = user.organizationId;
    return await this.insightsService.getForecast(dto, organization);
  }

  /**
   * Get AI insights. Read-only: generation happens on a queued, per-org job.
   */
  @TenantReadPolicy('mutating')
  @AssignedBrandsOnly()
  @Get()

  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getInsights(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('limit') limit?: string,
  ) {
    const organization = user.organizationId;
    const parsedLimit = limit ? parseInt(limit, 10) : 5;
    const docs = await this.insightsService.getInsights(
      organization,
      parsedLimit,
    );
    await this.insightsService.enqueueInsightGenerationIfNeeded(
      organization,
      parsedLimit,
    );
    return serializeCollection(req, InsightSerializer, { docs });
  }

  /**
   * Predict viral potential
   */
  @Post('viral')
  @RequiredScopes(ApiKeyScope.ANALYTICS_READ, ApiKeyScope.ADMIN)
  @UseGuards(CreditsGuard)
  @Credits({
    description: 'Viral prediction (text model)',
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async predictViral(
    @Req() req: Request,
    @Body() dto: PredictViralDto,
    @CurrentUser() user: User,
  ) {
    const organization = user.organizationId;
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      organization,
      await getDefaultTextMinimumCredits(this.modelsService),
    );
    let billedCredits = 0;
    const result = await this.insightsService.predictViral(
      dto,
      organization,
      (amount) => {
        billedCredits += amount;
      },
    );
    finalizeDeferredTextCredits(req, billedCredits);
    return result;
  }

  /**
   * Get content gaps
   */
  @TenantReadPolicy('mutating')
  @AssignedBrandsOnly()
  @Get('gaps')
  @OrganizationModule('analytics', 'write')
  @UseGuards(CreditsGuard)
  @Credits({
    description: 'Content gap analysis (text model)',
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getContentGaps(@Req() req: Request, @CurrentUser() user: User) {
    const organization = user.organizationId;
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      organization,
      await getDefaultTextMinimumCredits(this.modelsService),
    );
    let billedCredits = 0;
    const result = await this.insightsService.getContentGaps(
      organization,
      (amount) => {
        billedCredits += amount;
      },
    );
    finalizeDeferredTextCredits(req, billedCredits);
    return result;
  }

  /**
   * Get best posting times
   */
  @TenantReadPolicy('mutating')
  @AssignedBrandsOnly()
  @Get('times')
  @OrganizationModule('analytics', 'write')
  @UseGuards(CreditsGuard)
  @Credits({
    description: 'Best posting times insight (text model)',
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getBestTimes(
    @Req() req: Request,
    @CurrentUser() user: User,
    @Query('platform') platform?: string,
    @Query('timezone') timezone?: string,
  ) {
    const organization = user.organizationId;
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      organization,
      await getDefaultTextMinimumCredits(this.modelsService),
    );
    let billedCredits = 0;
    const result = await this.insightsService.getBestTimes(
      platform || 'instagram',
      timezone || 'UTC',
      organization,
      (amount) => {
        billedCredits += amount;
      },
    );
    finalizeDeferredTextCredits(req, billedCredits);
    return result;
  }

  /**
   * Get growth prediction
   */
  @AssignedBrandsOnly()
  @Get('growth')
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async getGrowthPrediction(
    @CurrentUser() user: User,
    @Query('platform') platform?: string,
  ) {
    const organization = user.organizationId;
    return await this.insightsService.getGrowthPrediction(
      platform || 'instagram',
      organization,
    );
  }

  /**
   * Update an insight's read/dismissed flags.
   */
  @AssignedBrandsOnly()
  @Patch(':insightId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async updateInsight(
    @Req() req: Request,
    @Param('insightId') insightId: string,
    @CurrentUser() user: User,
    @Body() dto: UpdateInsightDto,
  ) {
    const organization = user.organizationId;
    const data = await this.insightsService.update(
      insightId,
      organization,
      dto,
    );
    return serializeSingle(req, InsightSerializer, data);
  }
}
