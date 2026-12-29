import {
  IngredientCategory,
  type IngredientOrigin,
  LibraryPlace,
  type LibraryShelf,
  type TagMatchMode,
} from '..';

import { APP_ROUTES } from './routes.constant';

/** Query keys for the composable Library filters and layout. */
export const LIBRARY_QUERY_KEYS = {
  /**
   * Repeated key — the type axis when it is not exactly one type
   * (`?categories=IMAGE&categories=VIDEO`).
   */
  CATEGORIES: 'categories',
  /**
   * Repeated key — the character filter (`?characters=<id>&characters=<id>`).
   * A filter like origin, never a navigation destination.
   */
  CHARACTERS: 'characters',
  /** Folder axis. Absent means "any folder"; the Unsorted shelf means "none". */
  FOLDER: 'folder',
  /**
   * Repeated key — the origin filter (`?origins=UPLOADED&origins=IMPORTED`).
   * A filter beside type, shelf and folder, never a navigation destination.
   */
  ORIGINS: 'origins',
  /** Teammate-review state (`?review=in_review`). A filter, never a tab. */
  REVIEW: 'review',
  SEARCH: 'search',
  /** Generation-state shelf (`?shelf=needs-review`), a saved query. */
  SHELF: 'shelf',
  /** `sort` is the API's `field: direction`, or `recent` for the Recent view. */
  SORT: 'sort',
  /** `true` lists only starred assets. */
  STARRED: 'starred',
  /** `any` (default) or `all` — how the repeated `tags` key combines. */
  TAG_MATCH: 'tagMatch',
  /**
   * Repeated key — the tag filter (`?tags=<id>&tags=<id>`). Tags carry human
   * judgment (campaign, series, episode); like origin and character it is a
   * filter, never a navigation destination.
   */
  TAGS: 'tags',
  /**
   * One asset type (`?type=image`), see `LIBRARY_TYPE_CATEGORIES`. A selection
   * that is not exactly one type is written as `categories` instead.
   */
  TYPE: 'type',
  /** Contact sheet vs. list rows vs. free-placement canvas. */
  VIEW: 'view',
} as const;

/** Most characters one Library query may filter by; the API rejects more. */
export const LIBRARY_MAX_CHARACTER_FILTERS = 25;

/** Most tags one Library query may filter by; the API rejects more. */
export const LIBRARY_MAX_TAG_FILTERS = 25;

/** Most assets one bulk tag request may change; the API rejects more. */
export const LIBRARY_BULK_TAG_LIMIT = 200;

/** Most assets one move to another brand may carry; the API rejects more. */
export const LIBRARY_BULK_MOVE_LIMIT = 100;

export const LIBRARY_VIEW_MODES = ['grid', 'list', 'canvas'] as const;

export type LibraryViewMode = (typeof LIBRARY_VIEW_MODES)[number];

export interface LibraryBrowserRouteOptions {
  categories?: readonly IngredientCategory[];
  characters?: readonly string[];
  folderId?: string;
  origins?: readonly IngredientOrigin[];
  search?: string;
  tagMatch?: TagMatchMode;
  tags?: readonly string[];
  view?: LibraryViewMode;
}

/** `?sort=` value of the Recent view: assets touched most recently first. */
export const LIBRARY_RECENT_SORT_PARAM = 'recent';

/**
 * `?sort=` value that lists assets used in winning posts first, strongest
 * result first, then every other asset newest first.
 */
export const LIBRARY_PERFORMANCE_SORT = 'performance: -1';

/**
 * `?type=` values, one per type the Library type filter offers, and the
 * categories each covers. An edited image is still an image.
 */
export const LIBRARY_TYPE_CATEGORIES = {
  audio: [IngredientCategory.MUSIC, IngredientCategory.AUDIO],
  avatar: [IngredientCategory.AVATAR],
  gif: [IngredientCategory.GIF],
  image: [IngredientCategory.IMAGE, IngredientCategory.IMAGE_EDIT],
  model3d: [IngredientCategory.MODEL_3D],
  text: [IngredientCategory.TEXT],
  video: [IngredientCategory.VIDEO, IngredientCategory.VIDEO_EDIT],
  voice: [IngredientCategory.VOICE],
} as const satisfies Record<string, readonly IngredientCategory[]>;

export type LibraryTypeKey = keyof typeof LIBRARY_TYPE_CATEGORIES;

/** Narrow a `?type=` value to a `LibraryTypeKey`, or `undefined`. */
export function parseLibraryTypeKey(
  value: unknown,
): LibraryTypeKey | undefined {
  return typeof value === 'string' &&
    Object.keys(LIBRARY_TYPE_CATEGORIES).includes(value)
    ? (value as LibraryTypeKey)
    : undefined;
}

/** The type whose categories are exactly this set, in any order. */
export function findLibraryTypeKey(
  categories: readonly IngredientCategory[],
): LibraryTypeKey | undefined {
  const selected = new Set(categories);
  return (Object.keys(LIBRARY_TYPE_CATEGORIES) as LibraryTypeKey[]).find(
    (key) => {
      const typeCategories: readonly IngredientCategory[] =
        LIBRARY_TYPE_CATEGORIES[key];
      return (
        typeCategories.length === selected.size &&
        typeCategories.every((category) => selected.has(category))
      );
    },
  );
}

/**
 * Shelf link — `/library/assets?shelf=needs-review`.
 *
 * A shelf is a saved query over the same assets, so it is a filter on All
 * assets. The value is the lowercase `LibraryShelf` product key rather than a
 * persisted status label.
 */
export function createLibraryShelfRoute(shelf: LibraryShelf): string {
  return `${APP_ROUTES.LIBRARY.ASSETS}?${LIBRARY_QUERY_KEYS.SHELF}=${shelf}`;
}

export interface LibraryAxes {
  categories?: readonly IngredientCategory[];
  place?: LibraryPlace | null;
  /** The Library page the browser is on (`/library/imported`). Filters keep it. */
  route?: string;
  shelf?: LibraryShelf | null;
}

export interface LibraryAxisRoute {
  /** The axis params, in order. Every other filter is the caller's. */
  params: [string, string][];
  route: string;
}

/** `?type=` for an exact type set, else one `?categories=` per category. */
function typeAxisParams(
  categories: readonly IngredientCategory[],
): [string, string][] {
  if (categories.length === 0) {
    return [];
  }

  const type = findLibraryTypeKey(categories);
  if (type) {
    return [[LIBRARY_QUERY_KEYS.TYPE, type]];
  }

  return categories.map((category) => [
    LIBRARY_QUERY_KEYS.CATEGORIES,
    category,
  ]);
}

/**
 * The Library URL for a set of axes. A path is a page with its own data: All
 * assets, Imported, Trash. Type, Starred and shelves list the same assets, only
 * fewer, so they are query params on the page the browser is on. Trash is the
 * one place that is a page: picking it moves there, and leaving it moves back
 * to All assets. Recent is a sort (`?sort=recent`) and the caller writes it.
 */
export function resolveLibraryAxisRoute({
  categories = [],
  place,
  route,
  shelf,
}: LibraryAxes): LibraryAxisRoute {
  const nextRoute =
    place === LibraryPlace.TRASH
      ? APP_ROUTES.LIBRARY.TRASH
      : !route || route === APP_ROUTES.LIBRARY.TRASH
        ? APP_ROUTES.LIBRARY.ASSETS
        : route;
  const params = typeAxisParams(categories);

  if (place === LibraryPlace.STARRED) {
    params.push([LIBRARY_QUERY_KEYS.STARRED, 'true']);
  }

  if (shelf) {
    params.push([LIBRARY_QUERY_KEYS.SHELF, shelf]);
  }

  return { params, route: nextRoute };
}

/**
 * The admin Library URL for a set of categories. Admin has no places or
 * shelves, so the type is its only axis: `/admin/content/ingredients?type=image`.
 */
export function resolveAdminLibraryAxisRoute(
  categories: readonly IngredientCategory[] = [],
): LibraryAxisRoute {
  return {
    params: typeAxisParams(categories),
    route: APP_ROUTES.ADMIN.CONTENT.INGREDIENTS,
  };
}

/**
 * Attach the type / character / origin / tag / folder / search filters to any Library browser route.
 *
 * Pass the result through `useOrgUrl().href()` to scope it to org + brand.
 */
export function createLibraryBrowserRoute(
  route: string = APP_ROUTES.LIBRARY.ASSETS,
  {
    categories,
    characters,
    folderId,
    origins,
    search,
    tagMatch,
    tags,
    view,
  }: LibraryBrowserRouteOptions = {},
): string {
  const [pathname, existingSearch = ''] = route.split('?');
  const params = new URLSearchParams(existingSearch);
  if (categories) params.delete(LIBRARY_QUERY_KEYS.CATEGORIES);

  for (const category of categories ?? []) {
    params.append(LIBRARY_QUERY_KEYS.CATEGORIES, category);
  }

  if (characters) params.delete(LIBRARY_QUERY_KEYS.CHARACTERS);

  for (const character of characters ?? []) {
    params.append(LIBRARY_QUERY_KEYS.CHARACTERS, character);
  }

  if (origins) params.delete(LIBRARY_QUERY_KEYS.ORIGINS);

  for (const origin of origins ?? []) {
    params.append(LIBRARY_QUERY_KEYS.ORIGINS, origin);
  }

  if (tags) params.delete(LIBRARY_QUERY_KEYS.TAGS);

  for (const tag of tags ?? []) {
    params.append(LIBRARY_QUERY_KEYS.TAGS, tag);
  }

  if (tagMatch) {
    params.set(LIBRARY_QUERY_KEYS.TAG_MATCH, tagMatch);
  }

  if (folderId) {
    params.set(LIBRARY_QUERY_KEYS.FOLDER, folderId);
  }

  if (search) {
    params.set(LIBRARY_QUERY_KEYS.SEARCH, search);
  }

  if (view) {
    params.set(LIBRARY_QUERY_KEYS.VIEW, view);
  }

  const queryString = params.toString();
  return queryString ? `${pathname}?${queryString}` : pathname;
}
