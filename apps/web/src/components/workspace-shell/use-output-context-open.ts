'use client';

import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import type { ContextSidebarContextValue } from '@props/ui/context-sidebar.props';
import { useCallback, useState } from 'react';
import { useIsSinglePaneViewport } from './use-compact-viewport';

type AgentContextSidebar = Pick<
  ContextSidebarContextValue,
  'isMobileOpen' | 'isOpen' | 'selection'
>;

/** Whether the selection is what the open thread made. */
export function isThreadOutputsSelection(
  selection: ContextSidebarContextValue['selection'],
): boolean {
  return Boolean(
    selection?.id.endsWith(':outputs') && selection.isOpenByDefault,
  );
}

/**
 * The selection that brings the agent page's Context pane forward by itself: a
 * record the operator picked, or what the open thread made. Where only one pane
 * fits, the thread's outputs wait for a tap: opening them would hide the
 * conversation they are part of.
 */
function getAgentContextRequest(
  contextSidebar: AgentContextSidebar | null,
  isSinglePane: boolean,
): string | null {
  const selection = contextSidebar?.selection;
  if (
    !selection ||
    !(contextSidebar.isOpen || contextSidebar.isMobileOpen) ||
    !(
      selection.origin === 'user' ||
      (!isSinglePane && isThreadOutputsSelection(selection))
    )
  ) {
    return null;
  }
  return `${selection.kind}:${selection.id}`;
}

/**
 * On a split page the topbar's Context icon swaps the output pane to Context
 * instead of opening a rail. A new route starts back on the output, and so
 * does a page that loses its selection, so Context does not reopen on its own
 * when the page selects something again.
 *
 * `agentContextSidebar` is the sidebar state on the agent page, where a new
 * request opens Context once: closing it stays closed until the request or the
 * route changes. Other split pages pass `null`; `AgentOutputShell` opens theirs.
 */
export function useOutputContextOpen(
  pathname: string,
  hasContextView: boolean,
  agentContextSidebar: AgentContextSidebar | null,
): readonly [boolean, (isOpen: boolean) => void] {
  const [openPath, setOpenPath] = useState<string | null>(null);
  const isSinglePane = useIsSinglePaneViewport();
  const agentRequest = getAgentContextRequest(
    agentContextSidebar,
    isSinglePane,
  );

  useResetOnChange([hasContextView, agentRequest, pathname], () => {
    if (agentRequest) {
      setOpenPath(pathname);
    } else if (!hasContextView || openPath !== pathname) {
      // Leaving the page closes it, so coming back does not find it open.
      setOpenPath(null);
    }
  });

  const setIsOpen = useCallback(
    (isOpen: boolean) => setOpenPath(isOpen ? pathname : null),
    [pathname],
  );

  return [openPath === pathname, setIsOpen];
}
