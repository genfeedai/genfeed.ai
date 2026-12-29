import { HIDDEN_LIBRARY_ASSET_STATUSES } from '@api/collections/ingredients/constants/library-asset-listing.constants';
import type { IngredientsQueryDto } from '@api/collections/ingredients/dto/ingredients-query.dto';
import type { IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { AssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import {
  decodeKeysetCursor,
  resolveKeysetSort,
} from '@api/helpers/utils/keyset-cursor/keyset-cursor.util';
import { LibraryShelfUtil } from '@api/helpers/utils/library-shelf/library-shelf.util';
import { handleQuerySort } from '@api/helpers/utils/sort/sort.util';
import type { MediaUrlService } from '@api/services/media-urls/media-url.service';
import type {
  IngredientCategory,
  IngredientOrigin,
  LibraryAssetSort,
  LibraryShelf,
} from '@genfeedai/contracts';
import { LIBRARY_PERFORMANCE_SORT } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { resolveIngredientMediaUrl } from '@libs/media/media-url.util';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

const MAX_BATCH_IDS = 50;
const INGREDIENTS_PATH_SUFFIX_PATTERN = /\/ingredients\/?$/;

export interface LibraryAssetListParams {
  brandId?: string;
  characterFilter?: Record<string, unknown>;
  category: IngredientCategory;
  folderId?: string | null;
  labelQuery?: string;
  limit: number;
  offset: number;
  organizationId: string;
  origin?: IngredientOrigin;
  shelf?: LibraryShelf;
  sort?: LibraryAssetSort;
  tagFilter?: Record<string, unknown>;
  /** The member reading the list: colleagues' private media is left out. */
  viewerId: string;
}

export interface ScopedLibraryAssetIds {
  editor: AssetManager;
  ids: string[];
  organizationId: string;
}

/**
 * The Library list filter before the organization bound, which the caller adds
 * with `scopedWhere` at the query. Training ingredients are always left out;
 * without a shelf, failed, archived and rejected assets are too. `labelQuery`
 * matches the label anywhere, ignoring case; `folderId: null` keeps unfiled
 * assets.
 */
export function buildLibraryAssetWhere(
  params: Omit<LibraryAssetListParams, 'limit' | 'offset' | 'organizationId'>,
): Prisma.IngredientWhereInput {
  const visible = buildVisibleMediaFilter({
    id: params.viewerId,
    userId: params.viewerId,
  });
  return {
    ...(params.brandId ? { brandId: params.brandId } : {}),
    category: params.category,
    ...(params.folderId !== undefined ? { folderId: params.folderId } : {}),
    ...(params.labelQuery
      ? {
          metadata: {
            label: {
              contains: params.labelQuery,
              mode: 'insensitive' as const,
            },
          },
        }
      : {}),
    ...(params.shelf
      ? {
          AND: [
            visible,
            LibraryShelfUtil.buildShelfFilter(params.shelf),
            ...(params.tagFilter ? [params.tagFilter] : []),
          ],
        }
      : {
          AND: [visible],
          status: { notIn: [...HIDDEN_LIBRARY_ASSET_STATUSES] },
          ...(params.tagFilter ?? {}),
        }),
    trainingId: null,
    ...(params.origin ? { origin: params.origin } : {}),
    ...(params.characterFilter ?? {}),
  };
}

/** The comma-separated ids of a batch read; anything past the limit is left out. */
export function parseBatchIds(idsParam: string | undefined): string[] {
  if (!idsParam || idsParam.trim().length === 0) {
    throw new BadRequestException('ids query parameter is required');
  }
  const ids = idsParam
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
    .slice(0, MAX_BATCH_IDS);
  if (ids.length === 0) {
    throw new BadRequestException('At least one valid ID is required');
  }
  return ids;
}

/** The rows of a batch read, each with the link its media is served from. */
export function toBatchMediaDocs(
  ingredients: readonly IngredientDocument[],
  ingredientsEndpoint: string,
  mediaUrls: Pick<MediaUrlService, 'buildUrlFromAbsolute'>,
) {
  const cdnOrigin = ingredientsEndpoint.replace(
    INGREDIENTS_PATH_SUFFIX_PATTERN,
    '',
  );
  // The computed `cdnUrl` already covers `s3Key`; resolving here adds the
  // `metadata.result` fallback for provider-hosted and external media.
  return ingredients.map((ingredient) => {
    const resolvedUrl = resolveIngredientMediaUrl(ingredient, cdnOrigin);
    // `findByIds` loads only `metadata.result` to resolve the URL; it is not
    // part of the batch response.
    const { metadata: _metadata, ...rest } = ingredient;

    return {
      ...rest,
      cdnUrl: resolvedUrl ? mediaUrls.buildUrlFromAbsolute(resolvedUrl) : null,
    };
  });
}

/**
 * The Library's sort fields as Prisma order; the label lives on the metadata.
 * Performance is not a column: `IngredientPerformanceService` puts winners
 * first, and this is the order of everything after them.
 */
export function buildLibraryOrderBy(
  sort: Parameters<typeof handleQuerySort>[0],
) {
  if (sort === LIBRARY_PERFORMANCE_SORT) {
    return [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
  }
  return Object.entries(handleQuerySort(sort)).map(([field, direction]) =>
    field === 'label'
      ? { metadata: { label: direction } }
      : { [field]: direction },
  );
}

/**
 * One page of the Library list. Keyset paging (`paging=cursor`) skips the
 * per-page count and keeps deep pages as cheap as the first; orders it cannot
 * express use offsets.
 */
export const listLibraryPage = traced(
  'listLibraryPage',
  async (
    ingredients: Pick<IngredientsService, 'findAll' | 'findAllByKeyset'>,
    aggregate: unknown,
    query: Pick<IngredientsQueryDto, 'cursor' | 'paging' | 'sort'>,
    options: { limit: number; page?: number },
  ) => {
    const keysetSort =
      query.paging === 'cursor'
        ? resolveKeysetSort(handleQuerySort(query.sort))
        : null;
    return keysetSort
      ? await ingredients.findAllByKeyset(aggregate, {
          cursor: decodeKeysetCursor(query.cursor, keysetSort),
          limit: options.limit,
          sort: keysetSort,
        })
      : await ingredients.findAll(aggregate, options);
  },
);

/**
 * Split requested ids into those the member may change and those reported as
 * failed: an id with no row in the organization, or one the member may not
 * manage. Requested order is kept.
 */
export function partitionAssetIds(
  ids: readonly string[],
  permittedIds: ReadonlySet<string>,
): { changed: string[]; failed: string[] } {
  return {
    changed: ids.filter((id) => permittedIds.has(id)),
    failed: ids.filter((id) => !permittedIds.has(id)),
  };
}

/**
 * The row state a bulk trash or restore reads and writes: trashing takes live
 * rows (the `scopedWhere` default); restoring takes trashed rows whose files
 * still exist. The caller's `scopedWhere` keeps the organization bound.
 */
export function buildTrashStateWhere(isDeleted: boolean): {
  isDeleted?: true;
  storagePurgedAt?: null;
} {
  return isDeleted ? {} : { isDeleted: true, storagePurgedAt: null };
}
