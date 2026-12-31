'use client';

import {
  ContextSidebarOutlet,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { getClosableTabId } from '@ui/primitives/closable-tabs';
import type { ReactNode } from 'react';
import { AgentDockBodyOutlet } from '@/components/workspace-shell/AgentDock';
import { useIsCompactViewport } from '@/components/workspace-shell/use-compact-viewport';
import { getDetailsTabId, SIDE_PANEL_ID_PREFIX } from './SidePanelTabRow';
import { useSidePanel } from './side-panel.context';

/**
 * The Details tab: the page's selection. The page draws its own content into
 * the outlet, so it stays mounted behind the other tabs. The tab names the
 * selection, so there is no title row here. A creative tool open
 * beside the conversation, or the open project's output, takes the tab.
 */
export default function SidePanelDetails({ tool }: { tool?: ReactNode }) {
  const contextSidebar = useContextSidebar();
  const panel = useSidePanel();
  const target = useIsCompactViewport() ? 'mobile' : 'desktop';
  const selection = contextSidebar?.selection ?? null;
  const isActive = panel?.activeTab === 'details';
  const outputBody = panel?.tool?.body;

  return (
    <div
      aria-labelledby={getClosableTabId(
        SIDE_PANEL_ID_PREFIX,
        getDetailsTabId(panel?.tool ? null : (contextSidebar?.views ?? null)),
      )}
      className="flex min-h-0 flex-1 flex-col"
      data-selection-kind={selection?.kind}
      data-testid="side-panel-details"
      hidden={!isActive}
      role="tabpanel"
    >
      {tool}
      {outputBody ? <AgentDockBodyOutlet body={outputBody} /> : null}
      <div
        className="flex min-h-0 flex-1 flex-col"
        hidden={Boolean(tool ?? outputBody)}
      >
        {selection?.subtitle ? (
          <p
            className="truncate px-4 pt-3 text-xs text-muted-foreground"
            data-testid="context-sidebar-subtitle"
          >
            {selection.subtitle}
          </p>
        ) : null}
        <ContextSidebarOutlet
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
          target={target}
          testId="context-sidebar-outlet"
        />
      </div>
    </div>
  );
}
