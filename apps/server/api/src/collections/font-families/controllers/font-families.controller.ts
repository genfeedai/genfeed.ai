import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { ELEMENT_SORT_FIELDS } from '@api/collections/elements/shared/build-element-find-all-pipeline.util';
import { canModifyOrganizationElement } from '@api/collections/elements/shared/can-modify-organization-element.util';
import { CreateFontFamilyDto } from '@api/collections/font-families/dto/create-font-family.dto';
import { FontFamiliesQueryDto } from '@api/collections/font-families/dto/font-families-query.dto';
import { UpdateFontFamilyDto } from '@api/collections/font-families/dto/update-font-family.dto';
import { type FontFamilyDocument } from '@api/collections/font-families/schemas/font-family.schema';
import { FontFamiliesService } from '@api/collections/font-families/services/font-families.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { ApiKeyReadAccess } from '@api/helpers/decorators/scopes/api-key-read-access.decorator';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { WithoutBrandLimit } from '@api/helpers/decorators/scopes/without-brand-limit.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { buildSearchWhere } from '@api/helpers/utils/search-where/search-where.util';
import { handleStableAllowedQuerySort } from '@api/helpers/utils/sort/sort.util';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { ApiKeyScope } from '@genfeedai/contracts';
import { FontFamilySerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

@WithoutBrandLimit('shared-catalog')
@ApiTags('font-families')
@Controller('font-families')
@ApiBearerAuth()
@AutoSwagger()
@UseGuards(RolesGuard)
@InheritedRouteAccess({
  patch: RequiredScopes(ApiKeyScope.ADMIN),
})
export class FontFamiliesController extends BaseCRUDController<
  FontFamilyDocument,
  CreateFontFamilyDto,
  UpdateFontFamilyDto,
  FontFamiliesQueryDto
> {
  constructor(
    public readonly fontFamiliesService: FontFamiliesService,
    public readonly loggerService: LoggerService,
  ) {
    super(
      loggerService,
      fontFamiliesService,
      FontFamilySerializer,
      'FontFamily',
    );
  }

  @TenantReadPolicy('selected')
  @Get()
  @ApiKeyReadAccess()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  override findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: FontFamiliesQueryDto,
  ) {
    return super.findAll(request, user, query);
  }

  @Get(':fontFamilyId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  findOne(
    @Req() request: Request,
    @CurrentUser() _user: User,
    @Param('fontFamilyId') fontFamilyId: string,
  ) {
    // Superadmin-only: font families include platform rows (no organization).
    return crossOrgUnsafe(
      async () => await super.findOne(request, _user, fontFamilyId),
    );
  }

  @Post()
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  create(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Body() createDto: CreateFontFamilyDto,
  ) {
    return super.create(request, user, createDto);
  }

  @Patch(':fontFamilyId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  update(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('fontFamilyId') fontFamilyId: string,
    @Body() updateDto: UpdateFontFamilyDto,
  ) {
    // Superadmin-only: font families include platform rows (no organization).
    return crossOrgUnsafe(
      async () => await super.patch(request, user, fontFamilyId, updateDto),
    );
  }

  @Delete(':fontFamilyId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @SetMetadata('roles', ['superadmin'])
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  remove(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Param('fontFamilyId') fontFamilyId: string,
  ) {
    // Superadmin-only: font families include platform rows (no organization).
    return crossOrgUnsafe(
      async () => await super.remove(request, user, fontFamilyId),
    );
  }

  /**
   * Font families are global/org-owned assets with no user FK — ownership
   * resolves like other organization elements (superadmin or org match).
   */
  public override canUserModifyEntity(
    user: User,
    entity: FontFamilyDocument,
  ): boolean {
    return canModifyOrganizationElement(user, entity);
  }

  /**
   * Override the base pipeline to load font families
   * Load items with: (no org) OR (user's org)
   */
  public buildFindAllQuery(user: User, query: FontFamiliesQueryDto) {
    const readScope = resolveTenantReadScope(user);
    // Build OR conditions: global items OR user's org items
    const orConditions: Record<string, unknown>[] = [{ organizationId: null }];

    if (readScope.organizationId) {
      orConditions.push({
        organizationId: readScope.organizationId,
      });
    }

    return {
      orderBy: query.sort
        ? handleStableAllowedQuerySort(query.sort, ELEMENT_SORT_FIELDS, {
            createdAt: -1,
            label: 1,
          })
        : { createdAt: -1, label: 1 },
      where: {
        OR: orConditions,
        isDeleted: query.isDeleted ?? false,
        ...buildSearchWhere(query.search, {
          columns: ['label', 'key', 'description'],
        }),
      },
    };
  }
}
