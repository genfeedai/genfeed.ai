'use client';
import {
  ContextSidebarPanel,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { ButtonVariant } from '@genfeedai/contracts';
import { EMPTY_STATES } from '@genfeedai/contracts/constants';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  LONG_LINK_LIST_THRESHOLD,
  usePrefetchOnIntent,
} from '@genfeedai/hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import type {
  TableColumn,
  TableProps,
  TableSortDirection,
} from '@genfeedai/props/ui/display/table.props';
import { SkeletonTable } from '@ui/display/skeleton/skeleton';
import {
  readSelectedRowId,
  subscribeToSelectedRowId,
  writeSelectedRowId,
} from '@ui/display/table/row-sidebar-url';
import { TableBodyRow } from '@ui/display/table/TableBodyRow';
import { usePinnedHeader } from '@ui/display/table/use-pinned-header';
import {
  isInteractiveTableTarget,
  useTableDragScroll,
} from '@ui/display/table/use-table-drag-scroll';
import { useTableSort } from '@ui/display/table/use-table-sort';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { focusRingInsetClassName } from '@ui/primitives/focus-ring';
import { ChevronDown, ChevronsUpDown, ChevronUp } from 'lucide-react';
import dynamic from 'next/dynamic';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

const EMPTY_ARRAY: never[] = [];
const TEXT_RIGHT_PATTERN = /(?:^|\s)text-right(?:\s|$)/;
const TEXT_CENTER_PATTERN = /(?:^|\s)text-center(?:\s|$)/;

const Checkbox = dynamic(
  () => import('@ui/primitives/checkbox').then((mod) => mod.Checkbox),
  { ssr: false },
);

function getSortButtonAlignmentClass(columnClassName?: string): string {
  if (!columnClassName) {
    return 'justify-start text-left';
  }
  if (TEXT_RIGHT_PATTERN.test(columnClassName)) {
    return 'justify-end text-right';
  }
  if (TEXT_CENTER_PATTERN.test(columnClassName)) {
    return 'justify-center text-center';
  }
  return 'justify-start text-left';
}

function TableSectionWrapper({
  headingId,
  label,
  children,
}: {
  headingId: string;
  label?: string;
  children: ReactNode;
}) {
  if (!label) {
    return <>{children}</>;
  }

  return (
    <section>
      <div className="mb-3">
        <h2
          className="truncate text-sm font-semibold text-foreground"
          id={headingId}
        >
          {label}
        </h2>
      </div>
      {children}
    </section>
  );
}

function TableFrame({
  children,
  className,
  'data-testid': dataTestId,
  framed,
  overflowClass = 'overflow-hidden',
}: {
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
  framed: boolean;
  overflowClass?: 'overflow-clip' | 'overflow-hidden';
}) {
  return (
    <div
      className={cn(
        'relative bg-card',
        overflowClass,
        framed
          ? 'rounded-card border border-border'
          : 'rounded-none border-0 shadow-none',
        className,
      )}
      data-testid={dataTestId}
    >
      {children}
    </div>
  );
}

interface TableHeaderSectionProps<T> {
  activeSortDirection: TableSortDirection;
  activeSortKey?: string;
  columns: TableColumn<T>[];
  enableDragScroll: boolean;
  hasPinnedHeader: boolean;
  hasRowActions: boolean;
  hideHeader: boolean;
  isColumnSortable: (column: TableColumn<T>) => boolean;
  isCompact: boolean;
  onSelectAll: () => void;
  onSort: (key: string) => void;
  selectAllChecked: boolean | 'indeterminate';
  selectable: boolean;
}

function TableHeaderSection<T>({
  activeSortDirection,
  activeSortKey,
  columns,
  enableDragScroll,
  hasPinnedHeader,
  hasRowActions,
  hideHeader,
  isColumnSortable,
  isCompact,
  onSelectAll,
  onSort,
  selectAllChecked,
  selectable,
}: TableHeaderSectionProps<T>) {
  return (
    <thead
      className={cn(
        // With a select-all checkbox the header row stays so the control is
        // visible and focusable; only the labels go.
        hideHeader && !selectable
          ? 'sr-only'
          : cn(
              'border-b border-border',
              !enableDragScroll && 'sticky',
              hasPinnedHeader ? 'z-20 bg-background' : 'top-0 z-10 bg-card/60',
            ),
      )}
      style={
        hasPinnedHeader
          ? { top: 'var(--pinned-topbar-height, 0px)' }
          : undefined
      }
    >
      <tr className="transition-colors">
        {selectable && (
          <th
            className={cn(
              'text-left align-middle font-medium text-muted-foreground',
              isCompact ? 'w-8 px-2' : 'size-12 px-4',
            )}
            scope="col"
          >
            <Checkbox
              aria-label="Select all rows"
              checked={selectAllChecked}
              name="selectAll"
              onChange={onSelectAll}
            />
          </th>
        )}
        {columns.map((column) => {
          const columnKey = String(column.key);
          const isColumnSortableNow = isColumnSortable(column);
          const isActiveSort = activeSortKey === columnKey;
          const SortIcon = isActiveSort
            ? activeSortDirection === 'asc'
              ? ChevronUp
              : ChevronDown
            : ChevronsUpDown;

          return (
            <th
              key={columnKey}
              aria-sort={
                isColumnSortableNow && isActiveSort
                  ? activeSortDirection === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : undefined
              }
              className={cn(
                hideHeader && 'sr-only',
                'h-10 select-none text-left align-middle text-xs font-medium uppercase tracking-label text-muted-foreground',
                // A sortable header hands its padding to the button so the
                // click target and focus ring span the whole cell.
                isColumnSortableNow ? 'p-0' : isCompact ? 'px-2' : 'px-4',
                column.className,
              )}
              scope="col"
            >
              {isColumnSortableNow ? (
                <Button
                  ariaLabel={column.sortLabel}
                  className={cn(
                    'group flex h-10 w-full items-center gap-1 text-xs font-medium tracking-label text-muted-foreground hover:text-foreground',
                    getSortButtonAlignmentClass(column.className),
                    focusRingInsetClassName,
                    isCompact ? 'px-2' : 'px-4',
                  )}
                  onClick={() => onSort(columnKey)}
                  textTransform="uppercase"
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                >
                  {column.header}
                  <SortIcon
                    aria-hidden="true"
                    className={cn(
                      'size-3.5 shrink-0 transition-opacity',
                      isActiveSort
                        ? 'opacity-100'
                        : 'opacity-40 group-hover:opacity-80',
                    )}
                  />
                </Button>
              ) : (
                column.header
              )}
            </th>
          );
        })}

        {hasRowActions && (
          <th
            aria-label="Actions"
            className={cn('w-0 p-0', hideHeader && 'sr-only')}
            scope="col"
          />
        )}
      </tr>
    </thead>
  );
}

export default function AppTable<T>({
  items: incomingItems = EMPTY_ARRAY,
  isLoading = false,
  error,
  columns,
  actions = EMPTY_ARRAY,
  renderRowActions,
  framed = true,
  density = 'comfortable',
  enableDragScroll = false,

  getRowKey,
  getRowClassName,
  label,
  ariaLabel,
  scrollAriaLabel,
  emptyLabel = EMPTY_STATES.DEFAULT,
  empty,
  emptyState,

  selectable = false,
  selectedIds = EMPTY_ARRAY,
  onSelectionChange,
  getItemId,
  getRowLink,
  rowSidebar,
  onRowClick,
  activeRowId,
  renderExpandedRow,
  hideHeader = false,
  isPaginated = false,
  isHeaderPinned,
  getGroupHeading,
  sortKey,
  sortDirection = 'asc',
  onSortChange,
}: TableProps<T>) {
  const headingId = useId();
  const isCompact = density === 'compact';
  const getIntentProps = usePrefetchOnIntent();
  const hasRowActions = actions.length > 0 || renderRowActions !== undefined;
  const scrollRegionLabel =
    scrollAriaLabel?.trim() || ariaLabel?.trim() || label?.trim();
  const frameRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const dragScrollHandlers = useTableDragScroll(enableDragScroll);

  // A reload (sort, filter, page) keeps the rows on screen until the new ones
  // arrive. Swapping the table for its skeleton would unmount the row sidebar
  // and make the page jump; the skeleton is for the first load only.
  const settledItemsRef = useRef<T[]>(incomingItems);
  if (!isLoading || incomingItems.length > 0) {
    settledItemsRef.current = incomingItems;
  }
  const items = settledItemsRef.current;
  const isRefreshing = isLoading && items.length > 0;

  const hasPinnedHeader = usePinnedHeader({
    frameRef,
    hasHeader: !hideHeader,
    isCompact,
    isDragScroll: enableDragScroll,
    isHeaderPinned,
    rowCount: items.length,
    tableRef,
  });

  // Every row link prefetches on visibility, so a long list would queue a
  // request per row ahead of the shell's own destinations. Past the threshold
  // a row prepares its page when pointed at or focused instead.
  const rowIntentProps =
    getRowLink !== undefined && items.length > LONG_LINK_LIST_THRESHOLD
      ? getIntentProps
      : undefined;

  // A row clicked here is a user pick. Without one, the row named in the URL
  // is restored as the page's own pick: it opens the desktop panel but not the
  // phone drawer.
  const [clickedRowId, setClickedRowId] = useState<string | null>(null);
  const restoredRowId = useSyncExternalStore(
    subscribeToSelectedRowId,
    readSelectedRowId,
    () => null,
  );
  const sidebarRowId =
    clickedRowId ?? (rowSidebar !== undefined ? restoredRowId : null);
  const sidebarOrigin = clickedRowId !== null ? 'user' : 'automatic';
  // The open record stays open when a reload moves it off the visible rows.
  const sidebarItemRef = useRef<T | null>(null);
  const visibleSidebarItem =
    rowSidebar && sidebarRowId !== null
      ? (items.find((item) => rowSidebar.getId(item) === sidebarRowId) ?? null)
      : null;
  if (visibleSidebarItem !== null || sidebarRowId === null) {
    sidebarItemRef.current = visibleSidebarItem;
  }
  const sidebarItem =
    rowSidebar &&
    sidebarRowId !== null &&
    sidebarItemRef.current !== null &&
    rowSidebar.getId(sidebarItemRef.current) === sidebarRowId
      ? sidebarItemRef.current
      : null;

  const contextSidebar = useContextSidebar();
  // Closing the panel collapses it and keeps the row selected, so the topbar
  // Context toggle stays and can bring it back. Picking the row again reopens
  // a collapsed panel (the same selection never reopens it on its own).
  const isSidebarOpen = Boolean(
    contextSidebar?.isOpen || contextSidebar?.isMobileOpen,
  );
  const onActivateRow = rowSidebar
    ? (item: T) => {
        const id = rowSidebar.getId(item);
        setClickedRowId(id);
        writeSelectedRowId(id);
        contextSidebar?.reveal();
      }
    : onRowClick;

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  const selectAllChecked: boolean | 'indeterminate' = useMemo(() => {
    if (!selectable || !getItemId || items.length === 0) {
      return false;
    }
    let selectedOnPage = 0;
    for (const item of items) {
      if (selectedIdSet.has(getItemId(item))) {
        selectedOnPage += 1;
      }
    }
    if (selectedOnPage === 0) {
      return false;
    }
    return selectedOnPage === items.length ? true : 'indeterminate';
  }, [getItemId, items, selectable, selectedIdSet]);

  const handleSelectAll = useCallback(() => {
    if (!onSelectionChangeRef.current || !getItemId) {
      return;
    }

    const pageIds = items.map((item) => getItemId(item));
    const pageIdSet = new Set(pageIds);
    const allSelected =
      pageIds.length > 0 && pageIds.every((id) => selectedIdSet.has(id));

    if (allSelected) {
      onSelectionChangeRef.current(
        selectedIds.filter((id) => !pageIdSet.has(id)),
      );
    } else {
      const next = [...selectedIds];
      for (const id of pageIds) {
        if (!selectedIdSet.has(id)) {
          next.push(id);
        }
      }
      onSelectionChangeRef.current(next);
    }
  }, [getItemId, items, selectedIds, selectedIdSet]);

  const handleSelectItem = useCallback(
    (item: T) => {
      if (!onSelectionChangeRef.current || !getItemId) {
        return;
      }

      const itemId = getItemId(item);
      if (selectedIdSet.has(itemId)) {
        onSelectionChangeRef.current(selectedIds.filter((id) => id !== itemId));
      } else {
        onSelectionChangeRef.current([...selectedIds, itemId]);
      }
    },
    [getItemId, selectedIds, selectedIdSet],
  );

  const handleRowClick = useCallback(
    (item: T, event: MouseEvent<HTMLTableRowElement>) => {
      if (!onActivateRow || isInteractiveTableTarget(event.target)) {
        return;
      }
      onActivateRow(item);
    },
    [onActivateRow],
  );

  const handleRowKeyDown = useCallback(
    (item: T, event: KeyboardEvent<HTMLTableRowElement>) => {
      if (
        !onActivateRow ||
        (event.key !== 'Enter' && event.key !== ' ') ||
        isInteractiveTableTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      onActivateRow(item);
    },
    [onActivateRow],
  );

  const {
    activeSortDirection,
    activeSortKey,
    handleSort,
    isColumnSortable,
    sortedItems,
  } = useTableSort({
    columns,
    hasGroupHeadings: getGroupHeading !== undefined,
    hideHeader: hideHeader || (isPaginated && !onSortChange),
    items,
    onSortChange,
    sortDirection,
    sortKey,
  });

  const columnCount =
    columns.length + (selectable ? 1 : 0) + (hasRowActions ? 1 : 0);

  if (isLoading && !isRefreshing) {
    // Shared list loading contract: table skeleton in the same card chrome as
    // empty/list so height does not clip when the fetch settles.
    // SkeletonTable already owns the card shell — do not wrap it again.
    return (
      <TableSectionWrapper headingId={headingId} label={label}>
        <SkeletonTable
          className={framed ? undefined : 'rounded-none border-0 shadow-none'}
          columns={Math.max(columns.length, 1)}
          rows={Math.max(items.length, 6)}
        />
      </TableSectionWrapper>
    );
  }

  if (error && items.length === 0) {
    return (
      <TableSectionWrapper headingId={headingId} label={label}>
        <TableFrame className="w-full" framed={framed}>
          <ErrorFallback
            description={error.description}
            resetErrorBoundary={error.onRetry}
            title={error.title}
          />
        </TableFrame>
      </TableSectionWrapper>
    );
  }

  if (items.length === 0) {
    return (
      <TableSectionWrapper headingId={headingId} label={label}>
        <TableFrame
          className="w-full"
          data-testid="table-empty"
          framed={framed}
        >
          {emptyState ?? (
            <EmptyState
              action={empty?.action}
              className="w-full"
              description={empty?.description}
              icon={empty?.icon}
              preview="rows"
              previewColumns={columns
                .map((column) => column.header)
                .filter(
                  (header): header is string => typeof header === 'string',
                )}
              title={empty?.title ?? emptyLabel}
            />
          )}
        </TableFrame>
      </TableSectionWrapper>
    );
  }

  return (
    <TableSectionWrapper headingId={headingId} label={label}>
      <TableFrame
        framed={framed}
        overflowClass={hasPinnedHeader ? 'overflow-clip' : 'overflow-hidden'}
      >
        {error ? (
          <ErrorFallback
            compact
            description={error.description}
            resetErrorBoundary={error.onRetry}
            title={error.title}
          />
        ) : null}
        <div
          ref={frameRef}
          {...(enableDragScroll
            ? {
                'aria-label': scrollRegionLabel,
                role: scrollRegionLabel ? 'region' : undefined,
                tabIndex: 0,
              }
            : {})}
          className={cn(
            hasPinnedHeader ? undefined : 'overflow-x-auto',
            enableDragScroll &&
              cn(
                focusRingInsetClassName,
                'data-[dragging=true]:cursor-grabbing data-[dragging=true]:select-none',
              ),
          )}
          {...dragScrollHandlers}
        >
          <table
            ref={tableRef}
            aria-busy={isRefreshing || undefined}
            aria-label={ariaLabel}
            aria-labelledby={!ariaLabel && label ? headingId : undefined}
            className={cn(
              'w-full caption-bottom border-collapse',
              isCompact && 'min-w-[56rem]',
            )}
          >
            <TableHeaderSection
              activeSortDirection={activeSortDirection}
              activeSortKey={activeSortKey}
              columns={columns}
              enableDragScroll={enableDragScroll}
              hasPinnedHeader={hasPinnedHeader}
              hasRowActions={hasRowActions}
              hideHeader={hideHeader}
              isColumnSortable={isColumnSortable}
              isCompact={isCompact}
              onSelectAll={handleSelectAll}
              onSort={handleSort}
              selectAllChecked={selectAllChecked}
              selectable={selectable}
            />

            <tbody className="divide-y divide-border">
              {sortedItems.map((item, index) => {
                const itemId = getItemId ? getItemId(item) : '';
                const isSelected = itemId !== '' && selectedIdSet.has(itemId);
                const rowLink = getRowLink?.(item);
                // With a sidebar the link moves onto the name; the row opens
                // the sidebar. Without one the whole row is the link.
                const coverLink = rowSidebar ? undefined : rowLink;
                const nameLink = rowSidebar ? rowLink : undefined;
                const isSidebarRow =
                  (rowSidebar !== undefined &&
                    isSidebarOpen &&
                    sidebarRowId === rowSidebar.getId(item)) ||
                  (activeRowId != null &&
                    getItemId !== undefined &&
                    itemId === activeRowId);
                const rowKey = getRowKey ? getRowKey(item, index) : index;
                const groupHeading = getGroupHeading?.(item) ?? null;
                const previousGroupHeading =
                  index > 0
                    ? (getGroupHeading?.(sortedItems[index - 1]) ?? null)
                    : null;
                const showsGroupHeading =
                  groupHeading !== null &&
                  groupHeading.key !== previousGroupHeading?.key;

                return (
                  <TableBodyRow
                    key={rowKey}
                    actions={actions}
                    CheckboxComponent={Checkbox}
                    columnCount={columnCount}
                    columns={columns}
                    coverLink={coverLink}
                    expandedContent={renderExpandedRow?.(item)}
                    groupHeadingContent={
                      showsGroupHeading ? groupHeading?.content : undefined
                    }
                    hasRowActions={hasRowActions}
                    index={index}
                    isActivatable={onActivateRow !== undefined}
                    isCompact={isCompact}
                    isSelected={isSelected}
                    isSidebarRow={isSidebarRow}
                    item={item}
                    itemId={itemId}
                    nameLink={nameLink}
                    onRowClick={handleRowClick}
                    onRowKeyDown={handleRowKeyDown}
                    onSelectItem={handleSelectItem}
                    renderRowActions={renderRowActions}
                    rowClassName={getRowClassName?.(item)}
                    rowIntentProps={rowIntentProps}
                    selectable={selectable}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </TableFrame>
      {rowSidebar ? (
        <ContextSidebarPanel
          onClose={() => undefined}
          selection={
            sidebarItem
              ? {
                  hasOwnTitle: rowSidebar.hasOwnTitle,
                  id: rowSidebar.getId(sidebarItem),
                  kind: rowSidebar.kind,
                  origin: sidebarOrigin,
                  subtitle: rowSidebar.getSubtitle?.(sidebarItem),
                  title: rowSidebar.getTitle(sidebarItem),
                }
              : null
          }
        >
          {sidebarItem ? rowSidebar.render(sidebarItem) : null}
        </ContextSidebarPanel>
      ) : null}
    </TableSectionWrapper>
  );
}
