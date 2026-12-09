'use client';

import { type RefObject, useLayoutEffect, useState } from 'react';

/**
 * A table shorter than this keeps its header in the flow: it never scrolls out
 * of sight, so a pinned copy would only add a second layer.
 */
export const PINNED_HEADER_MIN_ROWS = 10;

interface PinnedHeaderOptions {
  /** `true` or `false` forces the choice; leave it out to pin long tables. */
  isHeaderPinned?: boolean;
  hasHeader: boolean;
  isDragScroll: boolean;
  isCompact: boolean;
  rowCount: number;
  frameRef: RefObject<HTMLElement | null>;
  tableRef: RefObject<HTMLTableElement | null>;
}

/**
 * Whether the column header sticks under the page header while the rows
 * scroll. `position: sticky` only reaches the page's scroller when the table's
 * own wrapper does not scroll, so a pinned table gives up its horizontal
 * scroll. A table whose columns do not fit its width keeps that scroll and an
 * unpinned header instead of clipping columns.
 */
export function usePinnedHeader({
  frameRef,
  hasHeader,
  isCompact,
  isDragScroll,
  isHeaderPinned,
  rowCount,
  tableRef,
}: PinnedHeaderOptions): boolean {
  const isAuto = isHeaderPinned === undefined;
  const hasRows = rowCount > 0;
  const [fitsWidth, setFitsWidth] = useState(true);

  useLayoutEffect(() => {
    if (!isAuto || !hasRows) {
      return;
    }
    const frame = frameRef.current;
    const table = tableRef.current;
    if (!frame || !table) {
      return;
    }

    const measure = () => {
      setFitsWidth(table.offsetWidth <= frame.clientWidth + 1);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(table);
    return () => observer.disconnect();
  }, [frameRef, hasRows, isAuto, tableRef]);

  if (isDragScroll) {
    return false;
  }
  if (!isAuto) {
    return isHeaderPinned;
  }
  return (
    hasHeader && !isCompact && rowCount > PINNED_HEADER_MIN_ROWS && fitsWidth
  );
}
