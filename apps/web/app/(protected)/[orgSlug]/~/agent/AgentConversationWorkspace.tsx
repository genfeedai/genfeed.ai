'use client';

import { useAgentOutputHost } from '@contexts/ui/agent-output-host-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  AgentThreadOpenProvider,
  AgentThreadResolutionProvider,
  useAgentChatStore,
} from '@genfeedai/agent';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputTabDefinition } from '@props/ui/agent-output-shell.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import AgentThreadListLayout from '@ui/layout/agent-output-layout/AgentThreadListLayout';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShellPanelToggle } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import type { AgentConversationWorkspaceProps } from '@/features/agents/props/agent-conversation-workspace.props';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';
import { useAgentWorkspace } from './agent-workspace-context';
import { useAgentThreadLinks } from './use-agent-thread-links';
import { useMasterThread } from './use-master-thread';
import { useThreadResolution } from './use-thread-resolution';

const CONTEXT_TAB_ID = 'context';
const CLOSED_TAB_ID = 'closed';

/**
 * The agent page: one list on the left with the assistant pinned above the
 * threads, and the picked conversation filling the page. The shell loads the
 * active threads for every agent route, so this only reads them.
 */
export function AgentConversationWorkspace({
  kind,
  threadId,
}: AgentConversationWorkspaceProps) {
  const translate = useTranslations('common.agentOutput');
  const translateWorkspace = useTranslations('common.agentWorkspace');
  const { push } = useRouter();
  const { activeHref, orgSlug } = useOrgUrl();
  const { brandId } = useBrand();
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
  const resolution = useThreadResolution(agentApiService, isLoaded);
  const { buildThreadHref } = useAgentThreadLinks(resolution.resolvedThreads);
  const [isExpanded, setIsExpanded] = useState(false);

  const isAssistant = kind === 'assistant';
  const onCloseContext = host?.onCloseContext;
  const onOpenContext = host?.onOpenContext;
  const isOpen = Boolean(host?.isContextOpen);

  const selection = contextSidebar?.selection ?? null;
  const selectionKey = selection ? `${selection.kind}:${selection.id}` : null;
  const hasThreadOutputsSelection = Boolean(
    selection?.id.endsWith(':outputs') && selection.isOpenByDefault,
  );
  const shouldOpenContextPanel =
    (selection?.origin === 'user' || hasThreadOutputsSelection) &&
    (Boolean(contextSidebar?.isOpen) || Boolean(contextSidebar?.isMobileOpen));
  // use-effect-audit: ignore opens the host's Context/Outputs panel
  useEffect(() => {
    if (selectionKey && shouldOpenContextPanel) {
      onOpenContext?.();
    }
  }, [onOpenContext, selectionKey, shouldOpenContextPanel]);

  const openThread = useCallback(
    (nextThreadId: string) => {
      onCloseContext?.();
      push(buildThreadHref(nextThreadId));
    },
    [buildThreadHref, onCloseContext, push],
  );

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
        <AgentThreadListLayout
          conversation={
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
          }
          conversationKey={isAssistant ? 'assistant' : (threadId ?? 'new')}
          labels={{
            conversation: translateWorkspace('conversation'),
            threads: translate('threads'),
          }}
          list={
            <AgentThreadsPanel
              apiService={agentApiService}
              assistantHref={activeHref(APP_ROUTES.AGENT.ROOT)}
              brandId={brandId || null}
              getThreadHref={buildThreadHref}
              isAssistantOpen={isAssistant}
              hasMoreResolved={resolution.hasMoreResolved}
              isLoading={isLoading}
              isLoadingMoreResolved={resolution.isLoadingMoreResolved}
              onLoadMoreResolved={resolution.loadMoreResolved}
              onNewThread={() => push(activeHref(APP_ROUTES.AGENT.NEW))}
              onOpenThread={openThread}
              onReopenThread={resolution.reopenThread}
              onResolveThread={resolution.resolveThread}
              openThreadId={threadId ?? null}
              pendingThreadIds={resolution.pendingThreadIds}
              resolvedThreads={resolution.resolvedThreads}
              threads={threads}
            />
          }
        />
      </AgentThreadResolutionProvider>
    </AgentThreadOpenProvider>
  );
}
