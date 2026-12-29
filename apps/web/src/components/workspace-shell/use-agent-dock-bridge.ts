'use client';

import type { useAgentDock } from '@contexts/ui/agent-dock-context';
import { attachContentToConversationDraft } from '@genfeedai/agent/stores/conversation-composer-draft.store';
import { useEffect, useState } from 'react';
import type { WorkspaceShellState } from '@/lib/workspace-shell/workspace-shell-location';

const DOCK_PANEL_PREFETCH_TIMEOUT_MS = 8000;

interface UseAgentDockBridgeOptions {
  agentDock: ReturnType<typeof useAgentDock>;
  draftScopeKey: string;
  isAgentDockHost: boolean;
  isConversationHost: boolean;
  loadConversationDockPanel: () => Promise<unknown>;
  state: WorkspaceShellState;
}

/**
 * Connects the workspace shell to the agent dock: registers how
 * records are attached, and mounts the conversation once it is first needed.
 */
export function useAgentDockBridge({
  agentDock,
  draftScopeKey,
  isAgentDockHost,
  isConversationHost,
  loadConversationDockPanel,
  state,
}: UseAgentDockBridgeOptions): { hasOpenedAgentDock: boolean } {
  const [hasOpenedAgentDock, setHasOpenedAgentDock] = useState(false);
  const isAgentDockOpen = agentDock?.isOpen ?? false;
  const registerAgentDockAttachHandler = agentDock?.registerAttachHandler;

  // Warm the conversation chunk once the page is idle so the first open does
  // not wait on the network.
  // use-effect-audit: ignore schedules an idle-time chunk prefetch and cancels it on cleanup
  useEffect(() => {
    if (!isAgentDockHost || hasOpenedAgentDock) {
      return;
    }
    const prefetch = () => {
      void loadConversationDockPanel();
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(prefetch, {
        timeout: DOCK_PANEL_PREFETCH_TIMEOUT_MS,
      });
      return () => window.cancelIdleCallback(handle);
    }
    const timeout = window.setTimeout(prefetch, 2000);
    return () => window.clearTimeout(timeout);
  }, [hasOpenedAgentDock, isAgentDockHost, loadConversationDockPanel]);

  // Mount the conversation on first open, or when a registered overlay needs
  // the dock conversation (a picker attaches its choice to the dock composer)
  // before the dock was ever opened.
  if (
    !hasOpenedAgentDock &&
    isAgentDockHost &&
    (isAgentDockOpen || state === 'overlay')
  ) {
    setHasOpenedAgentDock(true);
  }

  // use-effect-audit: ignore registers the attach handler with the agent dock
  useEffect(() => {
    if (!isConversationHost || !registerAgentDockAttachHandler) {
      return;
    }

    // Pages stamp the record's own brand; the composer leaves out one that
    // does not match the conversation instead of relabelling it.
    return registerAgentDockAttachHandler((reference) => {
      attachContentToConversationDraft(draftScopeKey, reference);
    });
  }, [draftScopeKey, isConversationHost, registerAgentDockAttachHandler]);

  return { hasOpenedAgentDock };
}
