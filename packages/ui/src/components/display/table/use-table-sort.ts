'use client';

import type {
  TableColumn,
  TableSortDirection,
} from '@genfeedai/props/ui/display/table.props';
import { useCallback, useMemo, useState } from 'react';
import { hasSortableValues, sortItemsByColumn } from './table-sort';

interface UseTableSortOptions<T> {
  columns: TableColumn<T>[];
  hasGroupHeadings: boolean;
  hideHeader: boolean;
  items: T[];
  onSortChange?: (key: string, direction: TableSortDirection) => void;
  sortDirection: TableSortDirection;
  sortKey?: string;
}

export interface TableSortState<T> {
  activeSortDirection: TableSortDirection;
  activeSortKey?: string;
  handleSort: (key: string) => void;
  isColumnSortable: (column: TableColumn<T>) => boolean;
  sortedItems: T[];
}

function getColumnSortLabel<T>(column: TableColumn<T>): string | undefined {
  return (
    column.sortLabel ??
    (typeof column.header === 'string' ? column.header : undefined)
  );
}

/**
 * Coordinates table sorting in either controlled (server-side) or uncontrolled
 * (client-side) mode. Grouped tables stay in their group order; hidden headers
 * expose no sort buttons.
 */
export function useTableSort<T>({
  columns,
  hasGroupHeadings,
  hideHeader,
  items,
  onSortChange,
  sortDirection,
  sortKey,
}: UseTableSortOptions<T>): TableSortState<T> {
  const isSortControlled = onSortChange !== undefined;
  const [localSort, setLocalSort] = useState<{
    key: string;
    direction: TableSortDirection;
  } | null>(null);

  const canSort = !hideHeader && (isSortControlled || !hasGroupHeadings);
  const activeSortKey = isSortControlled ? sortKey : localSort?.key;
  const activeSortDirection = isSortControlled
    ? sortDirection
    : (localSort?.direction ?? 'asc');

  const isColumnSortable = useCallback(
    (column: TableColumn<T>): boolean => {
      if (!canSort || getColumnSortLabel(column) === undefined) {
        return false;
      }
      if (isSortControlled) {
        return column.sortable === true;
      }
      return column.sortable !== false && hasSortableValues(column, items);
    },
    [canSort, isSortControlled, items],
  );

  const sortedItems = useMemo(() => {
    const column = isSortControlled
      ? undefined
      : columns.find((candidate) => String(candidate.key) === localSort?.key);
    return column && localSort
      ? sortItemsByColumn(items, column, localSort.direction)
      : items;
  }, [columns, isSortControlled, items, localSort]);

  const handleSort = useCallback(
    (key: string) => {
      if (onSortChange) {
        onSortChange(
          key,
          sortKey === key && sortDirection === 'asc' ? 'desc' : 'asc',
        );
        return;
      }

      // asc, then desc, then back to the order the rows arrived in.
      setLocalSort((current) =>
        current?.key !== key
          ? { direction: 'asc', key }
          : current.direction === 'asc'
            ? { direction: 'desc', key }
            : null,
      );
    },
    [onSortChange, sortDirection, sortKey],
  );

  return {
    activeSortDirection,
    activeSortKey,
    handleSort,
    isColumnSortable,
    sortedItems,
  };
}
