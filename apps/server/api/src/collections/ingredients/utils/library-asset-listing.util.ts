import { HIDDEN_LIBRARY_ASSET_STATUSES } from '@api/collections/ingredients/constants/library-asset-listing.constants';
import {
  canEditAssetTags,
  type TagEditableAsset,
} from '@api/collections/ingredients/utils/ingredient-tag-edit-access.util';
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
}

export interface LibraryAssetEditor {
  brandId?: string;
  userId: string;
}

export interface ScopedLibraryAssetIds {
  editor: LibraryAssetEditor;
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
            LibraryShelfUtil.buildShelfFilter(params.shelf),
            ...(params.tagFilter ? [params.tagFilter] : []),
          ],
        }
      : {
          status: { notIn: [...HIDDEN_LIBRARY_ASSET_STATUSES] },
          ...(params.tagFilter ?? {}),
        }),
    trainingId: null,
    ...(params.origin ? { origin: params.origin } : {}),
    ...(params.characterFilter ?? {}),
  };
}

/**
 * Split requested ids into those the editor may change and those reported as
 * failed. `rows` are the in-organization rows the caller read; an id with no
 * row, or one the editor may not edit, fails. Requested order is kept.
 */
export function partitionEditableAssetIds(
  ids: readonly string[],
  rows: ReadonlyArray<TagEditableAsset & { id: string }>,
  editor: LibraryAssetEditor,
): { changed: string[]; failed: string[]; permittedIds: Set<string> } {
  const permittedIds = new Set(
    rows
      .filter((row) =>
        canEditAssetTags(row, {
          brandId: editor.brandId,
          userIds: [editor.userId],
        }),
      )
      .map((row) => row.id),
  );
  const changed = ids.filter((id) => permittedIds.has(id));
  const failed = ids.filter((id) => !permittedIds.has(id));
  return { changed, failed, permittedIds };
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
