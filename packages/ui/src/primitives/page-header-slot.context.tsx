'use client';

import { createContext, useContext } from 'react';

/**
 * Where a page's title and controls render. From `md` up the shell has a page
 * header at the top of the page: the title on the left, the page's main button
 * on the right of it, then one row for the page's search, Filters, views, date
 * range and Refresh. A `SectionTopbar` renders into these elements instead of
 * painting a bar of its own.
 *
 * `null` means "no page header" (phones, or a shell without one), and
 * `SectionTopbar` keeps its own bar. An element is `null` until it mounts, and
 * the page paints nothing meanwhile.
 */
export interface PageHeaderSlotValue {
  /** The page's title, left of the first row. */
  titleElement: HTMLElement | null;
  /** The page's main button, right of the title. */
  primaryElement: HTMLElement | null;
  /** The controls row under the title. */
  toolsElement: HTMLElement | null;
}

export const PageHeaderSlotContext = createContext<PageHeaderSlotValue | null>(
  null,
);

export function usePageHeaderSlot(): PageHeaderSlotValue | null {
  return useContext(PageHeaderSlotContext);
}
