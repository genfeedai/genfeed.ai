'use client';

import type { WorkspacePanelControls } from '@props/ui/workspace-panel.props';
import { useEffect } from 'react';

/**
 * A panel left on the Context tab closes when the page has nothing to show
 * there. With no selection the topbar offers no Context toggle, so the panel
 * would otherwise stay open with no control to close it. The Chat tab keeps
 * its own toggle and is never closed here.
 */
export function useCloseDetailsWithoutSelection({
  activeView,
  canShowContext,
  close,
}: WorkspacePanelControls): void {
  // use-effect-audit: ignore closes the panel when its Context tab loses its selection
  useEffect(() => {
    if (activeView === 'details' && !canShowContext) {
      close();
    }
  }, [activeView, canShowContext, close]);
}
