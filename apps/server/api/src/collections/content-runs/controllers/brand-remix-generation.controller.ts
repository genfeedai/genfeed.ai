import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ExecuteBrandRemixGenerationDto,
  QuoteBrandRemixGenerationDto,
} from '@api/collections/content-runs/dto/brand-remix-generation.dto';
import { BrandRemixGenerationService } from '@api/collections/content-runs/services/brand-remix-generation.service';
import { serializeVisibleContentRun } from '@api/collections/content-runs/utils/hidden-youtube-content-run.util';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { RunCreditsInterceptor } from '@api/helpers/interceptors/run-credits/run-credits.interceptor';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ActivitySource, ApiKeyScope } from '@genfeedai/contracts';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

@UseInterceptors(RunCreditsInterceptor)
@AssignedBrandsOnly('content')
@Controller()
@OrganizationModule('playground')
export class BrandRemixGenerationController {
  constructor(private readonly generation: BrandRemixGenerationService) {}

  @RateLimit(RateLimitPresets.quote)
  @Post('content-runs/:id/remix/generation/quote')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async quote(
    @Req() request: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: QuoteBrandRemixGenerationDto,
  ) {
    return serializeVisibleContentRun(
      request,
      await this.generation.quote(user.organizationId, id, user, body),
    );
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post('content-runs/:id/remix/generation/execute')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @Credits({
    description: 'Brand remix generation',
    source: ActivitySource.SCRIPT,
  })
  @DeferCreditsUntilModelResolution()
  @UseGuards(CreditsGuard)
  @UseInterceptors(CreditsInterceptor)
  async execute(
    @Req() request: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: ExecuteBrandRemixGenerationDto,
  ) {
    return serializeVisibleContentRun(
      request,
      await this.generation.execute(
        user.organizationId,
        id,
        user,
        request,
        body,
      ),
    );
  }
}
