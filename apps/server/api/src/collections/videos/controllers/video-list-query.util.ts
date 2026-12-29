import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  type IngredientCharacterFilterService,
  resolveCharacterFilter,
} from '@api/collections/ingredients/services/ingredient-character-filter.service';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import type { VideosQueryDto } from '@api/collections/videos/dto/videos-query.dto';
import { CollectionFilterUtil } from '@api/helpers/utils/collection-filter/collection-filter.util';
import { IngredientFilterUtil } from '@api/helpers/utils/ingredient-filter/ingredient-filter.util';
import { QueryDefaultsUtil } from '@api/helpers/utils/query-defaults/query-defaults.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import { IngredientCategory } from '@genfeedai/contracts';

export async function buildVideoListAggregate(
  query: VideosQueryDto,
  user: User,
  tenant: ReturnType<typeof CollectionFilterUtil.resolveListOrganizationId>,
  characterFilterService?: IngredientCharacterFilterService,
) {
  // Handle multiple status values (comma-separated)
  const status = QueryDefaultsUtil.parseStatusFilter(query.status);

  const isDeleted = QueryDefaultsUtil.getIsDeletedDefault(query.isDeleted);

  // Use CollectionFilterUtil for common filtering patterns
  const scope = CollectionFilterUtil.buildScopeFilter(query.scope);
  const brandId = tenant.isOrganizationOverride
    ? tenant.brandId
    : CollectionFilterUtil.buildBrandFilter(query.brandId, user, 'user');

  const folderConditions = IngredientFilterUtil.buildFolderFilter(
    query.folderId?.toString(),
  );

  const parentConditions = IngredientFilterUtil.buildParentFilter(
    query.parentId?.toString(),
  );

  const trainingFilter = IngredientFilterUtil.buildTrainingFilter(
    query.trainingId?.toString(),
  );
  const searchFilter = CollectionFilterUtil.buildSearchFilter(query.search, [
    'metadata.label',
    'metadata.description',
    'prompt.prompt',
  ]);

  // Format is now filtered after metadata lookup

  const characterFilter = await resolveCharacterFilter(characterFilterService, {
    characterIds: query.characters,
    user: tenant.isOrganizationOverride
      ? {
          ...user,
          organizationId: tenant.organizationId,
          brandId: tenant.brandId ?? '',
        }
      : user,
  });

  return {
    where: {
      AND: [
        { organizationId: tenant.organizationId },
        {
          ...(brandId ? { brandId } : {}),
          category: IngredientCategory.VIDEO,
          isDeleted,
          ...(scope !== undefined ? { scope } : {}),
          status,
        },
        folderConditions,
        parentConditions,
        trainingFilter,
        IngredientFilterUtil.buildOriginFilter(query.origins),
        characterFilter,
        tenant.isOrganizationOverride ? {} : buildVisibleMediaFilter(user),
        IngredientFilterUtil.buildTagFilter(query.tags, query.tagMatch),
        searchFilter.where,
      ],
    },
    include: IngredientFilterUtil.buildLibraryTagsInclude(),
    orderBy: handleQuerySort(query.sort),
  };
}
