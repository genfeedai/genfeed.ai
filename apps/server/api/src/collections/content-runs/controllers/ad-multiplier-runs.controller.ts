import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  KeepAdMultiplierVersionDto,
  QuoteAdMultiplierDto,
  RetryAdMultiplierVersionDto,
  StartAdMultiplierDto,
} from '@api/collections/content-runs/dto/ad-multiplier-run.dto';
import { AdMultiplierRunsQueryDto } from '@api/collections/content-runs/dto/ad-multiplier-runs-query.dto';
import { AdMultiplierRunsService } from '@api/collections/content-runs/services/ad-multiplier-runs.service';
import type { RequestWithContext as Request } from '@api/common/middleware/request-context.middleware';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import {
  AnyMemberWrite,
  RolesDecorator,
} from '@api/helpers/decorators/roles/roles.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { OrganizationBrandGuard } from '@api/helpers/guards/organization-brand/organization-brand.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { API_KEY_CONTENT_GENERATION_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { AdMultiplierRunSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';

const MAKER_ROLES = [
  MemberRole.OWNER,
  MemberRole.ADMIN,
  MemberRole.CREATOR,
  MemberRole.USER,
];

/** Versions of one ad or video: avatars x languages (#7928). */
@Controller('brands/:brandId/ad-multiplier-runs')
@OrganizationModule('playground')
@UseGuards(RolesGuard, OrganizationBrandGuard)
export class AdMultiplierRunsController {
  constructor(private readonly runs: AdMultiplierRunsService) {}

  @RateLimit(RateLimitPresets.quote)
  @Post('quote')
  @AnyMemberWrite()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  quote(
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Body() body: QuoteAdMultiplierDto,
  ) {
    return this.runs.quote(user.organizationId, brandId, body);
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post()
  @RolesDecorator(...MAKER_ROLES)
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async start(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Body() body: StartAdMultiplierDto,
  ) {
    return serializeSingle(
      request,
      AdMultiplierRunSerializer,
      await this.runs.start(user.organizationId, brandId, user.userId, body),
    );
  }

  @Get()
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async list(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @CurrentUser() user: User,
    @Query() query: AdMultiplierRunsQueryDto,
  ) {
    return serializeCollection(request, AdMultiplierRunSerializer, {
      docs: await this.runs.list(user.organizationId, brandId, query),
    });
  }

  @Get('accounts')
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  accounts(@CurrentUser() user: User) {
    return this.runs.readAccounts(user.organizationId);
  }

  /** Records what finished since the last look; the page polls it. */
  @Post(':runId/reconcile')
  @RolesDecorator(...MAKER_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async reconcile(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @CurrentUser() user: User,
  ) {
    return serializeSingle(
      request,
      AdMultiplierRunSerializer,
      await this.runs.advance(user.organizationId, brandId, runId),
    );
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post(':runId/versions/:versionId/retry')
  @RolesDecorator(...MAKER_ROLES)
  @RequiredScopes(ApiKeyScope.VIDEOS_CREATE)
  async retry(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: User,
    @Body() body: RetryAdMultiplierVersionDto,
  ) {
    return serializeSingle(
      request,
      AdMultiplierRunSerializer,
      await this.runs.retry(
        user.organizationId,
        brandId,
        runId,
        versionId,
        user.userId,
        body,
      ),
    );
  }

  @Post(':runId/versions/:versionId/keep')
  @RolesDecorator(...MAKER_ROLES)
  @RequiredScopes(...API_KEY_CONTENT_GENERATION_SCOPES)
  async keep(
    @Req() request: Request,
    @Param('brandId') brandId: string,
    @Param('runId') runId: string,
    @Param('versionId') versionId: string,
    @CurrentUser() user: User,
    @Body() body: KeepAdMultiplierVersionDto,
  ) {
    return serializeSingle(
      request,
      AdMultiplierRunSerializer,
      await this.runs.keep(
        user.organizationId,
        brandId,
        runId,
        versionId,
        body,
      ),
    );
  }
}
