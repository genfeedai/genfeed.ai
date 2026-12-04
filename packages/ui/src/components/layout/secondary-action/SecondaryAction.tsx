'use client';

import { useOutputPaneHeader } from '@ui/layout/agent-output-layout/output-pane-header.context';
import { usePageHeaderSlot } from '@ui/primitives/page-header-slot.context';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A page's secondary buttons. In the shell's page header they sit to the right
 * of the page title, before the main button; wherever there is no page header
 * (phones, a page without the shell) or the controls belong to an agent output
 * pane, they stay first in the controls. `SubbarControls` wraps its
 * `secondaryActions` in this, so a page does not place them by hand.
 */
export default function SecondaryAction({ children }: { children: ReactNode }) {
  const pageHeader = usePageHeaderSlot();
  const outputPaneHeader = useOutputPaneHeader();

  if (!pageHeader || outputPaneHeader) {
    return <>{children}</>;
  }

  return pageHeader.secondaryElement
    ? createPortal(children, pageHeader.secondaryElement)
    : null;
}
