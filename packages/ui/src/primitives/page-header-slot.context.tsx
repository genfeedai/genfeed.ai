'use client';

import { createContext, useContext } from 'react';

/**
 * Where a page's title and controls render. From `md` up the shell has a page
 * header at the top of the page: the title on the left with every button of
 * the page to the right of it (the "..." menu and Refresh, the secondary
 * actions, the main button last), then one full-width row for the page's
 * search with its Filters, and the views and date range. A `SectionTopbar`
 * renders into these elements instead of painting a bar of its own.
 *
 * `null` means "no page header" (phones, or a shell without one), and
 * `SectionTopbar` keeps its own bar. An element is `null` until it mounts, and
 * the page paints nothing meanwhile.
 */
export interface PageHeaderSlotValue {
  /** The page's title, left of the first row. */
  titleElement: HTMLElement | null;
  /** The "..." menu and Refresh, first of the buttons right of the title. */
  iconActionsElement: HTMLElement | null;
  /** The page's secondary buttons, right of the title. */
  secondaryElement: HTMLElement | null;
  /**
   * The page's tabs, Filters, views and date range when it has no search:
   * they sit right of the title with its buttons, not on a row of their own.
   */
  controlsElement: HTMLElement | null;
  /** The page's main button, last right of the title. */
  primaryElement: HTMLElement | null;
  /** The full-width row under the title: search, Filters, views, date range. */
  toolsElement: HTMLElement | null;
}

export const PageHeaderSlotContext = createContext<PageHeaderSlotValue | null>(
  null,
);

export function usePageHeaderSlot(): PageHeaderSlotValue | null {
  return useContext(PageHeaderSlotContext);
}
