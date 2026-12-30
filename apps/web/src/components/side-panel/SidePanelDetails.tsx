'use client';

import {
  ContextSidebarHeaderOutlet,
  ContextSidebarOutlet,
  useContextSidebar,
} from '@contexts/ui/context-sidebar-context';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { getClosableTabId } from '@ui/primitives/closable-tabs';
import { SHELL_PANEL_TOOLBAR_CLASS } from '@ui-constants/shell-chrome.constant';
import type { ReactNode } from 'react';
import { AgentDockBodyOutlet } from '@/components/workspace-shell/AgentDock';
import { useIsCompactViewport } from '@/components/workspace-shell/use-compact-viewport';
import { SIDE_PANEL_ID_PREFIX } from './SidePanelTabRow';
import { useSidePanel } from './side-panel.context';

/**
 * The Details tab: the page's selection. The page draws its own content into
 * the outlet, so it stays mounted behind the other tabs. A creative tool open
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
      aria-labelledby={getClosableTabId(SIDE_PANEL_ID_PREFIX, 'details')}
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
        <div
          className={cn(
            SHELL_PANEL_TOOLBAR_CLASS,
            'justify-between',
            selection?.hasOwnTitle &&
              'hidden has-[[data-testid=context-sidebar-header-actions]:not(:empty)]:flex',
          )}
          data-testid="side-panel-details-title"
        >
          {selection && !selection.hasOwnTitle ? (
            <div className="min-w-0">
              <h2
                className="truncate text-sm font-medium text-foreground"
                data-testid="context-sidebar-title"
              >
                {selection.title}
              </h2>
              {selection.subtitle ? (
                <p className="truncate text-xs text-muted-foreground">
                  {selection.subtitle}
                </p>
              ) : null}
            </div>
          ) : null}
          <ContextSidebarHeaderOutlet
            className="ml-auto flex shrink-0 items-center gap-1 empty:hidden"
            target={target}
            testId="context-sidebar-header-actions"
          />
        </div>
        <ContextSidebarOutlet
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
          target={target}
          testId="context-sidebar-outlet"
        />
      </div>
    </div>
  );
}
