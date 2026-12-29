import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { RenderRemotionCompositionDto } from '@api/collections/editor-projects/dto/render-remotion-composition.dto';
import { RemotionCompositionsService } from '@api/collections/editor-projects/services/remotion-compositions.service';
import { OrganizationModule } from '@api/common/organization-modules/organization-module.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import {
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import {
  RateLimit,
  RateLimitPresets,
} from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { ApiKeyScope } from '@genfeedai/contracts';
import {
  RemotionCompositionSerializer,
  RemotionRenderSerializer,
} from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@ApiTags('remotion-compositions')
@ApiBearerAuth()
@OrganizationModule('editor')
@Controller('remotion-compositions')
@UseGuards(RolesGuard)
export class RemotionCompositionsController {
  constructor(private readonly compositions: RemotionCompositionsService) {}

  @WithoutBrandLimit('shared-catalog')
  @Get()
  @ApiKeyReadAccess()
  catalog(@Req() request: Request) {
    return serializeCollection(request, RemotionCompositionSerializer, {
      docs: this.compositions.catalog(),
    });
  }

  @RateLimit(RateLimitPresets.generationStart)
  @Post('render')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async render(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Body() input: RenderRemotionCompositionDto,
  ) {
    return serializeSingle(
      request,
      RemotionRenderSerializer,
      await this.compositions.render(user, input),
    );
  }

  @TenantReadPolicy('owner')
  @Get(':id')
  @ApiKeyReadAccess()
  async status(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return serializeSingle(
      request,
      RemotionRenderSerializer,
      await this.compositions.status(user, id),
    );
  }

  @Post(':id/cancel')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @OrganizationModule('editor', 'read')
  async cancel(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return serializeSingle(
      request,
      RemotionRenderSerializer,
      await this.compositions.cancel(user, id),
    );
  }

  @Post(':id/retry')
  @RequiredScopes(ApiKeyScope.ADMIN)
  async retry(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return serializeSingle(
      request,
      RemotionRenderSerializer,
      await this.compositions.retry(user, id),
    );
  }
}
