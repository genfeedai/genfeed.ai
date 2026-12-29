import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { AssetQueryDto } from '@api/collections/assets/dto/assets-query.dto';
import { UpdateAssetDto } from '@api/collections/assets/dto/update-asset.dto';
import { type AssetDocument } from '@api/collections/assets/schemas/asset.schema';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import {
  getAssetParentId,
  getAssetParentIdField,
} from '@api/collections/assets/utils/asset-parent.util';
import {
  brandKitSlotWhere,
  isBrandKitSlotCategory,
  resolveBrandKitSlot,
  resolveUpdatedKitSlot,
} from '@api/collections/assets/utils/brand-kit-slot.util';
import { assertCanManageOrganizationLogo } from '@api/collections/assets/utils/organization-logo-access.util';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { LibraryReadScopes } from '@api/helpers/decorators/scopes/library-read-scopes.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { InputValidationUtil } from '@api/helpers/utils/input-validation/input-validation.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { CacheService } from '@api/services/cache/cache.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import { ApiKeyScope, AssetCategory, AssetParent } from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { AssetSerializer } from '@genfeedai/serializers';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

type AssetMatchConditions = Record<string, unknown>;
type MutableAssetUpdate = {
  -readonly [K in keyof UpdateAssetDto]?: UpdateAssetDto[K];
} & { parentOrgId?: string };

@AutoSwagger()
@Controller('assets')
@UseGuards(RolesGuard)
export class AssetsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly assetsService: AssetsService,
    private readonly brandsService: BrandsService,
    private readonly cacheService: CacheService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly roles: RolesGuard,
  ) {}

  @Get()
  @LibraryReadScopes()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @CurrentUser() user: User,
    @Query() query: AssetQueryDto,
    @Req() request: Request,
  ): Promise<JsonApiCollectionResponse> {
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    // Use CollectionFilterUtil for common filtering patterns
    // Build match conditions
    const matchConditions: AssetMatchConditions = {
      ...(await this.assetsService.buildOwnedWhere(user)),
      isDeleted: QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted),
    };

    if (!query.parentType || query.parentType === AssetParent.BRAND) {
      matchConditions.parentBrandId = CollectionFilterUtil.buildBrandFilter(
        query.brandId,
        user,
        'user',
      );
    }

    // Add category filter if provided
    if (query.category) {
      matchConditions.category = query.category;
    }

    if (query.parentType) {
      matchConditions.parentType = query.parentType;
    }

    if (query.parentId) {
      if (query.parentType) {
        matchConditions[getAssetParentIdField(query.parentType)] =
          query.parentId;
      } else {
        matchConditions.OR = [
          { parentArticleId: query.parentId },
          { parentBrandId: query.parentId },
          { parentIngredientId: query.parentId },
          { parentOrgId: query.parentId },
        ];
      }
    }

    const aggregate = {
      where: matchConditions as Record<string, unknown>,
      orderBy: handleQuerySort(query.sort),
    };

    const data: AggregatePaginateResult<AssetDocument> =
      await this.assetsService.findAll(aggregate, options);
    return serializeCollection(request, AssetSerializer, data);
  }

  @Get(':assetId')
  @LibraryReadScopes()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @Param('assetId') assetId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const validatedId = InputValidationUtil.validateEntityId(
      assetId,
      'assetId',
    );

    const asset = await this.assetsService.findOne({
      id: validatedId,
      ...(await this.assetsService.buildOwnedWhere(user)),
    });

    if (!asset) {
      return returnNotFound(this.constructorName, assetId);
    }

    return serializeSingle(request, AssetSerializer, asset);
  }

  @Patch(':assetId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @Param('assetId') assetId: string,
    @CurrentUser() user: User,
    @Body() updateAssetDto: UpdateAssetDto,
  ): Promise<JsonApiSingleResponse> {
    const validatedId = InputValidationUtil.validateEntityId(
      assetId,
      'assetId',
    );

    const existingAsset = await this.assetsService.findOneSelect(
      { id: validatedId, ...(await this.assetsService.buildOwnedWhere(user)) },
      { category: true, kitSlot: true, parentType: true },
    );

    if (!existingAsset) {
      return returnNotFound(this.constructorName, assetId);
    }

    if (
      existingAsset.category === AssetCategory.FONT ||
      updateAssetDto.category === AssetCategory.FONT
    )
      throw new BadRequestException('font_asset_dedicated_route_required');

    await assertCanManageOrganizationLogo(
      this.roles,
      request,
      user,
      existingAsset,
      {
        category: updateAssetDto.category ?? existingAsset.category,
        parentType: updateAssetDto.parentType ?? existingAsset.parentType,
      },
    );

    const resultingSlot = resolveUpdatedKitSlot(updateAssetDto, existingAsset);

    const sanitizedUpdate: MutableAssetUpdate = {};

    if (updateAssetDto.category) {
      sanitizedUpdate.category = InputValidationUtil.validateString(
        updateAssetDto.category,
        'category',
        { maxLength: 50 },
      ) as AssetCategory;
    }

    if (updateAssetDto.parentType) {
      sanitizedUpdate.parentType = InputValidationUtil.validateString(
        updateAssetDto.parentType,
        'parentType',
        { maxLength: 50 },
      ) as AssetParent;
    }

    if (updateAssetDto.parentId) {
      EntityIdUtil.validate(updateAssetDto.parentId, 'parentId');
      await this.assertParentInOrganization(
        updateAssetDto.parentId,
        updateAssetDto.parentType,
        user,
      );
      sanitizedUpdate.parentId = updateAssetDto.parentId;
      // Rebuilding the parent columns resets the tenant column, so a brand
      // parent, already checked against the caller's organization, carries it.
      if (updateAssetDto.parentType === AssetParent.BRAND) {
        sanitizedUpdate.parentOrgId = user.organizationId;
      }
    }

    if (updateAssetDto.isDeleted !== undefined) {
      sanitizedUpdate.isDeleted = updateAssetDto.isDeleted;
    }

    const isSettingAsLogoOrBanner =
      (updateAssetDto.category === AssetCategory.LOGO ||
        updateAssetDto.category === AssetCategory.BANNER) &&
      updateAssetDto.parentId &&
      updateAssetDto.parentType === AssetParent.BRAND;

    // A brand keeps one live asset per logo variant or platform slot, so
    // setting an asset as a logo or banner replaces only the slot it fills.
    if (
      isSettingAsLogoOrBanner &&
      updateAssetDto.category &&
      isBrandKitSlotCategory(updateAssetDto.category)
    ) {
      const kitSlot = resolveBrandKitSlot(
        updateAssetDto.category,
        resultingSlot,
      );
      if (kitSlot) {
        sanitizedUpdate.kitSlot = kitSlot;
        await this.assetsService.patchAll(
          {
            id: { not: validatedId },
            category: updateAssetDto.category,
            parentBrandId: updateAssetDto.parentId,
            parentType: AssetParent.BRAND,
            ...brandKitSlotWhere(updateAssetDto.category, kitSlot),
          },
          { isDeleted: true },
        );
      }
    }

    const updatedAsset = await this.assetsService.patch(
      validatedId,
      sanitizedUpdate,
    );

    // After the patch, not before: the asset only resolves as the brand's
    // logo or banner once it is written, and a public read between an early
    // bust and the write re-caches the brand without it.
    if (isSettingAsLogoOrBanner) {
      await this.cacheService.invalidateByTags([
        'brands',
        'links',
        'assets',
        'public',
      ]);
      await this.cacheService.del(`brand:${updateAssetDto.parentId}`);
    }

    await this.publishBrandAssetRefresh(updatedAsset, user);

    return serializeSingle(request, AssetSerializer, updatedAsset);
  }

  @Delete(':assetId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Req() request: Request,
    @Param('assetId') assetId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const validatedId = InputValidationUtil.validateEntityId(
      assetId,
      'assetId',
    );

    const existingAsset = await this.assetsService.findOneSelect(
      { id: validatedId, ...(await this.assetsService.buildOwnedWhere(user)) },
      { category: true, parentType: true },
    );

    if (!existingAsset) {
      return returnNotFound(this.constructorName, assetId);
    }

    if (existingAsset.category === AssetCategory.FONT)
      throw new BadRequestException('font_asset_dedicated_route_required');

    await assertCanManageOrganizationLogo(
      this.roles,
      request,
      user,
      existingAsset,
    );

    const deletedAsset = await this.assetsService.remove(validatedId);

    return deletedAsset
      ? serializeSingle(request, AssetSerializer, deletedAsset)
      : returnNotFound(this.constructorName, assetId);
  }

  private async publishBrandAssetRefresh(
    asset: AssetDocument | null,
    user: User,
  ): Promise<void> {
    const userId = user.userId ?? user.id;
    if (!userId || !asset?.parentBrandId) return;

    const category = String(asset.category).toUpperCase() as AssetCategory;
    if (
      ![AssetCategory.LOGO, AssetCategory.BANNER].includes(category) ||
      String(asset.parentType) !== 'BRAND'
    )
      return;

    await this.websocketService.publishBrandRefresh(
      getAssetParentId(asset) as string,
      userId,
      { action: 'updated', assetId: asset.id.toString(), category },
    );
  }

  /**
   * Asset rows carry no `organizationId`, so the tenant guard does not cover
   * them: a caller-supplied parent must be checked against the caller's org
   * before it is used to reparent the asset or to retire sibling assets.
   */
  private async assertParentInOrganization(
    parentId: string,
    parentType: AssetParent | undefined,
    user: User,
  ): Promise<void> {
    if (parentType === AssetParent.ORGANIZATION) {
      if (parentId !== user.organizationId) {
        throw new NotFoundException('Parent', parentId);
      }
      return;
    }

    if (parentType !== AssetParent.BRAND) {
      throw new BadRequestException('Unsupported asset parent');
    }

    const brand = await this.brandsService.findOneSelect(
      { id: parentId, isDeleted: false, organizationId: user.organizationId },
      { id: true },
    );

    if (!brand) {
      throw new NotFoundException('Parent', parentId);
    }
  }
}
