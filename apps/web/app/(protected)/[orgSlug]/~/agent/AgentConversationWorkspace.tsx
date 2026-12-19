'use client';

import { useAgentOutputHost } from '@contexts/ui/agent-output-host-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  AgentThreadOpenProvider,
  AgentThreadResolutionProvider,
  useAgentChatStore,
} from '@genfeedai/agent';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputTabDefinition } from '@props/ui/agent-output-shell.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShellPanelToggle } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import { isThreadOutputsSelection } from '@/components/workspace-shell/use-output-context-open';
import type { AgentConversationWorkspaceProps } from '@/features/agents/props/agent-conversation-workspace.props';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';
import { useAgentWorkspace } from './agent-workspace-context';
import { useMasterThread } from './use-master-thread';

const CONTEXT_TAB_ID = 'context';
const CLOSED_TAB_ID = 'closed';

/**
 * The agent page: the picked conversation fills it. The sidebar lists the
 * assistant and the threads, from the same directory this page reads.
 */
export function AgentConversationWorkspace({
  kind,
  threadId,
}: AgentConversationWorkspaceProps) {
  const translate = useTranslations('common.agentOutput');
  const translateWorkspace = useTranslations('common.agentWorkspace');
  const { push } = useRouter();
  const { orgSlug } = useOrgUrl();
  const { currentUser } = useCurrentUser();
  const { agentApiService, isLoaded } = useAgentWorkspace();
  const host = useAgentOutputHost();
  const contextSidebar = useContextSidebar();
  const threads = useAgentChatStore((state) => state.threads);
  const { hasFailed, isLoading, masterThreadId } = useMasterThread(
    agentApiService,
    isLoaded,
    orgSlug,
  );
  const { buildThreadHref, resolution, shownConversationRef } =
    useAgentThreadDirectory();
  const [isExpanded, setIsExpanded] = useState(false);

  const isAssistant = kind === 'assistant';
  const onCloseContext = host?.onCloseContext;
  const onOpenContext = host?.onOpenContext;
  const isOpen = Boolean(host?.isContextOpen);

  const hasThreadOutputsSelection = isThreadOutputsSelection(
    contextSidebar?.selection ?? null,
  );

  const openThread = useCallback(
    (nextThreadId: string) => push(buildThreadHref(nextThreadId)),
    [buildThreadHref, push],
  );

  // The sidebar switches conversations by link, so the page itself closes the
  // last one's outputs. A new thread that just got its id is the same one.
  const conversationKey = isAssistant ? 'assistant' : (threadId ?? 'new');
  // use-effect-audit: ignore closes a panel the shell above this page owns
  useEffect(() => {
    const shown = shownConversationRef.current;
    shownConversationRef.current = conversationKey;
    if (shown && shown !== 'new' && shown !== conversationKey) {
      onCloseContext?.();
    }
  }, [conversationKey, onCloseContext, shownConversationRef]);

  const togglePanel = () => {
    if (isOpen) {
      onCloseContext?.();
      setIsExpanded(false);
      return;
    }
    onOpenContext?.();
  };

  const contextPanel = host?.contextPanel ?? null;
  const tabs = useMemo<AgentOutputTabDefinition[]>(
    () => [
      {
        content: (
          <div
            data-output-empty="true"
            data-testid="agent-right-column-closed"
          />
        ),
        id: CLOSED_TAB_ID,
        label: translate('output'),
      },
      {
        content: contextPanel,
        id: CONTEXT_TAB_ID,
        label: translate(hasThreadOutputsSelection ? 'output' : 'context'),
      },
    ],
    [contextPanel, hasThreadOutputsSelection, translate],
  );

  const showStartScreen =
    isAssistant &&
    currentUser?.isOnboardingCompleted === true &&
    !threads.some((thread) => thread.id !== masterThreadId);
  const isAssistantPending = isAssistant && isLoading && !hasFailed;

  return (
    <AgentThreadOpenProvider value={openThread}>
      <AgentThreadResolutionProvider value={resolution}>
        <ShellPanelToggle
          collapseLabel={translateWorkspace('hideOutputs')}
          expand={{
            collapseLabel: translate('collapseOutput'),
            expandLabel: translate('expandOutput'),
            isExpanded,
            onToggle: () => setIsExpanded((current) => !current),
          }}
          expandLabel={translateWorkspace('showOutputs')}
          isCollapsed={!isOpen}
          onToggle={togglePanel}
        />
        <AgentOutputLayout
          activeTabId={isOpen ? CONTEXT_TAB_ID : CLOSED_TAB_ID}
          agent={
            isAssistantPending ? null : (
              <AgentWorkspacePageShell
                showStartScreen={showStartScreen}
                threadId={
                  isAssistant ? (masterThreadId ?? undefined) : threadId
                }
              />
            )
          }
          isOutputExpanded={isExpanded && isOpen}
          labels={{
            agent: translate('agent'),
            collapseOutput: translate('collapseOutput'),
            expandOutput: translate('expandOutput'),
            output: translate('output'),
            resizePanes: translate('resizePanes'),
          }}
          narrowView={isOpen ? 'output' : 'agent'}
          tabs={tabs}
        />
      </AgentThreadResolutionProvider>
    </AgentThreadOpenProvider>
  );
}
