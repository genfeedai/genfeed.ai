import {
  INGREDIENT_UNUSABLE_STATUSES,
  type IngredientStatus,
  LibraryAssetSort,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** Lifecycle states the Library lists hide by default. */
export const HIDDEN_LIBRARY_ASSET_STATUSES: readonly IngredientStatus[] =
  INGREDIENT_UNUSABLE_STATUSES;

/**
 * Prisma order for each agent Library sort. Name sorts on the asset's metadata
 * label, like the Library's `label` sort; every order ends on `id` so pages
 * stay stable when the leading column ties.
 */
export const LIBRARY_ASSET_SORT_ORDER: Readonly<
  Record<LibraryAssetSort, Prisma.IngredientOrderByWithRelationInput[]>
> = {
  [LibraryAssetSort.NEWEST]: [{ createdAt: 'desc' }, { id: 'desc' }],
  [LibraryAssetSort.OLDEST]: [{ createdAt: 'asc' }, { id: 'asc' }],
  [LibraryAssetSort.UPDATED]: [{ updatedAt: 'desc' }, { id: 'desc' }],
  [LibraryAssetSort.NAME]: [
    { metadata: { label: 'asc' } },
    { createdAt: 'desc' },
    { id: 'desc' },
  ],
};
