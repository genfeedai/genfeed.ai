'use client';

import type { LayoutProps } from '@genfeedai/props/layout/layout.props';
import SidePanelDetails from './SidePanelDetails';
import SidePanelFrame from './SidePanelFrame';
import { useSidePanel } from './side-panel.context';

/**
 * An Admin page and its side panel. Admin is a control plane without the workspace shell. The
 * panel's only tab is Details: Admin has no brand, and so nothing else to open.
 */
export default function AdminSidePanel({ children }: LayoutProps) {
  return (
    <>
      <div className="contents" inert={useSidePanel()?.isFullWidth}>
        {children}
      </div>
      <SidePanelFrame>
        <SidePanelDetails />
      </SidePanelFrame>
    </>
  );
}
