import { type IngredientCategory, LibraryPlace } from '@genfeedai/contracts';
import {
  LIBRARY_PERFORMANCE_SORT,
  LIBRARY_TYPE_CATEGORIES,
  type LibraryTypeKey,
} from '@genfeedai/contracts/constants';
import {
  LIBRARY_ASSET_TYPES,
  type LibraryAssetType,
} from '@utils/media/library-asset-type.util';
import type { LibraryBrowserSortOption } from '@/features/library/props/library-browser.props';

/**
 * The type axis. One option covers every category that reads as the same
 * *thing* to an operator. Labels are singular so the dropdown and the table
 * pill stay in lockstep.
 */
export type LibraryTypeChip = LibraryAssetType;
export const LIBRARY_TYPE_CHIPS: readonly LibraryTypeChip[] =
  LIBRARY_ASSET_TYPES;

export interface LibraryTypePreset {
  label: string;
  categories: readonly IngredientCategory[];
}

/**
 * The types an empty list and the page title name in the plural (`?type=image`
 * is "Images"). Any other selection is a mixed view and reads as assets.
 */
export const LIBRARY_TYPE_PRESETS: Readonly<
  Partial<Record<LibraryTypeKey, LibraryTypePreset>>
> = {
  audio: { categories: LIBRARY_TYPE_CATEGORIES.audio, label: 'Music' },
  avatar: { categories: LIBRARY_TYPE_CATEGORIES.avatar, label: 'Avatars' },
  gif: { categories: LIBRARY_TYPE_CATEGORIES.gif, label: 'GIFs' },
  image: { categories: LIBRARY_TYPE_CATEGORIES.image, label: 'Images' },
  video: { categories: LIBRARY_TYPE_CATEGORIES.video, label: 'Videos' },
};

export interface LibraryDestinationCopy {
  label: string;
}

export const LIBRARY_PLACE_COPY: Readonly<
  Record<LibraryPlace, LibraryDestinationCopy>
> = {
  [LibraryPlace.ASSETS]: {
    label: 'All assets',
  },
  [LibraryPlace.RECENT]: {
    label: 'Recent',
  },
  [LibraryPlace.STARRED]: {
    label: 'Starred',
  },
  [LibraryPlace.TRASH]: {
    label: 'Trash',
  },
};

/** `sort` is the API's `field: direction` string, not a UI-only token. */
export const LIBRARY_SORT_OPTIONS: readonly LibraryBrowserSortOption[] = [
  { label: 'Newest first', value: 'createdAt: -1' },
  { label: 'Oldest first', value: 'createdAt: 1' },
  { label: 'Recently updated', value: 'updatedAt: -1' },
  { label: 'Name A–Z', value: 'label: 1' },
  { label: 'Best performing', value: LIBRARY_PERFORMANCE_SORT },
] as const;

/** Admin spans every organization, where results have no shared baseline. */
export const ADMIN_LIBRARY_SORT_OPTIONS = LIBRARY_SORT_OPTIONS.filter(
  ({ value }) => value !== LIBRARY_PERFORMANCE_SORT,
);

export const LIBRARY_RECENT_SORT = 'updatedAt: -1';
