import type { PaginationProps } from '@genfeedai/props/ui/navigation/pagination.props';
import {
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  Pagination as PaginationPrimitive,
} from '@ui/primitives/pagination';
import type { MouseEvent } from 'react';

type VisiblePageItem = number | 'ellipsis-start' | 'ellipsis-end';

function createPageHref(
  page: number,
  hrefParams?: Record<string, string>,
): string {
  return `?${new URLSearchParams({ ...hrefParams, page: String(page) })}`;
}

function getVisiblePages(
  clampedPage: number,
  totalPages: number,
): readonly VisiblePageItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  if (clampedPage <= 4) {
    return [1, 2, 3, 4, 5, 'ellipsis-end', totalPages];
  }

  if (clampedPage >= totalPages - 3) {
    return [
      1,
      'ellipsis-start',
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }

  return [
    1,
    'ellipsis-start',
    clampedPage - 1,
    clampedPage,
    clampedPage + 1,
    'ellipsis-end',
    totalPages,
  ];
}

function isModifiedClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0
  );
}

export default function Pagination({
  currentPage,
  totalPages,
  onPageChange,
  totalItems,
  totalLabel = 'results',
  hrefParams,
}: PaginationProps) {
  if (totalPages <= 1 && totalItems === undefined) {
    return null;
  }

  const safeTotalPages = Math.max(totalPages, 1);
  const clampedPage = Math.min(Math.max(currentPage, 1), safeTotalPages);
  const isFirstPage = clampedPage === 1;
  const isLastPage = clampedPage === safeTotalPages;
  const visiblePages = getVisiblePages(clampedPage, safeTotalPages);

  const createClickHandler = (targetPage: number) =>
    onPageChange
      ? (event: MouseEvent<HTMLAnchorElement>) => {
          if (isModifiedClick(event)) {
            return;
          }
          event.preventDefault();
          if (targetPage !== clampedPage) {
            onPageChange(targetPage);
          }
        }
      : undefined;

  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-4">
      {totalItems !== undefined ? (
        <p className="text-sm tabular-nums text-muted-foreground">
          {totalItems.toLocaleString('en-US')} {totalLabel}
        </p>
      ) : null}
      {totalPages > 1 ? (
        <PaginationPrimitive className="ml-auto mr-0 inline-flex w-auto justify-end">
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious
                aria-disabled={isFirstPage || undefined}
                className={
                  isFirstPage ? 'pointer-events-none opacity-50' : undefined
                }
                href={
                  isFirstPage
                    ? undefined
                    : createPageHref(clampedPage - 1, hrefParams)
                }
                onClick={
                  isFirstPage ? undefined : createClickHandler(clampedPage - 1)
                }
                tabIndex={isFirstPage ? -1 : undefined}
              />
            </PaginationItem>

            {visiblePages.map((item) => {
              if (typeof item === 'string') {
                return (
                  <PaginationItem key={item}>
                    <PaginationEllipsis />
                  </PaginationItem>
                );
              }

              const isCurrent = item === clampedPage;
              return (
                <PaginationItem key={item}>
                  <PaginationLink
                    className={
                      !onPageChange && isCurrent
                        ? 'pointer-events-none'
                        : undefined
                    }
                    href={createPageHref(item, hrefParams)}
                    isActive={isCurrent}
                    onClick={createClickHandler(item)}
                  >
                    {item}
                  </PaginationLink>
                </PaginationItem>
              );
            })}

            <PaginationItem>
              <PaginationNext
                aria-disabled={isLastPage || undefined}
                className={
                  isLastPage ? 'pointer-events-none opacity-50' : undefined
                }
                href={
                  isLastPage
                    ? undefined
                    : createPageHref(clampedPage + 1, hrefParams)
                }
                onClick={
                  isLastPage ? undefined : createClickHandler(clampedPage + 1)
                }
                tabIndex={isLastPage ? -1 : undefined}
              />
            </PaginationItem>
          </PaginationContent>
        </PaginationPrimitive>
      ) : null}
    </div>
  );
}
