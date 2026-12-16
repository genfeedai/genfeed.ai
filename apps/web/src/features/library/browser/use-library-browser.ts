'use client';

import { useUploadModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import {
  IngredientCategory,
  type IngredientOrigin,
  LIBRARY_OUTPUT_ORIGINS,
  LibraryPlace,
  type LibraryReviewState,
  type LibraryShelf,
  PageScope,
  parseIngredientCategory,
  parseIngredientOrigin,
  parseLibraryReviewState,
  parseLibraryShelf,
  parseTagMatchMode,
  TagMatchMode,
} from '@genfeedai/contracts';
import {
  APP_ROUTES,
  LIBRARY_MAX_CHARACTER_FILTERS,
  LIBRARY_MAX_TAG_FILTERS,
  LIBRARY_QUERY_KEYS,
  LIBRARY_RECENT_SORT_PARAM,
  LIBRARY_TYPE_CATEGORIES,
  LIBRARY_VIEW_MODES,
  type LibraryViewMode,
  parseLibraryTypeKey,
  resolveAdminLibraryAxisRoute,
  resolveLibraryAxisRoute,
} from '@genfeedai/contracts/constants';
import type { IIngredientsContextValue } from '@genfeedai/contracts/interfaces/providers/providers.interface';
import type {
  IFilters,
  IFiltersState,
} from '@genfeedai/contracts/interfaces/utils/filters.interface';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  LibraryBrowserPlace,
  LibraryBrowserProps,
  LibraryBrowserStatus,
} from '@/features/library/props/library-browser.props';

import {
  LIBRARY_RECENT_SORT,
  LIBRARY_SORT_OPTIONS,
  LIBRARY_TYPE_PRESETS,
} from './library-browser.config';

/**
 * The unified list endpoint. `IngredientsService.getInstance('ingredients')`
 * hits `GET /ingredients`, which serves every category at once — the per-type
 * services (`videos`, `images`, …) each pin one category and cannot express the
 * type axis as a multi-select.
 */
const LIBRARY_INGREDIENT_TYPE = 'ingredients';

function parseCategories(values: string[]): IngredientCategory[] {
  const parsed = values
    .map((value) => parseIngredientCategory(value))
    .filter((value): value is IngredientCategory => Boolean(value));

  return Array.from(new Set(parsed));
}

function parseOrigins(values: string[]): IngredientOrigin[] {
  const parsed = values
    .map((value) => parseIngredientOrigin(value))
    .filter((value): value is IngredientOrigin => Boolean(value));

  return Array.from(new Set(parsed));
}

function parseCharacters(values: string[]): string[] {
  return Array.from(
    new Set(values.map((value) => value.trim()).filter(Boolean)),
  ).slice(0, LIBRARY_MAX_CHARACTER_FILTERS);
}

function parseTags(values: string[]): string[] {
  return Array.from(
    new Set(values.map((value) => value.trim()).filter(Boolean)),
  ).slice(0, LIBRARY_MAX_TAG_FILTERS);
}

/** `/acme/brand` for `/acme/brand/library/assets`: everything before the Library. */
function libraryScopePrefix(pathname: string): string {
  const libraryIndex = pathname.indexOf(APP_ROUTES.LIBRARY.ROOT);
  return libraryIndex === -1 ? '' : pathname.slice(0, libraryIndex);
}

function parseViewMode(value: string | null): LibraryViewMode {
  return LIBRARY_VIEW_MODES.find((mode) => mode === value) ?? 'grid';
}

/**
 * Drive the Library browser's axes.
 *
 * The path is the page (`/library/assets`, `/library/imported`,
 * `/library/trash`), handed in as `place`. Everything that lists the same
 * assets, only fewer, is the query string: `type`/`categories`, `starred`,
 * `sort=recent` (the Recent view), `shelf`, `folder`, `search`, `sort` and
 * `view`. Every URL write goes through `pushAxes`, which re-serializes *all* of
 * them together and picks the page the new axes belong to: writing one axis
 * with a fresh `URLSearchParams` is how the old layout silently dropped the
 * other two.
 */
export function useLibraryBrowser({
  place: pagePlace,
  seededOrigins,
  isStacked = false,
  scope = PageScope.BRAND,
}: Pick<
  LibraryBrowserProps,
  'place' | 'seededOrigins' | 'isStacked' | 'scope'
>) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isAdminScope = scope === PageScope.SUPERADMIN;
  const { brandId, organizationId } = useCollectionScope();
  const { openUpload } = useUploadModal();
  const { href } = useOrgUrl();

  const urlCategories = useMemo(
    () =>
      parseCategories(
        searchParams?.getAll(LIBRARY_QUERY_KEYS.CATEGORIES) ?? [],
      ),
    [searchParams],
  );

  // One type is `?type=image`; any other selection is `?categories=`.
  const typeParam = parseLibraryTypeKey(
    searchParams?.get(LIBRARY_QUERY_KEYS.TYPE),
  );
  const categories = useMemo(
    () =>
      urlCategories.length > 0 || !typeParam
        ? urlCategories
        : [...LIBRARY_TYPE_CATEGORIES[typeParam]],
    [typeParam, urlCategories],
  );

  // Trash is a page; Starred and Recent are filters on the page you are on, so
  // the URL says which. A shelf is a filter too, and never shows in Trash.
  const sortParam = searchParams?.get(LIBRARY_QUERY_KEYS.SORT);
  const isRecentView =
    sortParam === LIBRARY_RECENT_SORT_PARAM ||
    sortParam === LIBRARY_RECENT_SORT;
  const place: LibraryPlace | undefined =
    pagePlace === LibraryPlace.TRASH
      ? LibraryPlace.TRASH
      : searchParams?.get(LIBRARY_QUERY_KEYS.STARRED) === 'true'
        ? LibraryPlace.STARRED
        : isRecentView
          ? LibraryPlace.RECENT
          : pagePlace;
  const shelf: LibraryShelf | undefined =
    place === LibraryPlace.TRASH
      ? undefined
      : parseLibraryShelf(searchParams?.get(LIBRARY_QUERY_KEYS.SHELF));

  // Type is a filter rather than a destination, so the noun an empty list uses
  // has to follow the chips the operator can clear, not the route they entered
  // by. Exactly one preset's chip set matching means the list is that type;
  // anything else is a mixed or unfiltered view, which is "assets".
  const activeTypeLabel = useMemo(() => {
    if (categories.length === 0) {
      return undefined;
    }

    const selected = new Set(categories);
    const match = Object.values(LIBRARY_TYPE_PRESETS).find(
      (preset) =>
        preset.categories.length === selected.size &&
        preset.categories.every((category) => selected.has(category)),
    );

    return match?.label;
  }, [categories]);

  // Origin is a filter beside type, shelf and folder. It has no seeded default
  // and no route of its own, so the URL is its only source.
  const origins = useMemo(
    () => parseOrigins(searchParams?.getAll(LIBRARY_QUERY_KEYS.ORIGINS) ?? []),
    [searchParams],
  );

  // Review is a single-value filter like origin: URL-only, no route of its own.
  const review = parseLibraryReviewState(
    searchParams?.get(LIBRARY_QUERY_KEYS.REVIEW),
  );

  // Character is a filter like origin: URL-only, repeatable, no route of its own.
  const characters = useMemo(
    () =>
      parseCharacters(
        searchParams?.getAll(LIBRARY_QUERY_KEYS.CHARACTERS) ?? [],
      ),
    [searchParams],
  );

  // Tags are a filter like origin and character: URL-only and repeatable, so a
  // filtered view can be bookmarked and shared. `tagMatch` only matters once
  // more than one tag is selected and defaults to any.
  const tags = useMemo(
    () => parseTags(searchParams?.getAll(LIBRARY_QUERY_KEYS.TAGS) ?? []),
    [searchParams],
  );
  const tagMatch =
    parseTagMatchMode(searchParams?.get(LIBRARY_QUERY_KEYS.TAG_MATCH)) ??
    TagMatchMode.ANY;

  const folderId = searchParams?.get(LIBRARY_QUERY_KEYS.FOLDER) ?? '';
  const search = searchParams?.get(LIBRARY_QUERY_KEYS.SEARCH) ?? '';
  const viewMode = parseViewMode(
    searchParams?.get(LIBRARY_QUERY_KEYS.VIEW) ?? null,
  );

  // All assets is generated output. Uploads and imports have their own page
  // (`seededOrigins`), so the unfiltered view leaves them out — an origin the
  // operator picks, a shelf, or a folder they filed into always wins.
  const isAllAssets =
    !shelf &&
    !folderId &&
    !seededOrigins &&
    (place === undefined || place === LibraryPlace.ASSETS);

  const defaultSort = LIBRARY_SORT_OPTIONS[0].value;
  const sort = isRecentView ? LIBRARY_RECENT_SORT : (sortParam ?? defaultSort);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const onRefreshCallbackRef = useRef<(() => void) | undefined>(undefined);

  const registerRefresh = useCallback((callback: () => void) => {
    onRefreshCallbackRef.current = callback;
  }, []);

  const handleRefresh = useCallback(() => {
    onRefreshCallbackRef.current?.();
  }, []);

  const pushAxes = useCallback(
    (next: {
      categories?: IngredientCategory[];
      characters?: string[];
      folderId?: string;
      origins?: IngredientOrigin[];
      place?: LibraryBrowserPlace | null;
      review?: LibraryReviewState | null;
      search?: string;
      sort?: string;
      status?: LibraryBrowserStatus | null;
      tagMatch?: TagMatchMode;
      tags?: string[];
      viewMode?: LibraryViewMode;
    }) => {
      const nextCategories = next.categories ?? categories;
      const nextCharacters = next.characters ?? characters;
      const nextFolderId = next.folderId ?? folderId;
      const nextOrigins = next.origins ?? origins;
      const nextReview = 'review' in next ? next.review : review;
      const nextSearch = next.search ?? search;
      const nextSort = next.sort ?? sort;
      const nextTagMatch = next.tagMatch ?? tagMatch;
      const nextTags = next.tags ?? tags;
      const nextViewMode = next.viewMode ?? viewMode;

      const params = new URLSearchParams(searchParams?.toString() ?? '');
      for (const key of [...Object.values(LIBRARY_QUERY_KEYS), 'place', 'page'])
        params.delete(key);

      // One view at a time: Recent, Starred and Trash are places; a shelf
      // replaces a place and the other way round. Trash and the shelves share
      // one status control. Recent is the "recently updated" sort, so picking
      // another sort leaves it and picking that sort enters it.
      let nextPlace: LibraryPlace | undefined = place;
      if ('sort' in next) {
        if (next.sort === LIBRARY_RECENT_SORT) {
          nextPlace = LibraryPlace.RECENT;
        } else if (nextPlace === LibraryPlace.RECENT) {
          nextPlace = undefined;
        }
      }
      let nextShelf: LibraryShelf | undefined = shelf;
      if ('place' in next) {
        nextPlace = next.place ?? undefined;
        if (nextPlace) {
          nextShelf = undefined;
        }
      }
      if ('status' in next) {
        if (next.status === 'trash') {
          nextPlace = LibraryPlace.TRASH;
          nextShelf = undefined;
        } else {
          if (nextPlace === LibraryPlace.TRASH) {
            nextPlace = undefined;
          }
          nextShelf = next.status ?? undefined;
          if (nextShelf) {
            nextPlace = undefined;
          }
        }
      }

      // Admin has no places or shelves, only the type, and the organization
      // and brand pickers keep their params through the rewrite.
      const scopePrefix = isAdminScope ? '' : libraryScopePrefix(pathname);
      const axisRoute = isAdminScope
        ? resolveAdminLibraryAxisRoute(nextCategories)
        : resolveLibraryAxisRoute({
            categories: nextCategories,
            place: nextPlace,
            route: pathname.slice(scopePrefix.length),
            shelf: nextShelf,
          });

      for (const [key, value] of axisRoute.params) {
        params.append(key, value);
      }

      for (const character of nextCharacters) {
        params.append(LIBRARY_QUERY_KEYS.CHARACTERS, character);
      }

      for (const origin of nextOrigins) {
        params.append(LIBRARY_QUERY_KEYS.ORIGINS, origin);
      }

      if (nextReview) {
        params.set(LIBRARY_QUERY_KEYS.REVIEW, nextReview);
      }

      for (const tag of nextTags) {
        params.append(LIBRARY_QUERY_KEYS.TAGS, tag);
      }

      if (nextTags.length > 1 && nextTagMatch === TagMatchMode.ALL) {
        params.set(LIBRARY_QUERY_KEYS.TAG_MATCH, TagMatchMode.ALL);
      }

      if (nextFolderId) {
        params.set(LIBRARY_QUERY_KEYS.FOLDER, nextFolderId);
      }

      if (nextSearch) {
        params.set(LIBRARY_QUERY_KEYS.SEARCH, nextSearch);
      }

      if (nextPlace === LibraryPlace.RECENT) {
        params.set(LIBRARY_QUERY_KEYS.SORT, LIBRARY_RECENT_SORT_PARAM);
      } else if (
        nextSort &&
        nextSort !== defaultSort &&
        nextSort !== LIBRARY_RECENT_SORT
      ) {
        params.set(LIBRARY_QUERY_KEYS.SORT, nextSort);
      }

      params.set(LIBRARY_QUERY_KEYS.VIEW, nextViewMode);

      const queryString = params.toString();
      const nextHref = `${scopePrefix}${axisRoute.route}${
        queryString ? `?${queryString}` : ''
      }`;
      const currentQuery = searchParams?.toString() ?? '';
      const currentHref = `${pathname}${currentQuery ? `?${currentQuery}` : ''}`;

      if (currentHref !== nextHref) {
        router.replace(nextHref, { scroll: false });
      }
    },
    [
      categories,
      characters,
      defaultSort,
      folderId,
      isAdminScope,
      origins,
      pathname,
      place,
      review,
      router,
      search,
      searchParams,
      shelf,
      sort,
      tagMatch,
      tags,
      viewMode,
    ],
  );

  /**
   * Replace the type axis from the multi-select dropdown. One option covers
   * several categories — an edited image is still an image — so the caller
   * expands groups before they arrive here.
   */
  const handleCategoriesChange = useCallback(
    (nextCategories: IngredientCategory[]) => {
      pushAxes({
        categories: Array.from(new Set(nextCategories)),
      });
    },
    [pushAxes],
  );

  const handleClearAllFilters = useCallback(() => {
    pushAxes({
      categories: [],
      characters: [],
      origins: [],
      place: null,
      review: null,
      status: null,
      tags: [],
    });
  }, [pushAxes]);

  const handleCharactersChange = useCallback(
    (nextCharacters: string[]) => {
      pushAxes({ characters: parseCharacters(nextCharacters) });
    },
    [pushAxes],
  );

  const handleOriginsChange = useCallback(
    (nextOrigins: IngredientOrigin[]) => {
      pushAxes({ origins: Array.from(new Set(nextOrigins)) });
    },
    [pushAxes],
  );

  const handleReviewChange = useCallback(
    (nextReview: LibraryReviewState | null) => {
      pushAxes({ review: nextReview });
    },
    [pushAxes],
  );

  const handleTagsChange = useCallback(
    (nextTags: string[]) => {
      pushAxes({ tags: parseTags(nextTags) });
    },
    [pushAxes],
  );

  const handleTagMatchChange = useCallback(
    (nextTagMatch: TagMatchMode) => {
      pushAxes({ tagMatch: nextTagMatch });
    },
    [pushAxes],
  );

  const handleSearchChange = useCallback(
    (value: string) => {
      pushAxes({ search: value });
    },
    [pushAxes],
  );

  const handleSortChange = useCallback(
    (value: string) => {
      pushAxes({ sort: value });
    },
    [pushAxes],
  );

  const handleStatusChange = useCallback(
    (status: LibraryBrowserStatus | null) => {
      pushAxes({ status });
    },
    [pushAxes],
  );

  const handlePlaceChange = useCallback(
    (nextPlace: LibraryBrowserPlace | null) => {
      pushAxes({ place: nextPlace });
    },
    [pushAxes],
  );

  const handleViewModeChange = useCallback(
    (value: LibraryViewMode) => {
      pushAxes({ viewMode: value });
    },
    [pushAxes],
  );

  const handleUpload = useCallback(() => {
    // One chip selected is an unambiguous upload target; anything else lands in
    // the generic bucket and the operator files it afterwards.
    const category =
      categories.length === 1 ? categories[0] : IngredientCategory.INGREDIENT;

    // All assets leaves uploads out, so a fresh upload would vanish from
    // view; follow it to the Imported page instead.
    const showUploads = () => {
      const params = new URLSearchParams(searchParams?.toString() ?? '');
      for (const key of ['page', 'place', 'shelf']) params.delete(key);
      const query = params.toString();
      router.push(
        `${href(APP_ROUTES.LIBRARY.IMPORTED)}${query ? `?${query}` : ''}`,
        { scroll: false },
      );
    };

    openUpload({
      category,
      onComplete: () => (isAllAssets ? showUploads() : handleRefresh()),
      parentId: scope === PageScope.ORGANIZATION ? organizationId : brandId,
      parentModel: scope === PageScope.ORGANIZATION ? 'Organization' : 'Brand',
    });
  }, [
    brandId,
    categories,
    handleRefresh,
    isAllAssets,
    href,
    openUpload,
    organizationId,
    router,
    scope,
    searchParams,
  ]);

  /**
   * `filters` feeds the shared filter chrome; `query` is what actually reaches
   * the API through `useIngredientsLoading`. Status is deliberately absent — a
   * shelf owns the status axis server-side, and with no shelf the API applies
   * `LIBRARY_DEFAULT_STATUSES` itself.
   */
  const filters: IFiltersState = useMemo(
    () => ({
      brand: scope === PageScope.ORGANIZATION ? brandId : '',
      favorite: place === LibraryPlace.STARRED ? 'true' : '',
      folder: folderId,
      format: '',
      model: '',
      provider: '',
      search,
      sort,
      status: '',
      type: '',
    }),
    [brandId, folderId, place, scope, search, sort],
  );

  const query: IFilters = useMemo(() => {
    const next: IFilters = { sort };

    if (categories.length > 0) {
      next.categories = categories;
    }

    if (shelf) {
      next.shelf = shelf;
    }

    if (origins.length > 0) {
      next.origins = origins;
    } else if (seededOrigins) {
      next.origins = [...seededOrigins];
    } else if (isAllAssets) {
      next.origins = [...LIBRARY_OUTPUT_ORIGINS];
    }

    if (characters.length > 0) {
      next.characters = characters;
    }

    if (review) {
      next.review = review;
    }

    if (tags.length > 0) {
      next.tags = tags;

      if (tags.length > 1 && tagMatch === TagMatchMode.ALL) {
        next.tagMatch = TagMatchMode.ALL;
      }
    }

    if (folderId) {
      next.folder = folderId;
    }

    if (search) {
      next.search = search;
    }

    if (place === LibraryPlace.STARRED) {
      next.isFavorite = 'true';
    }

    if (place === LibraryPlace.TRASH) {
      next.isDeleted = 'true';
    }

    if (isStacked && !search && place !== LibraryPlace.TRASH) {
      next.stacks = 'true';
    }

    return next;
  }, [
    categories,
    characters,
    folderId,
    isAllAssets,
    isStacked,
    origins,
    place,
    review,
    search,
    seededOrigins,
    shelf,
    sort,
    tagMatch,
    tags,
  ]);

  const contextValue: IIngredientsContextValue = useMemo(
    () => ({
      activeTypeLabel,
      filters,
      ingredientType: LIBRARY_INGREDIENT_TYPE,
      isRefreshing,
      onRefresh: registerRefresh,
      query,
      setFilters: () => undefined,
      setIngredientType: () => undefined,
      setIsRefreshing,
      setQuery: () => undefined,
      viewMode,
      // The URL is the single source of truth for all three axes, so the
      // context's setters are inert by design — every mutation goes through
      // `pushAxes` and comes back as a re-render from `useSearchParams`.
    }),
    [activeTypeLabel, filters, isRefreshing, query, registerRefresh, viewMode],
  );

  return {
    place,
    shelf,
    categories,
    characters,
    contextValue,
    folderId,
    handleCategoriesChange,
    handleCharactersChange,
    handleClearAllFilters,
    handleOriginsChange,
    handleRefresh,
    handleReviewChange,
    handleSearchChange,
    handleSortChange,
    handlePlaceChange,
    handleStatusChange,
    handleTagMatchChange,
    handleTagsChange,
    handleUpload,
    handleViewModeChange,
    isRefreshing,
    origins,
    review,
    search,
    sort,
    tagMatch,
    tags,
    viewMode,
  };
}
