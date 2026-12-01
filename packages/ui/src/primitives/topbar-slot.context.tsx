'use client';

import { createContext, useContext } from 'react';

/**
 * The page-controls slot in the app's top bar. From `md` up the shell has no
 * bar under the top bar: a `SectionTopbar` renders its controls here instead,
 * so each page shows its search, "...", Refresh, filters and main button in
 * the one row with the switchers and the breadcrumb.
 *
 * `null` means "no top bar slot" (phones, or a shell without a top bar), and
 * `SectionTopbar` keeps its own bar; `{ element: null }` means the slot has
 * not mounted yet, and the page paints no bar meanwhile.
 */
export interface TopbarSlotValue {
  element: HTMLElement | null;
}

export const TopbarSlotContext = createContext<TopbarSlotValue | null>(null);

export function useTopbarSlot(): TopbarSlotValue | null {
  return useContext(TopbarSlotContext);
}
