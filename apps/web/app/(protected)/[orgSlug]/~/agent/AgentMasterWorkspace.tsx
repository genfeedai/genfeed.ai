'use client';

import { useAgentOutputHost } from '@contexts/ui/agent-output-host-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  type AgentOutputLayoutMode,
  AgentOutputsBoardView,
  AgentThreadOpenProvider,
  AgentThreadResolutionProvider,
  useAgentChatStore,
} from '@genfeedai/agent';
import { useAgentThreadPrefetch } from '@genfeedai/agent/components/useAgentThreadPrefetch';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputTabDefinition } from '@props/ui/agent-output-shell.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import { Columns2, LayoutGrid, MessageSquare, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import type { AgentMasterWorkspaceProps } from '@/features/agents/props/agent-master-workspace.props';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import { AgentBrandHubPanel } from './AgentBrandHubPanel';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';
import { useAgentWorkspace } from './agent-workspace-context';
import { useAgentThreadLinks } from './use-agent-thread-links';
import { useMasterThread } from './use-master-thread';
import { useThreadResolution } from './use-thread-resolution';

const THREADS_TAB_ID = 'threads';
const CONTEXT_TAB_ID = 'context';
const BRAND_HUB_TAB_ID = 'brand-hub';
const BOARD_TAB_ID = 'board';

const LAYOUT_MODES: ReadonlyArray<{
  id: AgentOutputLayoutMode;
  label: string;
}> = [
  { id: 'studio', label: 'Studio' },
  { id: 'board', label: 'Board' },
  { id: 'focus', label: 'Focus' },
];

/**
 * `/agent`, `/agent/threads` and `/agent/[id]`: the master conversation on the
 * left, split 50/50 with the Threads panel on the right. Both read like one
 * conversation design, with no header above the master. The topbar's Context
 * icon swaps the right side to Context. Threads the master starts show up in
 * the panel, where one can be read and steered without leaving the page. The
 * thread open on the right is the one in the URL (`/agent/[id]`), so a reload
 * or a shared link opens it; the list is `/agent/threads`.
 */
export default function AgentMasterWorkspace({
  openThreadId,
}: AgentMasterWorkspaceProps) {
  const translate = useTranslations('common.agentOutput');
  const translateWorkspace = useTranslations('common.agentWorkspace');
  const { push } = useRouter();
  const { activeHref, orgSlug } = useOrgUrl();
  const { brandId } = useBrand();
  const { agentApiService, isLoaded } = useAgentWorkspace();
  const host = useAgentOutputHost();
  const contextSidebar = useContextSidebar();
  const threads = useAgentChatStore((state) => state.threads);
  const outputLayoutMode = useAgentChatStore((state) => state.outputLayoutMode);
  const setOutputLayoutMode = useAgentChatStore(
    (state) => state.setOutputLayoutMode,
  );
  const [isThreadsDrawerOpen, setIsThreadsDrawerOpen] = useState(
    Boolean(openThreadId),
  );
  const { hasFailed, isLoading, masterThreadId } = useMasterThread(
    agentApiService,
    isLoaded,
    orgSlug,
  );
  const resolution = useThreadResolution(agentApiService, isLoaded);
  const { prefetchThread } = useAgentThreadPrefetch({
    apiService: agentApiService,
  });

  // The thread open in the panel is the one full view would show: warm its
  // conversation now, so expanding it paints from the cache with no request.
  // use-effect-audit: ignore warms the conversation cache with a network prefetch
  useEffect(() => {
    if (isLoaded && openThreadId) {
      prefetchThread(openThreadId);
    }
  }, [isLoaded, openThreadId, prefetchThread]);
  const {
    hasMoreResolved,
    isLoadingMoreResolved,
    loadMoreResolved,
    pendingThreadIds,
    reopenThread,
    resolveThread,
    resolvedThreads,
  } = resolution;

  // A record the operator picked — or newly generated thread outputs — opens in
  // the right-hand Outputs/Context pane beside the conversation.
  const selection = contextSidebar?.selection ?? null;
  const selectionKey = selection ? `${selection.kind}:${selection.id}` : null;
  const hasThreadOutputsSelection = Boolean(
    selection?.id.endsWith(':outputs') && selection.isOpenByDefault,
  );
  const shouldOpenContextPanel =
    (selection?.origin === 'user' || hasThreadOutputsSelection) &&
    (Boolean(contextSidebar?.isOpen) || Boolean(contextSidebar?.isMobileOpen));
  const onOpenContext = host?.onOpenContext;
  // use-effect-audit: ignore opens the host's Context/Outputs panel
  useEffect(() => {
    if (selectionKey && shouldOpenContextPanel) {
      onOpenContext?.();
    }
  }, [shouldOpenContextPanel, onOpenContext, selectionKey]);

  const { buildThreadHref, openFullThread } =
    useAgentThreadLinks(resolvedThreads);

  // A thread chip in the master's transcript, or a row in the list, opens that
  // thread in the panel by moving the URL to it; Back returns to the list.
  const openThreadInPanel = useCallback(
    (threadId: string) => {
      host?.onCloseContext();
      setIsThreadsDrawerOpen(true);
      if (outputLayoutMode === 'focus') {
        setOutputLayoutMode('studio');
      }
      push(buildThreadHref(threadId));
    },
    [buildThreadHref, host, outputLayoutMode, push, setOutputLayoutMode],
  );

  const handleLayoutModeChange = useCallback(
    (nextMode: AgentOutputLayoutMode) => {
      if (nextMode === outputLayoutMode) {
        return;
      }
      captureAnalyticsEvent(ANALYTICS_EVENTS.AGENT_LAYOUT_MODE_CHANGED, {
        fromMode: outputLayoutMode,
        toMode: nextMode,
      });
      setIsThreadsDrawerOpen(false);
      setOutputLayoutMode(nextMode);
    },
    [outputLayoutMode, setOutputLayoutMode],
  );

  const handleBoardOutputAction = useCallback(
    (action: 'copy' | 'pin' | 'refine') => {
      captureAnalyticsEvent(ANALYTICS_EVENTS.AGENT_OUTPUT_ACTION_CLICKED, {
        action,
        layoutMode: outputLayoutMode,
      });
    },
    [outputLayoutMode],
  );

  const setOpenThreadId = useCallback(
    (threadId: string | null) => {
      if (threadId) {
        openThreadInPanel(threadId);
        return;
      }
      push(activeHref(APP_ROUTES.AGENT.THREADS));
    },
    [activeHref, openThreadInPanel, push],
  );

  const modeSwitcher = useMemo(
    () => (
      <div className="flex items-center gap-2">
        <div
          aria-label="Agent workspace layout"
          className="inline-flex items-center rounded-md border border-border bg-secondary/70 p-0.5"
          data-testid="agent-layout-mode-switcher"
          role="tablist"
        >
          {LAYOUT_MODES.map((mode) => {
            const isSelected = outputLayoutMode === mode.id;
            return (
              <button
                aria-selected={isSelected}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors',
                  isSelected
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
                data-testid={`agent-layout-mode-${mode.id}`}
                key={mode.id}
                onClick={() => handleLayoutModeChange(mode.id)}
                role="tab"
                type="button"
              >
                {mode.id === 'studio' ? (
                  <Columns2 className="size-3" />
                ) : mode.id === 'board' ? (
                  <LayoutGrid className="size-3" />
                ) : (
                  <Sparkles className="size-3" />
                )}
                {mode.label}
              </button>
            );
          })}
        </div>
        {outputLayoutMode !== 'focus' ? (
          <button
            aria-pressed={isThreadsDrawerOpen}
            className={cn(
              'inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition-colors',
              isThreadsDrawerOpen
                ? 'border-primary bg-primary/10 text-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground',
            )}
            data-testid="agent-threads-toggle"
            onClick={() => {
              host?.onCloseContext();
              setIsThreadsDrawerOpen((open) => !open);
            }}
            type="button"
          >
            <MessageSquare className="size-3" />
            {translate('threads')}
          </button>
        ) : null}
      </div>
    ),
    [
      handleLayoutModeChange,
      host,
      isThreadsDrawerOpen,
      outputLayoutMode,
      translate,
    ],
  );

  const tabs = useMemo<AgentOutputTabDefinition[]>(
    () => [
      {
        content: <AgentBrandHubPanel onOpenThread={openThreadInPanel} />,
        id: BRAND_HUB_TAB_ID,
        label: 'Brand',
      },
      {
        content: (
          <AgentOutputsBoardView onOutputAction={handleBoardOutputAction} />
        ),
        id: BOARD_TAB_ID,
        label: 'Board',
      },
      {
        content: (
          <AgentThreadsPanel
            apiService={agentApiService}
            brandId={brandId || null}
            getThreadHref={buildThreadHref}
            hasMoreResolved={hasMoreResolved}
            isLoading={isLoading}
            isLoadingMoreResolved={isLoadingMoreResolved}
            onLoadMoreResolved={loadMoreResolved}
            onOpenFullThread={openFullThread}
            onOpenThreadChange={setOpenThreadId}
            onReopenThread={reopenThread}
            onResolveThread={resolveThread}
            openThreadId={openThreadId}
            pendingThreadIds={pendingThreadIds}
            resolvedThreads={resolvedThreads}
            threads={threads}
          />
        ),
        id: THREADS_TAB_ID,
        label: translate('threads'),
      },
      {
        content: host?.contextPanel ?? null,
        id: CONTEXT_TAB_ID,
        label: hasThreadOutputsSelection
          ? translate('output')
          : translate('context'),
      },
    ],
    [
      agentApiService,
      brandId,
      buildThreadHref,
      handleBoardOutputAction,
      hasMoreResolved,
      hasThreadOutputsSelection,
      host?.contextPanel,
      isLoading,
      isLoadingMoreResolved,
      loadMoreResolved,
      openFullThread,
      openThreadId,
      openThreadInPanel,
      pendingThreadIds,
      reopenThread,
      resolveThread,
      resolvedThreads,
      setOpenThreadId,
      threads,
      translate,
    ],
  );

  const agentNode =
    isLoading && !hasFailed ? null : (
      <AgentThreadOpenProvider value={openThreadInPanel}>
        <AgentThreadResolutionProvider value={resolution}>
          <AgentWorkspacePageShell threadId={masterThreadId ?? undefined} />
        </AgentThreadResolutionProvider>
      </AgentThreadOpenProvider>
    );

  if (outputLayoutMode === 'focus' && !openThreadId) {
    return (
      <div
        className="flex h-full min-h-0 flex-col"
        data-testid="agent-focus-workspace"
      >
        <div className="flex items-center justify-end border-b border-border px-4 py-2">
          {modeSwitcher}
        </div>
        <div className="min-h-0 flex-1">{agentNode}</div>
      </div>
    );
  }

  const activeTabId = openThreadId
    ? THREADS_TAB_ID
    : isThreadsDrawerOpen
      ? THREADS_TAB_ID
      : outputLayoutMode === 'board'
        ? BOARD_TAB_ID
        : host?.isContextOpen
          ? CONTEXT_TAB_ID
          : BRAND_HUB_TAB_ID;

  return (
    <AgentOutputLayout
      activeTabId={activeTabId}
      agent={agentNode}
      headerActions={modeSwitcher}
      isOutputExpandable
      labels={{
        agent: translateWorkspace('master'),
        collapseOutput: translate('collapseOutput'),
        expandOutput: translate('expandOutput'),
        output: translate('output'),
        resizePanes: translate('resizePanes'),
      }}
      tabs={tabs}
    />
  );
}
