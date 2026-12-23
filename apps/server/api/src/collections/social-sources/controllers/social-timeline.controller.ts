import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  RefreshSocialTimelineDto,
  SourcePostNativeActionDto,
} from '@api/collections/social-sources/dto/social-timeline.dto';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { BrandScopeQueryDto } from '@api/helpers/dto/brand-scope-query.dto';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { resolveRequiredBrandRequestContext } from '@api/helpers/utils/auth/auth.util';
import { SocialTimelineService } from '@api/services/social-timeline/social-timeline.service';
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
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Following')
@UseGuards(RolesGuard)
@Controller('social-timelines')
@OrganizationModule('discovery')
export class SocialTimelineController {
  constructor(private readonly timelines: SocialTimelineService) {}

  @Get()
  read(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BrandScopeQueryDto,
  ) {
    return this.timelines.read(resolveRequiredBrandRequestContext(user, query));
  }

  @Post('refresh')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  refresh(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BrandScopeQueryDto,
    @Body() body: RefreshSocialTimelineDto,
  ) {
    return this.timelines.refresh(
      resolveRequiredBrandRequestContext(user, query),
      body.credentialId,
    );
  }

  @Post('posts/:id/actions')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @HttpCode(HttpStatus.OK)
  act(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: BrandScopeQueryDto,
    @Param('id') id: string,
    @Body() body: SourcePostNativeActionDto,
  ) {
    return this.timelines.act(
      resolveRequiredBrandRequestContext(user, query),
      id,
      body,
    );
  }
}
