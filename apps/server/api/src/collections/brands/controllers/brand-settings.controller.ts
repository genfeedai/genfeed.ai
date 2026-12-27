import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  assertBrandHandleAvailable,
  verifyBrandAccess,
} from '@api/collections/brands/controllers/brand-access.helpers';
import { UpdateBrandSettingsDto } from '@api/collections/brands/dto/update-brand-settings.dto';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { DefaultModelFieldsService } from '@api/collections/models/services/default-model-fields.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import {
  RolesGuard,
  type RolesGuardRequest,
} from '@api/helpers/guards/roles/roles.guard';
import { assertOwnerOrAdminWithSettingsGrant } from '@api/helpers/utils/auth/api-key-settings-grant.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { serializeSingle } from '@api/helpers/utils/response/response.util';
import { ApiKeyScope } from '@genfeedai/contracts';
import { BrandSerializer } from '@genfeedai/serializers';
import { Body, Controller, Delete, Param, Patch, Req } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Brand settings for an MCP connection that carries `brand-settings:write`
 * (also open to the scopes the same changes already needed). The owner or admin
 * check reads the live membership; the brand must be visible to the caller
 * (organization, brand limit and brand assignment) before anything is read
 * or changed. These routes take no organization from the body.
 */
@AutoSwagger()
@AssignedBrandsOnly('content')
@Controller('brands/:id/settings')
export class BrandSettingsController {
  constructor(
    private readonly brandsService: BrandsService,
    private readonly roles: RolesGuard,
    private readonly defaultModelFields: DefaultModelFieldsService,
  ) {}

  @Patch()
  @RequiredScopes(
    ApiKeyScope.BRANDS_WRITE,
    ApiKeyScope.BRAND_SETTINGS_WRITE,
    ApiKeyScope.ADMIN,
  )
  async update(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') brandId: string,
    @Body() dto: UpdateBrandSettingsDto,
  ) {
    await assertOwnerOrAdminWithSettingsGrant(
      this.roles,
      request,
      ApiKeyScope.BRAND_SETTINGS_WRITE,
    );
    const stored = await verifyBrandAccess(this.brandsService, brandId, user);
    await assertBrandHandleAvailable(this.brandsService, {
      brandId,
      isSuperAdmin: getIsSuperAdmin(user, request),
      slug: dto.slug,
      user,
    });
    await this.defaultModelFields.validate({
      changes: dto,
      organizationId: stored.organizationId,
      stored,
    });
    const brand = await this.brandsService.patch(brandId, { ...dto });
    return serializeSingle(request, BrandSerializer, brand);
  }

  /** Soft delete; the last brand of an organization is refused by the service. */
  @Delete()
  @RequiredScopes(
    ApiKeyScope.BRANDS_WRITE,
    ApiKeyScope.BRAND_SETTINGS_WRITE,
    ApiKeyScope.ADMIN,
  )
  async remove(
    @Req() request: Request & RolesGuardRequest,
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') brandId: string,
  ) {
    await assertOwnerOrAdminWithSettingsGrant(
      this.roles,
      request,
      ApiKeyScope.BRAND_SETTINGS_WRITE,
    );
    const brand = await verifyBrandAccess(this.brandsService, brandId, user);
    const removed = await this.brandsService.removeInOrganization(
      brand.organizationId,
      brandId,
    );
    return serializeSingle(request, BrandSerializer, removed);
  }
}
