'use client';

import type { AutoPaginationProps } from '@genfeedai/props/ui/navigation/pagination.props';
import Pagination from '@ui/navigation/pagination/Pagination';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useMemo } from 'react';

function parsePageParam(rawPage: string | null): number {
  const parsed = Number(rawPage);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.floor(parsed);
}

/** URL-driven page navigation using the displayed list's own response totals. */
function AutoPaginationContent({
  showTotal = true,
  totalLabel = 'results',
  totals,
}: AutoPaginationProps) {
  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();

  const currentPage = parsePageParam(searchParams.get('page'));
  const { totalDocs, totalPages } = totals;

  // Preserve active filters on every link href (for hover previews & cmd-click).
  const hrefParams = useMemo(() => {
    const params = new URLSearchParams(searchParamsString);
    params.delete('page');
    const entries = Array.from(params.entries());
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  }, [searchParamsString]);

  // Handle page change while preserving all query parameters
  const handlePageChange = useCallback(
    (page: number) => {
      const params = new URLSearchParams(searchParamsString);

      if (page === 1) {
        // Remove page param if going to page 1
        params.delete('page');
      } else {
        params.set('page', page.toString());
      }

      const queryString = params.toString();
      const newUrl = queryString ? `${pathname}?${queryString}` : pathname;

      replace(newUrl, { scroll: false });
    },
    [pathname, replace, searchParamsString],
  );

  return (
    <Pagination
      currentPage={currentPage}
      hrefParams={hrefParams}
      onPageChange={handlePageChange}
      totalItems={showTotal ? totalDocs : undefined}
      totalLabel={totalLabel}
      totalPages={totalPages}
    />
  );
}

export default function AutoPagination(props: AutoPaginationProps) {
  return (
    <Suspense fallback={null}>
      <AutoPaginationContent {...props} />
    </Suspense>
  );
}
