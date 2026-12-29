import { useBrand } from '@contexts/user/brand-context/brand-context';
import { type LibraryElementKind, PageScope } from '@genfeedai/contracts';
import {
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { IPaginatedResponse } from '@genfeedai/contracts/interfaces';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { LibraryElementsService } from '@services/content/library-elements.service';
import { PersonasService } from '@services/content/personas.service';
import { logger } from '@services/core/logger.service';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect } from 'react';
import type {
  ReferenceRow,
  ReferencesList,
  ReferencesListServices,
} from '@/props/characters/library-elements.props';

/** Every cached page of the References list; saves re-read them by this key. */
export const REFERENCES_QUERY_KEY = 'library-references';
const EMPTY_REFERENCES: ReferenceRow[] = [];

function createServices(token: string): ReferencesListServices {
  return {
    elements: LibraryElementsService.getInstance(token),
    personas: PersonasService.getInstance(token),
  };
}

/**
 * One server page of the References table: the brand's characters, locations,
 * styles and props, or every brand's characters on the organization page. The
 * page number lives in the URL.
 */
export function useReferencesList(
  scope: PageScope.BRAND | PageScope.ORGANIZATION,
  kinds: readonly LibraryElementKind[],
  search: string,
): ReferencesList {
  const isOrganizationScope = scope === PageScope.ORGANIZATION;
  const { brandId, organizationId } = useBrand();
  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  const isEnabled = Boolean(isOrganizationScope ? organizationId : brandId);

  // Cached per viewer, brand, filter and page: coming back paints the last
  // page at once, and a new page keeps the current rows while it loads.
  const scopeKey = [
    REFERENCES_QUERY_KEY,
    organizationId || null,
    isOrganizationScope ? 'organization' : brandId || null,
  ];
  const query = useAuthedQuery<
    ReferencesListServices,
    IPaginatedResponse<ReferenceRow>
  >({
    enabled: isEnabled,
    keepPreviousDataWithin: scopeKey,
    queryFn: async ({ elements, personas }, signal) => {
      const paging = { limit: ITEMS_PER_PAGE, page: currentPage };
      try {
        if (isOrganizationScope) {
          const page = await personas.listCharactersPage(
            { ...paging, allBrands: true, search },
            signal,
          );
          return {
            ...page,
            items: page.items.map((character) => ({
              ...character,
              kind: 'CHARACTER' as const,
            })),
          };
        }
        const page = await elements.listPage(
          { ...paging, kind: kinds, q: search },
          signal,
        );
        return {
          ...page,
          items: page.items.map(({ coverIngredientId, ...row }) => ({
            ...row,
            avatarIngredientId: coverIngredientId,
          })),
        };
      } catch (error) {
        if (!signal.aborted) {
          logger.error('Failed to load references', error);
        }
        throw error;
      }
    },
    queryKey: [...scopeKey, { kinds, page: currentPage, search }],
    service: createServices,
  });

  const goToPage = useCallback(
    (page: number) => {
      const params = new URLSearchParams(searchParams);
      params.delete('page');
      if (page > 1) {
        params.set('page', String(page));
      }
      const next = params.toString();
      if (next !== searchParams.toString()) {
        replace(next ? `${pathname}?${next}` : pathname, { scroll: false });
      }
    },
    [pathname, replace, searchParams],
  );
  const resetPage = useCallback(() => goToPage(1), [goToPage]);

  const page = query.data;
  const lastPage = Math.max(1, page?.totalPages ?? 1);
  const isPastLastPage =
    page !== undefined && !query.isPlaceholderData && currentPage > lastPage;
  // Removing the only row of the last page leaves nothing there to show.
  // use-effect-audit: ignore redirects the route in the router
  useEffect(() => {
    if (isPastLastPage) {
      goToPage(lastPage);
    }
  }, [goToPage, isPastLastPage, lastPage]);

  return {
    isLoadFailed: query.isError && page === undefined,
    isLoading: isEnabled && query.isPending,
    pageTotals: page
      ? { totalDocs: page.total, totalPages: page.totalPages }
      : EMPTY_PAGE_TOTALS,
    references: page?.items ?? EMPTY_REFERENCES,
    resetPage,
    retry: () => void query.refetch(),
  };
}
