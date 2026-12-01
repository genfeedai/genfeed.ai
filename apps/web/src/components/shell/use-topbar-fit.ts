'use client';

import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

/**
 * Where the top bar's breadcrumb goes so nothing overlaps:
 * - `center`: centred in the row (both sides fit around it)
 * - `inline`: right after the switchers (the row fits, but not centred)
 * - `hidden`: out of the row (the switchers and controls need the room)
 */
export type TopbarBreadcrumbFit = 'center' | 'inline' | 'hidden';

/** Gaps and padding between the three groups of the row. */
const ROW_GAPS_PX = 48;

/** The width a group's children need, whatever width the grid gives it. */
function contentWidth(element: HTMLElement): number {
  const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
  const children = Array.from(element.children).filter(
    (child) => child.getBoundingClientRect().width > 0,
  );
  const widths = children.reduce(
    (sum, child) => sum + child.getBoundingClientRect().width,
    0,
  );
  return widths + gap * Math.max(0, children.length - 1);
}

export function fitTopbarBreadcrumb({
  breadcrumb,
  leading,
  row,
  trailing,
}: {
  breadcrumb: number;
  leading: number;
  row: number;
  trailing: number;
}): TopbarBreadcrumbFit {
  if (Math.max(leading, trailing) * 2 + breadcrumb + ROW_GAPS_PX <= row) {
    return 'center';
  }
  if (leading + trailing + breadcrumb + ROW_GAPS_PX <= row) {
    return 'inline';
  }
  return 'hidden';
}

type TopbarFitRefs = {
  breadcrumbRef: RefObject<HTMLDivElement | null>;
  leadingRef: RefObject<HTMLDivElement | null>;
  rowRef: RefObject<HTMLDivElement | null>;
  trailingRef: RefObject<HTMLDivElement | null>;
};

/** Measures the top bar row and decides where its breadcrumb fits. */
export function useTopbarFit(): TopbarFitRefs & { fit: TopbarBreadcrumbFit } {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const leadingRef = useRef<HTMLDivElement | null>(null);
  const breadcrumbRef = useRef<HTMLDivElement | null>(null);
  const trailingRef = useRef<HTMLDivElement | null>(null);
  const [fit, setFit] = useState<TopbarBreadcrumbFit>('center');

  // use-effect-audit: ignore measures the row with ResizeObserver and MutationObserver
  useLayoutEffect(() => {
    const row = rowRef.current;
    const leading = leadingRef.current;
    const breadcrumb = breadcrumbRef.current;
    const trailing = trailingRef.current;
    if (
      !row ||
      !leading ||
      !breadcrumb ||
      !trailing ||
      typeof ResizeObserver === 'undefined'
    ) {
      return;
    }
    const measure = () => {
      // Not laid out (hidden, or no layout engine): keep the last answer.
      if (row.clientWidth === 0) {
        return;
      }
      setFit(
        fitTopbarBreadcrumb({
          breadcrumb: breadcrumb.getBoundingClientRect().width,
          leading: contentWidth(leading),
          row: row.clientWidth,
          trailing: contentWidth(trailing),
        }),
      );
    };
    measure();
    const resizeObserver = new ResizeObserver(measure);
    for (const element of [row, leading, breadcrumb, trailing]) {
      resizeObserver.observe(element);
    }
    // Page controls arrive through a portal, after the row has mounted.
    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(trailing, { childList: true, subtree: true });
    return () => {
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, []);

  return { breadcrumbRef, fit, leadingRef, rowRef, trailingRef };
}
