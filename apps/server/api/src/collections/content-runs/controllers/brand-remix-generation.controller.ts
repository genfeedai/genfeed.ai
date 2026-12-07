import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  ExecuteBrandRemixGenerationDto,
  QuoteBrandRemixGenerationDto,
} from '@api/collections/content-runs/dto/brand-remix-generation.dto';
import { BrandRemixGenerationService } from '@api/collections/content-runs/services/brand-remix-generation.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  Credits,
  DeferCreditsUntilModelResolution,
} from '@api/helpers/decorators/credits/credits.decorator';
import { AnyMemberWrite } from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ActivitySource, ApiKeyScope } from '@genfeedai/contracts';
import { ContentRunSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Param,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

@Controller()
@OrganizationModule('playground')
export class BrandRemixGenerationController {
  constructor(private readonly generation: BrandRemixGenerationService) {}

  @AnyMemberWrite()
  @RateLimit(RateLimitPresets.quote)
  @Post('content-runs/:id/remix/generation/quote')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async quote(
    @Req() request: Request,
    @Param('id') id: string,
    @CurrentUser() user: User,
    @Body() body: QuoteBrandRemixGenerationDto,
  ) {
    return serializeSingle(
      request,
      ContentRunSerializer,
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
    return serializeSingle(
      request,
      ContentRunSerializer,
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
