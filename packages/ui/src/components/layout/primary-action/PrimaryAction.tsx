'use client';

import { useOutputPaneHeader } from '@ui/layout/agent-output-layout/output-pane-header.context';
import { usePageHeaderSlot } from '@ui/primitives/page-header-slot.context';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A page's main button. In the shell's page header it sits last of the buttons
 * to the right of the page title; wherever there is no page header (phones, a page without the
 * shell) or the controls belong to an agent output pane, it stays last in the
 * controls. `SubbarControls` wraps its
 * `primaryAction` in this, so a page does not place it by hand.
 */
export default function PrimaryAction({ children }: { children: ReactNode }) {
  const pageHeader = usePageHeaderSlot();
  const outputPaneHeader = useOutputPaneHeader();

  if (!pageHeader || outputPaneHeader) {
    return <>{children}</>;
  }

  return pageHeader.primaryElement
    ? createPortal(children, pageHeader.primaryElement)
    : null;
}
