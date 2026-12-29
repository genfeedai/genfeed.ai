import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { GifsQueryDto } from '@api/collections/gifs/dto/gifs-query.dto';
import { GifsService } from '@api/collections/gifs/services/gifs.service';
import { toAssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import { VotesService } from '@api/collections/votes/services/votes.service';
import { LogMethod } from '@api/helpers/decorators/log/log-method.decorator';
import { LibraryReadScopes } from '@api/helpers/decorators/scopes/library-read-scopes.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CreditsInterceptor } from '@api/helpers/interceptors/credits/credits.interceptor';
import { TenantReadPolicy } from '@api/helpers/interceptors/tenant-context/tenant-read-policy.decorator';
import { resolveTenantReadScope } from '@api/helpers/interceptors/tenant-context/tenant-read-scope.context';
import { brandOrUnbrandedClauses } from '@api/helpers/utils/auth/api-key-brand-restriction.util';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { EntityIdUtil } from '@api/helpers/utils/entity-id/entity-id.util';
import { IngredientFilterUtil } from '@api/helpers/utils/ingredient-filter/ingredient-filter.util';
import { customLabels } from '@api/helpers/utils/pagination.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import {
  returnNotFound,
  serializeCollection,
  serializeSingle,
} from '@api/helpers/utils/response/response.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { isEntityId } from '@api/helpers/validation/entity-id.validator';
import { scopedWhere } from '@api/index';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import {
  ActivityEntityModel,
  ApiKeyScope,
  IngredientCategory,
} from '@genfeedai/contracts';
import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { IngredientSerializer } from '@genfeedai/serializers';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import {
  Controller,
  Delete,
  Get,
  Param,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Request } from 'express';

@AutoSwagger()
@Controller('gifs')
@UseInterceptors(CreditsInterceptor)
@UseGuards(RolesGuard)
export class GifsController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly gifsService: GifsService,
    private readonly loggerService: LoggerService,
    private readonly votesService: VotesService,
  ) {}

  @Get()
  @LibraryReadScopes()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findAll(
    @Req() request: Request,
    @CurrentUser() user: User,
    @Query() query: GifsQueryDto,
  ): Promise<JsonApiCollectionResponse> {
    const tenant = CollectionFilterUtil.resolveListOrganizationId(
      query,
      user,
      request,
    );
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { query });

    const options = {
      customLabels,
      ...QueryDefaultsUtil.getPaginationDefaults(query),
    };

    // Handle multiple status values (comma-separated)
    const status = QueryDefaultsUtil.parseStatusFilter(query.status);
    const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);

    // Use CollectionFilterUtil for common filtering patterns
    const scope = CollectionFilterUtil.buildScopeFilter(query.scope);
    const brandId = tenant.isOrganizationOverride
      ? tenant.brandId
      : CollectionFilterUtil.buildBrandFilter(query.brandId, user, 'exists');

    // Use IngredientFilterUtil to build ingredient-specific filters
    const parentConditions = IngredientFilterUtil.buildParentFilter(
      query.parentId,
    );

    const folderConditions = IngredientFilterUtil.buildFolderFilter(
      query.folderId,
    );

    const aggregate = {
      where: {
        AND: [
          {
            OR: [
              {
                AND: [
                  {
                    organizationId: tenant.organizationId,
                    ...(brandId ? { brandId } : {}),
                    category: IngredientCategory.GIF,
                    isDeleted,
                    ...(scope !== undefined ? { scope } : {}),
                    status,
                  },
                  folderConditions,
                  ...(Object.keys(parentConditions).length > 0
                    ? [parentConditions]
                    : []),
                ],
              },
              {
                AND: [
                  {
                    category: IngredientCategory.GIF,
                    isDefault: true,
                    isDeleted,
                    OR: [
                      {
                        organizationId: tenant.organizationId,
                      },
                      { organizationId: null },
                    ],
                    status,
                    // Filter default GIFs by brand when brand is specified
                    ...(isEntityId(query.brandId) ? { brandId } : {}),
                  },
                  ...brandOrUnbrandedClauses(user),
                  folderConditions,
                  ...(Object.keys(parentConditions).length > 0
                    ? [parentConditions]
                    : []),
                ],
              },
            ],
          },
          tenant.isOrganizationOverride ? {} : buildVisibleMediaFilter(user),
        ],
      },
      orderBy: handleQuerySort(query.sort),
    };

    const data = await this.gifsService.findAll(aggregate, options);
    return serializeCollection(request, IngredientSerializer, data);
  }

  @TenantReadPolicy('selected')
  @Get(':gifId')
  @LibraryReadScopes()
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async findOne(
    @Req() request: Request,
    @Param('gifId') gifId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const readScope = resolveTenantReadScope(user);
    const data = await this.gifsService.findOne(
      {
        id: gifId,
        category: IngredientCategory.GIF,
        OR: [
          { organizationId: readScope.organizationId },
          { isDefault: true, organizationId: null },
        ],
      },
      [
        PopulatePatterns.metadataFull,
        PopulatePatterns.promptFull,
        PopulatePatterns.userMinimal,
        PopulatePatterns.brandMinimal,
        PopulatePatterns.organizationMinimal,
      ],
    );

    if (!data) {
      return returnNotFound(this.constructorName, gifId);
    }

    // Ingredient votes are written with the voter's organization.
    const vote = await this.votesService.findOneSelect(
      {
        entityId: gifId,
        entityModel: ActivityEntityModel.INGREDIENT,
        isDeleted: false,
        organizationId: readScope.organizationId,
        userId: user.userId ?? user.id,
      },
      { id: true },
    );

    data.hasVoted = !!vote;

    return serializeSingle(request, IngredientSerializer, data);
  }

  @Delete(':gifId')
  @RequiredScopes(ApiKeyScope.ADMIN)
  @LogMethod({ logEnd: false, logError: true, logStart: true })
  async remove(
    @Req() request: Request,
    @Param('gifId') gifId: string,
    @CurrentUser() user: User,
  ): Promise<JsonApiSingleResponse> {
    const gif = await this.gifsService.findOne(
      scopedWhere(user.organizationId, {
        id: gifId,
        category: IngredientCategory.GIF,
      }),
    );

    if (!gif) {
      return returnNotFound(this.constructorName, gifId);
    }

    const canonicalGifId = EntityIdUtil.resolveCanonicalId(gif, gifId);
    const data = await this.gifsService.softDeleteOneScoped({
      editor: toAssetManager(user),
      id: canonicalGifId,
      organizationId: user.organizationId,
    });
    return data
      ? serializeSingle(request, IngredientSerializer, data)
      : returnNotFound(this.constructorName, gifId);
  }
}
