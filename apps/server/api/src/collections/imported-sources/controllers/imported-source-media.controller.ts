import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  RetryImportedSourceMediaDto,
  StartImportedSourceMediaDto,
} from '@api/collections/imported-sources/dto/imported-source-media.dto';
import { ImportedSourceMediaService } from '@api/collections/imported-sources/services/imported-source-media.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { API_KEY_BRAND_EDIT_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ImportedSourceMediaSerializer } from '@genfeedai/serializers';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
@AssignedBrandsOnly('content')
@Controller('brands/:brandId/imported-sources/:id/media')
@UseGuards(RolesGuard)
export class ImportedSourceMediaController {
  constructor(private readonly media: ImportedSourceMediaService) {}
  @Post()
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(200)
  async start(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Param('id') id: string,
    @Body() body: StartImportedSourceMediaDto,
  ) {
    return serializeSingle(
      request,
      ImportedSourceMediaSerializer,
      await this.media.start(user, brandId, id, body),
    );
  }
  @TenantReadPolicy('mutating')
  @Get()
  @HttpCode(200)
  async observe(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Param('id') id: string,
  ) {
    return serializeSingle(
      request,
      ImportedSourceMediaSerializer,
      await this.media.observe(user, brandId, id),
    );
  }
  @Post('retry')
  @RequiredScopes(...API_KEY_BRAND_EDIT_SCOPES)
  @HttpCode(200)
  async retry(
    @Req() request: Request,
    @CurrentUser() user: AuthenticatedUser,
    @Param('brandId') brandId: string,
    @Param('id') id: string,
    @Body() body: RetryImportedSourceMediaDto,
  ) {
    return serializeSingle(
      request,
      ImportedSourceMediaSerializer,
      await this.media.retry(user, brandId, id, body),
    );
  }
}
