'use client';

import { useAgentDock } from '@contexts/ui/agent-dock-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { BotMessageSquare, PanelRight } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import NotificationInboxToggle from '@/components/shell/NotificationInboxToggle';
import PanelToggle from '@/components/shell/PanelToggle';
import { useHasShellPagePanel } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import { isAgentDockRoute } from '@/lib/workspace-shell/agent-dock-routes';
import { resolveWorkspaceShellRoute } from '@/lib/workspace-shell/workspace-shell-registry';

/**
 * Account chrome only: the toggles that open the right-hand side panel, one
 * per view and no tab strip. Notifications (the bell) opens the alert inbox;
 * Chat (⌘J) opens the conversation and its history; Context (the panel icon)
 * opens what the page has selected. Pressing the active toggle closes the
 * panel, so the panel itself has no close control. Chat is hidden wherever the
 * dock is unavailable (`/agent`, where the conversation is the page). Admin has
 * no agent or alerts, so it only shows Context.
 *
 * The side panel registers itself after the page mounts. Until then the toggles
 * the page will have already hold their places, so the bar does not move.
 */
export default function TopbarPanelToggles({
  isAdminChrome,
}: {
  readonly isAdminChrome: boolean;
}) {
  const agentDock = useAgentDock();
  const contextSidebar = useContextSidebar();
  const translateAgentDock = useTranslations('common.agentDock');
  const translateSidePanel = useTranslations('common.sidePanel');
  const panel = agentDock?.panel ?? null;
  const hasPagePanel = useHasShellPagePanel();
  const pathname = usePathname() ?? '';
  const isPanelPending =
    Boolean(agentDock) &&
    !panel &&
    !isAdminChrome &&
    resolveWorkspaceShellRoute(pathname) !== null;

  const isChatAvailable =
    (agentDock?.isAvailable ?? false) ||
    (isPanelPending && isAgentDockRoute(normalizeProtectedPathname(pathname)));
  const hasChat = Boolean(agentDock) && !isAdminChrome && isChatAvailable;
  const isChatPressed =
    isChatAvailable &&
    (panel
      ? panel.activeView === 'agent' || panel.activeView === 'history'
      : (agentDock?.isOpen ?? false));

  // A page with its own right column (the Agent) draws one toggle for it, and
  // that column already holds Context.
  const canShowContext = panel
    ? panel.canShowContext
    : Boolean(contextSidebar?.selection);
  const isContextPressed =
    canShowContext &&
    (panel
      ? panel.activeView === 'details'
      : Boolean(contextSidebar?.isOpen || contextSidebar?.isMobileOpen));

  const hasNotifications = (Boolean(panel) || isPanelPending) && !isAdminChrome;
  const isNotificationsPressed = panel?.activeView === 'notifications';

  const toggleNotifications = () => {
    if (!panel) {
      return;
    }
    if (isNotificationsPressed) {
      panel.close();
    } else {
      panel.selectView('notifications');
    }
  };

  const toggleChat = () => {
    if (!agentDock) {
      return;
    }
    if (!panel) {
      agentDock.toggle();
    } else if (isChatPressed) {
      panel.close();
    } else {
      panel.selectView('agent');
    }
  };

  const toggleContext = () => {
    if (panel) {
      if (isContextPressed) {
        panel.close();
      } else {
        panel.selectView('details');
      }
      return;
    }
    if (!contextSidebar) {
      return;
    }
    if (contextSidebar.isMobileOpen) {
      contextSidebar.setIsMobileOpen(false);
    } else if (contextSidebar.isOpen) {
      contextSidebar.toggle();
    } else {
      contextSidebar.reveal();
    }
  };

  if (!hasChat && !hasNotifications && hasPagePanel) {
    return null;
  }

  const chatLabel = isChatPressed
    ? translateAgentDock('close')
    : translateAgentDock('open');

  return (
    <div className="flex items-center gap-1" data-testid="topbar-panel-toggles">
      {hasNotifications ? (
        <NotificationInboxToggle
          isDisabled={isPanelPending}
          isPressed={isNotificationsPressed}
          onToggle={toggleNotifications}
        />
      ) : null}
      {hasChat ? (
        <PanelToggle
          ariaControls="workspace-agent-dock"
          ariaKeyShortcuts="Meta+J Control+J"
          icon={<BotMessageSquare className="size-4" />}
          isPressed={isChatPressed}
          label={chatLabel}
          onToggle={toggleChat}
          testId="topbar-agent-dock-toggle"
        />
      ) : null}
      {!hasPagePanel ? (
        <PanelToggle
          ariaControls="workspace-details-panel"
          icon={<PanelRight className="size-4" />}
          isDisabled={!canShowContext}
          isPressed={isContextPressed}
          label={
            !canShowContext
              ? translateSidePanel('contextUnavailable')
              : translateSidePanel(
                  isContextPressed ? 'closeContext' : 'openContext',
                )
          }
          onToggle={toggleContext}
          testId="topbar-context-toggle"
        />
      ) : null}
    </div>
  );
}
