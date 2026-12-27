import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  QuoteStoryboardShotRendersDto,
  StartStoryboardShotRendersDto,
} from '@api/collections/content-runs/dto/storyboard-run.dto';
import { StoryboardShotQaService } from '@api/collections/content-runs/services/storyboard-shot-qa.service';
import { StoryboardShotRendersService } from '@api/collections/content-runs/services/storyboard-shot-renders.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import { StoryboardRunSerializer } from '@genfeedai/serializers';
import { Body, Controller, Param, Post, Req } from '@nestjs/common';

/** Draft and final video renders of a storyboard's shots (#9618). */
@AssignedBrandsOnly('content')
@Controller('brands/:brandId/storyboard-runs')
@OrganizationModule('storyboard')
export class StoryboardShotRendersController {
  constructor(
    private readonly renders: StoryboardShotRendersService,
    private readonly qa: StoryboardShotQaService,
  ) {}

  /** Prices a draft or final video render of approved shots (#9618). */
  @RateLimit(RateLimitPresets.quote)
  @Post(':runId/renders/quote')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  quoteRenders(
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteStoryboardShotRendersDto,
  ) {
    return this.renders.quote(user.organizationId, brandId, runId, body);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':runId/renders')
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async startRenders(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
    @Body() body: StartStoryboardShotRendersDto,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      await this.renders.start(
        user.organizationId,
        brandId,
        runId,
        user.userId,
        body,
      ),
    );
  }

  @Post(':runId/renders/reconcile')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async reconcileRenders(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return serializeSingle(
      request,
      StoryboardRunSerializer,
      // Finished finals are checked before they can be assembled (#9621).
      await this.renders
        .reconcile(user.organizationId, brandId, runId)
        .then(() => this.qa.check(user.organizationId, brandId, runId)),
    );
  }
}
