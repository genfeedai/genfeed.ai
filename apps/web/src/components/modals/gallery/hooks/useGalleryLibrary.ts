'use client';

import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { type IngredientOrigin, IngredientStatus } from '@genfeedai/contracts';
import { ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type {
  IIngredient,
  IPaginatedResponse,
  IQueryParams,
} from '@genfeedai/contracts/interfaces';
import type {
  UseGalleryLibraryProps,
  UseGalleryLibraryReturn,
} from '@genfeedai/props/modals/modal-gallery.props';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import {
  isViewerQueryKey,
  viewerKeyPart,
} from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';

import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

/** Newest first, the Library's default order. */
export const GALLERY_LIBRARY_DEFAULT_SORT = 'createdAt: -1';

const GALLERY_LIBRARY_QUERY_KEY = 'gallery-library';

/**
 * Only finished assets can be attached: a processing render has no file yet and
 * a failed one never will.
 */
const PICKABLE_STATUSES: readonly IngredientStatus[] = [
  IngredientStatus.UPLOADED,
  IngredientStatus.GENERATED,
  IngredientStatus.VALIDATED,
];

const EMPTY_ITEMS: IIngredient[] = [];

type NextPage = { cursor: string } | { page: number } | null;

function createIngredientsService(token: string): IngredientsService {
  return IngredientsService.getInstance('ingredients', token);
}

function resolveNextPage(result: IPaginatedResponse<IIngredient>): NextPage {
  if (result.nextCursor) {
    return { cursor: result.nextCursor };
  }
  if (result.nextCursor === undefined && result.hasNext) {
    return { page: result.page + 1 };
  }
  return null;
}

/**
 * The picker's view of the Library: the same `GET /ingredients` list the
 * Library page reads, pinned to one category, with the search, origin,
 * starred and sort axes held in local state instead of the URL.
 *
 * The first page is cached per brand, category and filters, so a reopened
 * picker paints its grid at once and refreshes it in the background, and a
 * new search or filter keeps the current tiles until its own rows land.
 */
export function useGalleryLibrary({
  category,
  isOpen,
}: UseGalleryLibraryProps): UseGalleryLibraryReturn {
  const { brandId } = useBrand();
  const queryClient = useQueryClient();
  const { userId, orgId } = useAuthIdentity();
  const [search, setSearch] = useState('');
  const [origins, setOrigins] = useState<IngredientOrigin[]>([]);
  const [isStarredOnly, setIsStarredOnly] = useState(false);
  const [sort, setSort] = useState(GALLERY_LIBRARY_DEFAULT_SORT);

  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const getIngredientsService = useAuthedService(createIngredientsService);

  const trimmedSearch = search.trim();
  const query = useMemo<IQueryParams>(
    () => ({
      categories: [category],
      limit: ITEMS_PER_PAGE * 2,
      paging: 'cursor',
      sort,
      status: [...PICKABLE_STATUSES],
      ...(brandId && { brand: brandId }),
      ...(origins.length > 0 && { origins }),
      ...(isStarredOnly && { isFavorite: 'true' }),
      ...(trimmedSearch && { search: trimmedSearch }),
    }),
    [brandId, category, isStarredOnly, origins, sort, trimmedSearch],
  );

  const gallery = useInfiniteQuery({
    enabled: isOpen && Boolean(userId),
    queryKey: [
      GALLERY_LIBRARY_QUERY_KEY,
      brandId ?? null,
      category,
      query,
      viewerKeyPart(userId, orgId),
    ],
    placeholderData: (previous, previousQuery) => {
      const key = previousQuery?.queryKey;
      return key &&
        key[1] === (brandId ?? null) &&
        key[2] === category &&
        isViewerQueryKey(key, userId, orgId)
        ? previous
        : undefined;
    },
    initialPageParam: null as NextPage,
    queryFn: async ({ pageParam, signal }) => {
      const service = await getIngredientsService();
      return service.findAllPage({ ...query, ...pageParam }, signal);
    },
    getNextPageParam: resolveNextPage,
  });
  const items = useMemo(() => {
    if (!gallery.data) return EMPTY_ITEMS;
    const seen = new Set<string>();
    return gallery.data.pages.flatMap((page) =>
      page.items.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      }),
    );
  }, [gallery.data]);

  // Only a read with nothing to show says so; a failed background refresh
  // keeps the grid on screen.
  const firstPageError = gallery.error;
  const hasFirstPage = gallery.data !== undefined;
  // use-effect-audit: ignore reports a failed load to the logger or a notification
  useEffect(() => {
    if (!firstPageError || hasFirstPage) {
      return;
    }
    logger.error('Failed to load the gallery Library', firstPageError);
    notificationsService.error('Failed to load the Library');
  }, [firstPageError, hasFirstPage, notificationsService]);

  const { fetchNextPage, hasNextPage, isFetching, isPlaceholderData } = gallery;
  const loadMore = useCallback(async () => {
    if (!hasNextPage || isPlaceholderData || isFetching) return;
    const result = await fetchNextPage({ cancelRefetch: false });
    if (result.isFetchNextPageError) {
      logger.error('Failed to load more of the gallery Library', result.error);
      notificationsService.error('Failed to load more from the Library');
    }
  }, [
    fetchNextPage,
    hasNextPage,
    isFetching,
    isPlaceholderData,
    notificationsService,
  ]);

  const onClearFilters = useCallback(() => {
    setOrigins([]);
    setIsStarredOnly(false);
    setSort(GALLERY_LIBRARY_DEFAULT_SORT);
  }, []);

  // An upload lands on the first page: every cached filter of the picker goes
  // stale, and the open one re-reads with its tiles kept on screen.
  const onRefresh = useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: [GALLERY_LIBRARY_QUERY_KEY],
    });
  }, [queryClient]);

  // A reopened picker starts from the whole Library again.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (!isOpen) {
      setSearch('');
      onClearFilters();
    }
  }

  return {
    // The previous filter's tiles stay only until the new ones land; they are
    // never paged further.
    hasMore: !isPlaceholderData && hasNextPage,
    isLoading: isOpen && gallery.isLoading,
    isLoadingMore: gallery.isFetchingNextPage,
    isStarredOnly,
    items,
    loadMore,
    onClearFilters,
    onOriginsChange: setOrigins,
    onRefresh,
    onSearchChange: setSearch,
    onSortChange: setSort,
    onStarredOnlyChange: setIsStarredOnly,
    origins,
    search,
    sort,
  };
}
