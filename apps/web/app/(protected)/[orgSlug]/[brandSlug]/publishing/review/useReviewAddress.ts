import { parsePublishingApprovalsPath } from '@genfeedai/contracts/constants';
import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import type { ReviewAddress } from '@/props/publishing/review-queue.props';
import {
  areReviewFiltersEqual,
  parseReviewFilters,
  type ReviewStatusFilter,
  serializeReviewFilters,
} from './components/review-filters.helpers';

export const DEFAULT_REVIEW_FILTERS: ReviewStatusFilter[] = ['ready'];

/**
 * `/publishing/approvals[/<run>/<item>]?view=all&batch=…&filter=…&approval=…`.
 * A run without an item is the older way to name a batch.
 */
export function readReviewAddress(
  pathname: string,
  params: Pick<URLSearchParams, 'get'>,
): ReviewAddress {
  const path = parsePublishingApprovalsPath(pathname);
  const itemId = path.item ?? params.get('item');
  const requestId = params.get('approval');

  return {
    turboRunId: params.get('batch') ?? (itemId ? null : path.run),
    filters: parseReviewFilters(params.get('filter')) ?? DEFAULT_REVIEW_FILTERS,
    piece: requestId
      ? { id: requestId, kind: 'request', turboRunId: null }
      : itemId
        ? { id: itemId, kind: 'draft', turboRunId: path.run }
        : null,
    view: params.get('view') === 'all' ? 'all' : 'one',
  };
}

/** The address for a state; parameters at their default are left out. */
export function buildReviewHref(
  pathname: string,
  currentParams: URLSearchParams,
  { turboRunId, filters, piece, view }: ReviewAddress,
): string {
  const params = new URLSearchParams(currentParams);
  const setParam = (key: string, value: string | null) => {
    if (value) params.set(key, value);
    else params.delete(key);
  };
  let path = parsePublishingApprovalsPath(pathname).basePath;
  const draft = piece?.kind === 'draft' ? piece : null;
  if (draft?.turboRunId) {
    path += `/${encodeURIComponent(draft.turboRunId)}/${encodeURIComponent(draft.id)}`;
  }
  setParam('item', draft && !draft.turboRunId ? draft.id : null);
  setParam('approval', piece?.kind === 'request' ? piece.id : null);
  setParam('batch', turboRunId);
  setParam('view', view === 'all' ? 'all' : null);
  setParam(
    'filter',
    areReviewFiltersEqual(filters, DEFAULT_REVIEW_FILTERS)
      ? null
      : serializeReviewFilters(filters),
  );

  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * The address is the only record of what the page shows, and it changes only
 * when the reviewer does something. Nothing copies state back into it, so it
 * and the page can never correct each other in a loop.
 */
export function useReviewAddress() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const address = useMemo(
    () => readReviewAddress(pathname, searchParams),
    [pathname, searchParams],
  );

  const changeAddress = useCallback(
    (change: Partial<ReviewAddress>, isNewEntry = false) => {
      // Read from the browser: two changes in one tap must both be kept.
      const url = new URL(window.location.href);
      const href = buildReviewHref(url.pathname, url.searchParams, {
        ...readReviewAddress(url.pathname, url.searchParams),
        ...change,
      });
      if (isNewEntry) window.history.pushState(null, '', href);
      else window.history.replaceState(null, '', href);
    },
    [],
  );

  return { address, changeAddress };
}
