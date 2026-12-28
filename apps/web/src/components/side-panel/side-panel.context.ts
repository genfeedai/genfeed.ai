'use client';

import type { SidePanelContextValue } from '@genfeedai/props/ui/side-panel.props';
import { createContext, use } from 'react';

/** Apart from its provider, so signed-out pages do not load the panel. */
export const SidePanelContext = createContext<SidePanelContextValue | null>(
  null,
);

/** `null` outside the protected app frame. */
export function useSidePanel(): SidePanelContextValue | null {
  return use(SidePanelContext);
}
