'use client';

import { createContext, useContext } from 'react';

/**
 * Closes the phone drawer the sidebar is in; undefined on desktop, where the
 * sidebar stays. Links close the drawer by themselves. A button that opens
 * something over or behind the drawer has to ask.
 */
export const SidebarCloseContext = createContext<(() => void) | undefined>(
  undefined,
);

export function useSidebarClose(): (() => void) | undefined {
  return useContext(SidebarCloseContext);
}
