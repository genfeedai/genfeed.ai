import { HIDDEN_LIBRARY_ASSET_STATUSES } from '@api/collections/ingredients/constants/library-asset-listing.constants';
import type { AssetManager } from '@api/collections/ingredients/utils/ingredient-manage-access.util';
import { buildVisibleMediaFilter } from '@api/collections/ingredients/utils/media-sharing.util';
import { LibraryShelfUtil } from '@api/helpers/utils/library-shelf/library-shelf.util';
import type {
  IngredientCategory,
  IngredientOrigin,
  LibraryAssetSort,
  LibraryShelf,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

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
