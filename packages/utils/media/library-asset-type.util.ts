import type { IngredientCategory } from '@genfeedai/contracts';
import {
  LIBRARY_TYPE_CATEGORIES,
  type LibraryTypeKey,
} from '@genfeedai/contracts/constants';

/**
 * Operator-facing asset types on the Library type axis.
 *
 * One type covers every category that reads as the same thing: an edited video
 * is still a video. Labels are singular title-case so the filter and the table
 * pill can never drift into "Videos" vs "VIDEO".
 */
export type LibraryAssetTypeId = LibraryTypeKey;

type LibraryAssetBadgeVariant = 'default' | 'info' | 'success' | 'warning';

export interface LibraryAssetType {
  readonly badgeVariant: LibraryAssetBadgeVariant;
  readonly categories: readonly IngredientCategory[];
  readonly id: LibraryAssetTypeId;
  readonly label: string;
}

export const LIBRARY_ASSET_TYPES: readonly LibraryAssetType[] = [
  {
    badgeVariant: 'info',
    categories: LIBRARY_TYPE_CATEGORIES.image,
    id: 'image',
    label: 'Image',
  },
  {
    badgeVariant: 'default',
    categories: LIBRARY_TYPE_CATEGORIES.video,
    id: 'video',
    label: 'Video',
  },
  {
    badgeVariant: 'info',
    categories: LIBRARY_TYPE_CATEGORIES.gif,
    id: 'gif',
    label: 'GIF',
  },
  {
    badgeVariant: 'info',
    categories: LIBRARY_TYPE_CATEGORIES.avatar,
    id: 'avatar',
    label: 'Avatar',
  },
  {
    badgeVariant: 'warning',
    categories: LIBRARY_TYPE_CATEGORIES.audio,
    id: 'audio',
    label: 'Audio',
  },
  {
    badgeVariant: 'warning',
    categories: LIBRARY_TYPE_CATEGORIES.voice,
    id: 'voice',
    label: 'Voice',
  },
  {
    badgeVariant: 'success',
    categories: LIBRARY_TYPE_CATEGORIES.text,
    id: 'text',
    label: 'Text',
  },
  {
    badgeVariant: 'info',
    categories: LIBRARY_TYPE_CATEGORIES.model3d,
    id: 'model3d',
    label: '3D model',
  },
];

export function getLibraryAssetType(
  category: IngredientCategory | string | null | undefined,
): LibraryAssetType | undefined {
  if (!category) {
    return undefined;
  }

  return LIBRARY_ASSET_TYPES.find((type) =>
    type.categories.includes(category as IngredientCategory),
  );
}

export function getLibraryAssetTypeLabel(
  category: IngredientCategory | string | null | undefined,
): string | undefined {
  return getLibraryAssetType(category)?.label;
}

export function categoriesFromAssetTypeIds(
  ids: readonly string[],
): IngredientCategory[] {
  const selected = new Set(ids);

  return LIBRARY_ASSET_TYPES.filter((type) => selected.has(type.id)).flatMap(
    (type) => [...type.categories],
  );
}

export function selectedAssetTypeIds(
  categories: readonly IngredientCategory[],
): LibraryAssetTypeId[] {
  return LIBRARY_ASSET_TYPES.filter((type) =>
    type.categories.every((category) => categories.includes(category)),
  ).map((type) => type.id);
}
