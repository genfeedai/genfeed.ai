import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ContentEvaluationProjectionService } from '@api/collections/evaluations/services/content-evaluation-projection.service';
import { FoldersService } from '@api/collections/folders/services/folders.service';
import { IngredientsQueryDto } from '@api/collections/ingredients/dto/ingredients-query.dto';
import { UpdateIngredientDto } from '@api/collections/ingredients/dto/update-ingredient.dto';
import {
  IngredientCharacterFilterService,
  resolveCharacterFilter,
} from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import { IngredientReviewStateService } from '@api/collections/ingredients/services/ingredient-review-state.service';
import { IngredientStackService } from '@api/collections/ingredients/services/ingredient-stack.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { toAssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { patchIngredientWithStatusEdge } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import {
  libraryBrandWhere,
  libraryCacheIdentity,
  resolveLibraryBrand,
} from '@api/collections/ingredients/utils/library-brand-scope.util';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import { AssetAccessGuard } from '@api/guards/asset-access.guard';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { LibraryReadScopes } from '@api/helpers/decorators/scopes/library-read-scopes.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { API_KEY_MEDIA_WRITE_SCOPES } from '@api/helpers/utils/auth/api-key-route-scope-sets.util';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { IngredientFilterUtil } from '@api/helpers/utils/ingredient-filter/ingredient-filter.util';
import {
  decodeKeysetCursor,
  resolveKeysetSort,
} from '@api/helpers/utils/keyset-cursor/keyset-cursor.util';
import { LibraryShelfUtil } from '@api/helpers/utils/library-shelf/library-shelf.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { scopedWhere } from '@api/index';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import type {
  ILibrarySummary,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import { ConfigService } from '@libs/config/config.service';
import { resolveIngredientMediaUrl } from '@libs/media/media-url.util';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import type { Request } from 'express';

const INGREDIENTS_PATH_SUFFIX_PATTERN = /\/ingredients\/?$/;

/** Update fields that take an asset away from, or open it to, others. */
const MANAGED_INGREDIENT_FIELDS = ['folderId', 'isDeleted', 'scope'] as const;

@AutoSwagger()
@Controller('ingredients')
@UseGuards(RolesGuard)
export class IngredientsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly ingredientsService: IngredientsService,
    private readonly foldersService: FoldersService,
    private readonly cancellationService: IngredientGenerationCancellationService,
    private readonly configService: ConfigService,
    private readonly mediaUrlService: MediaUrlService,
    @Optional()
    private readonly evaluationProjection?: ContentEvaluationProjectionService,
    @Optional()
    private readonly characterFilter?: IngredientCharacterFilterService,
    @Optional()
    private readonly brandAccess?: BrandAccessService,
    @Optional()
    private readonly reviewState?: IngredientReviewStateService,
    @Optional()
    private readonly stacks?: IngredientStackService,
  ) {}

  /**
   * Brand axis of a Library read. `allBrands` (organization view) spans every
   * brand the caller may access; an explicit `brandId` still narrows it.
   */
  private resolveLibraryBrandFilter(
    query: IngredientsQueryDto,
    tenant: ReturnType<typeof CollectionFilterUtil.resolveListOrganizationId>,
    user: User,
    request: Request,
  ): Promise<string | Record<string, unknown> | undefined> {
    const isSuperAdmin = getIsSuperAdmin(user, request);
    const { brandAccess } = this;
    return resolveLibraryBrand(brandAccess, query, tenant, user, isSuperAdmin);
  }

  /**
   * Unified Library list — every asset category in one query.
   *
   * The Library has three orthogonal axes and this endpoint composes all of
   * them: `categories` (what it is), `shelf` (where it is in its own
   * generation), and `folderId` (where a human filed it). None of the three
   * replaces another.
   */
  @Get()
  @LibraryReadScopes()
  @Cache({
    keyGenerator: (req) => {
      const tenant = CollectionFilterUtil.resolveListCacheScope(req);
      return `ingredients:list:org:${tenant.organizationId || 'global'}:sessionOrg:${req.user?.organizationId ?? 'global'}:brand:${req.user?.brandId ?? 'global'}:user:${req.user?.userId ?? req.user?.id ?? 'anonymous'}:access:${libraryCacheIdentity(req.user)}:query:${JSON.stringify(req.query)}`;
    },
    tags: ['ingredients'],
    ttl: 60,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({ summary: 'List Library assets across every category' })
  @ApiResponse({ description: 'Library assets returned', status: 200 })
  async findAll(
    @Req() request: Request,
    @Query() query: IngredientsQueryDto,
    @CurrentUser() user: User,
  ) {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    // Superadmin operator view across every organization. Without an
    // `organizationId` narrowing it to one tenant, the organization bound is
    // dropped and an explicit `brandId` is the only brand axis.
    const isSuperAdmin = getIsSuperAdmin(user, request);
    if (query.allOrganizations && !isSuperAdmin) {
      throw new ForbiddenException({
        detail: 'Listing every organization is limited to platform admins',
        title: 'Forbidden',
      });
    }
    const isAllOrganizations =
      query.allOrganizations === true && !query.organizationId;

    const brandId = isAllOrganizations
      ? query.brandId
      : await this.resolveLibraryBrandFilter(query, tenant, user, request);

    const categoryFilter = IngredientFilterUtil.buildLibraryCategoryFilter(
      query.categories,
      query.category,
    );

    const searchFilter = CollectionFilterUtil.buildSearchFilter(query.search, [
      'metadata.label',
      'metadata.description',
      'prompt.prompt',
    ]);

    const characterFilter = await resolveCharacterFilter(this.characterFilter, {
      characterIds: query.characters,
      explicitBrandId: typeof brandId === 'string' ? brandId : undefined,
      user: tenant.isOrganizationOverride
        ? {
            ...user,
            organizationId: tenant.organizationId,
            brandId: tenant.brandId ?? '',
          }
        : user,
    });

    const aggregate = {
      include: IngredientFilterUtil.buildLibraryListInclude(),
      orderBy: Object.entries(handleQuerySort(query.sort)).map(
        ([field, direction]) =>
          field === 'label'
            ? { metadata: { label: direction } }
            : { [field]: direction },
      ),
      where: {
        // `isDeleted` stays top level: BaseService.withSoftDeleteFilter only honours
        // an explicit value it sees there, else it prepends `isDeleted: false`.
        isDeleted: QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted),
        storagePurgedAt: null, // files the 30-day trash purge deleted
        AND: [
          ...(isAllOrganizations
            ? []
            : [{ organizationId: tenant.organizationId }]),
          libraryBrandWhere(brandId),
          // A platform admin reading another tenant sees every tile.
          isAllOrganizations || tenant.isOrganizationOverride
            ? {}
            : buildVisibleMediaFilter(user),
          categoryFilter,
          // A selected shelf owns the status axis outright.
          LibraryShelfUtil.buildShelfFilter(query.shelf),
          LibraryShelfUtil.buildStatusFilter(
            query.status,
            query.shelf,
            query.isDeleted === true,
          ),
          LibraryShelfUtil.buildPlaceFilter(query.isFavorite),
          IngredientFilterUtil.buildFolderFilter(query.folderId?.toString()),
          IngredientFilterUtil.buildParentFilter(query.parentId?.toString()),
          IngredientFilterUtil.buildOriginFilter(query.origins),
          IngredientFilterUtil.buildStoryboardStillExclusion(),
          characterFilter,
          this.reviewState?.buildFilter(query.review) ?? {},
          this.stacks?.buildFilter(query.stacks) ?? {},
          IngredientFilterUtil.buildTagFilter(query.tags, query.tagMatch),
          searchFilter.where,
        ],
      },
    };

    // Keyset paging (`paging=cursor`) skips the per-page count and keeps deep
    // pages as cheap as the first; orders it cannot express use offsets.
    const keysetSort =
      query.paging === 'cursor'
        ? resolveKeysetSort(handleQuerySort(query.sort))
        : null;
    const listIngredients = async () =>
      keysetSort
        ? await this.ingredientsService.findAllByKeyset(aggregate, {
            cursor: decodeKeysetCursor(query.cursor, keysetSort),
            limit: options.limit,
            sort: keysetSort,
          })
        : await this.ingredientsService.findAll(aggregate, options);
    const data = isAllOrganizations
      ? await crossOrgUnsafe(
          async () =>
            // tenant-scope-ignore: superadmin operator library across every organization, gated by the allOrganizations superadmin check above
            await listIngredients(),
        )
      : await listIngredients();
    const evaluated =
      (await this.evaluationProjection?.attachToPage(data, {
        brandId: tenant.isOrganizationOverride
          ? tenant.brandId
          : (query.brandId ?? user.brandId),
      })) ?? data;
    const reviewed =
      (await this.reviewState?.attachToPage(
        evaluated,
        tenant.organizationId,
      )) ?? evaluated;
    return serializeCollection(
      request,
      IngredientSerializer,
      (await this.stacks?.attachToPage(
        reviewed,
        tenant.organizationId,
        query.stacks,
      )) ?? reviewed,
    );
  }

  /**
   * Library sidebar counters: per-category totals, per-shelf counts, starred,
   * trashed, and total bytes stored.
   *
   * Shelf counts overlap by design — each is the size of its own saved query,
   * so they never sum to `total`.
   */
  @Get('summary')
  @LibraryReadScopes()
  @Cache({
    keyGenerator: (req) => {
      const tenant = CollectionFilterUtil.resolveListCacheScope(req);
      return `ingredients:summary:org:${tenant.organizationId || 'global'}:sessionOrg:${req.user?.organizationId ?? 'global'}:brand:${req.user?.brandId ?? 'global'}:user:${req.user?.userId ?? req.user?.id ?? 'anonymous'}:access:${libraryCacheIdentity(req.user)}:query:${JSON.stringify(req.query)}`;
    },
    tags: ['ingredients'],
    ttl: 60,
  })
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  @ApiOperation({ summary: 'Library summary counters for the sidebar' })
  @ApiResponse({ description: 'Library summary returned', status: 200 })
  async getSummary(
    @Req() request: Request,
    @Query() query: IngredientsQueryDto,
    @CurrentUser() user: User,
  ): Promise<ILibrarySummary> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    // Counters follow the same brand scope as the list: an explicit brand when
    // asked for, otherwise the caller's brand, otherwise any branded asset.
    const brandId = await this.resolveLibraryBrandFilter(
      query,
      tenant,
      user,
      request,
    );
    const brandFilter = libraryBrandWhere(brandId);

    return this.ingredientsService.getLibrarySummary(tenant.organizationId, {
      ...brandFilter,
      AND: [
        IngredientFilterUtil.buildStoryboardStillExclusion(),
        tenant.isOrganizationOverride ? {} : buildVisibleMediaFilter(user),
      ],
    });
  }

  @TenantReadPolicy('selected')
  @Get('batch')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get multiple ingredients by ID' })
  @ApiResponse({ description: 'Batch ingredients returned', status: 200 })
  async getBatch(
    @Req() request: Request,
    @Query('ids') idsParam: string,
    @CurrentUser() user: User,
  ) {
    const readScope = resolveTenantReadScope(user);
    if (!idsParam || idsParam.trim().length === 0) {
      throw new BadRequestException('ids query parameter is required');
    }

    const ids = idsParam
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id.length > 0)
      .slice(0, 50);

    if (ids.length === 0) {
      throw new BadRequestException('At least one valid ID is required');
    }

    const inOrganization = await this.ingredientsService.findByIds(
      ids,
      readScope.organizationId,
    );
    // A platform admin's cross-organization views refresh other tenants'
    // preview grants here, so ids outside the request organization resolve too.
    const found = new Set(inOrganization.map((ingredient) => ingredient.id));
    const missing = ids.filter((id) => !found.has(id));
    const ingredients =
      missing.length > 0 && getIsSuperAdmin(user, request)
        ? [
            ...inOrganization,
            ...(
              await crossOrgUnsafe(
                async () =>
                  // tenant-scope-ignore: platform-admin operator view; the role is verified above and only ids the client already holds are read.
                  await this.ingredientsService.findAll(
                    {
                      include: { metadata: { select: { result: true } } },
                      where: { id: { in: missing } },
                    },
                    { pagination: false },
                    false,
                  ),
              )
            ).docs,
          ]
        : inOrganization;
    const cdnOrigin = this.configService.ingredientsEndpoint.replace(
      INGREDIENTS_PATH_SUFFIX_PATTERN,
      '',
    );
    // The computed `cdnUrl` already covers `s3Key`; resolving here adds the
    // `metadata.result` fallback for provider-hosted and external media.
    const docs = ingredients.map((ingredient) => {
      const resolvedUrl = resolveIngredientMediaUrl(ingredient, cdnOrigin);
      // `findByIds` loads only `metadata.result` to resolve the URL; it is not
      // part of the batch response.
      const { metadata: _metadata, ...rest } = ingredient;

      return {
        ...rest,
        cdnUrl: resolvedUrl
          ? this.mediaUrlService.buildUrlFromAbsolute(resolvedUrl)
          : null,
      };
    });

    return serializeCollection(request, IngredientSerializer, { docs });
  }

  @Patch(':ingredientId')
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @UseGuards(AssetAccessGuard)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async update(
    @Req() request: Request,
    @Param('ingredientId') ingredientId: string,
    @CurrentUser() user: User,
    @Body() updateIngredientDto: UpdateIngredientDto,
  ): Promise<JsonApiSingleResponse> {
    const processedDto: Record<string, unknown> = { ...updateIngredientDto };

    // Load only an active ingredient in the caller organization; brand access is checked below.
    const ingredient = await this.ingredientsService.findOne(
      scopedWhere(user.organizationId, { id: ingredientId }),
      [PopulatePatterns.metadataFull],
    );

    if (
      !ingredient ||
      (ingredient.brandId && ingredient.brandId.toString() !== user.brandId)
    ) {
      return returnNotFound(this.constructorName, ingredientId);
    }

    // Deleting, filing or re-sharing takes a shared asset away from the brand,
    // so these stay with its creator or an admin; the rest is open to the team.
    const isManaging = MANAGED_INGREDIENT_FIELDS.some(
      (field) =>
        processedDto[field] !== undefined &&
        processedDto[field] !== ingredient[field],
    );
    if (
      isManaging &&
      !(
        await this.ingredientsService.findManageableIds(
          user.organizationId,
          [ingredient],
          toAssetManager(user),
        )
      ).has(ingredient.id)
    ) {
      throw new ForbiddenException(
        'Only the person who added this asset or an admin can delete it, move it or change who can see it',
      );
    }

    if (
      Object.hasOwn(processedDto, 'folderId') &&
      processedDto.folderId !== null
    ) {
      const folder = await this.foldersService.findOneSelect(
        scopedWhere(user.organizationId, {
          id: processedDto.folderId,
        }),
        { brandId: true },
      );

      if (
        !folder ||
        (folder.brandId && folder.brandId.toString() !== user.brandId)
      ) {
        return returnNotFound(
          this.constructorName,
          String(processedDto.folderId),
        );
      }
    }

    if (updateIngredientDto.tags) {
      await this.ingredientsService.assertClientTags(
        updateIngredientDto.tags,
        user.organizationId,
        ingredient.brandId,
      );
    }

    // A status is an edge of INGREDIENT_STATE_MACHINE, written as a
    // compare-and-set; every other field is a plain write (#10404).
    await patchIngredientWithStatusEdge(
      this.ingredientsService,
      ingredient,
      processedDto,
      user.organizationId,
    );

    // Re-read with metadata fully populated and the brand minimal (id, label, handle)
    const data = await this.ingredientsService.findOne(
      scopedWhere(user.organizationId, { id: ingredientId }),
      [PopulatePatterns.metadataFull, PopulatePatterns.brandMinimal],
    );

    return serializeSingle(request, IngredientSerializer, data);
  }

  @Post(':ingredientId/cancellations')
  @RequiredScopes(...API_KEY_MEDIA_WRITE_SCOPES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'IngredientsController.cancelGeneration',
    summary: 'Cancel an in-flight studio generation',
  })
  @ApiResponse({ description: 'Generation cancelled', status: 200 })
  async cancelGeneration(
    @Req() request: Request,
    @Param('ingredientId') ingredientId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const ingredient =
      await this.cancellationService.cancelProcessingIngredient({
        id: ingredientId,
        organizationId: user.organizationId,
        userId: user.userId ?? user.id,
      });

    return serializeSingle(request, IngredientSerializer, ingredient);
  }
}
