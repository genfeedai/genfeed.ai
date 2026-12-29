'use client';

import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ReactElement } from 'react';
import { WorkspaceContextSidebarRail } from '@/components/workspace-shell/WorkspaceContextSidebar';

/**
 * The detail panel of a selected row (a skill, a source, a key). The app's own
 * panel sits behind the dialog, so the modal carries its own, to the right of
 * the page area. It stays mounted so a row can portal into it. Once a row is
 * selected it shows beside the page from `md` up, and over the whole window on
 * a phone, where its header closes it again.
 */
export default function SettingsModalSidebar(): ReactElement | null {
  const contextSidebar = useContextSidebar();

  if (!contextSidebar) {
    return null;
  }

  return (
    <aside
      className={cn(
        'hidden w-80 shrink-0 flex-col overflow-hidden border-l border-border',
        contextSidebar.isOpen && 'md:flex',
        contextSidebar.isMobileOpen &&
          'max-md:absolute max-md:inset-0 max-md:z-10 max-md:flex max-md:w-full max-md:border-l-0 max-md:bg-muted',
      )}
      data-testid="settings-modal-sidebar"
    >
      <WorkspaceContextSidebarRail contextSidebar={contextSidebar} />
    </aside>
  );
}
