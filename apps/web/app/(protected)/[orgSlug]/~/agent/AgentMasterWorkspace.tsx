'use client';

import { useAgentOutputHost } from '@contexts/ui/agent-output-host-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  type AgentOutputLayoutMode,
  AgentOutputsBoardView,
  AgentThreadOpenProvider,
  AgentThreadResolutionProvider,
  useAgentChatStore,
} from '@genfeedai/agent';
import { useAgentThreadPrefetch } from '@genfeedai/agent/components/useAgentThreadPrefetch';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputTabDefinition } from '@props/ui/agent-output-shell.props';
import type { ViewMenuProps } from '@props/ui/navigation/view-menu.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Button } from '@ui/primitives/button';
import { Columns2, LayoutGrid, MessageSquare, Sparkles } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShellPanelToggle } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import type { AgentMasterWorkspaceProps } from '@/features/agents/props/agent-master-workspace.props';
import { ANALYTICS_EVENTS, captureAnalyticsEvent } from '@/lib/analytics';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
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
const FOCUS_TAB_ID = 'focus';

/**
 * `/agent`, `/agent/threads` and `/agent/[id]`: the master conversation on the
 * left, split 50/50 with the Threads panel on the right. Both read like one
 * conversation design, with no header above the master. The topbar's Context
 * icon swaps the right side to Context. Threads the master starts show up in
 * the panel, where one can be read and steered without leaving the page. The top
 * bar's panel toggle hides and shows that column, so the orchestrator can take
 * the full width. The
 * thread open on the right is the one in the URL (`/agent/[id]`), so a reload
 * or a shared link opens it; the list is `/agent/threads`.
 */
export default function AgentMasterWorkspace({
  openThreadId,
}: AgentMasterWorkspaceProps) {
  const translate = useTranslations('common.agentOutput');
  const translateWorkspace = useTranslations('common.agentWorkspace');
  const { push } = useRouter();
  const rawPathname = usePathname();
  const pathname = normalizeProtectedPathname(rawPathname ?? '');
  const isThreadsRoute = pathname === APP_ROUTES.AGENT.THREADS;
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
  const [drawerOverride, setDrawerOverride] = useState<{
    open: boolean;
    pathname: string;
  } | null>(null);
  const isThreadsDrawerOpen =
    drawerOverride?.pathname === pathname
      ? drawerOverride.open
      : Boolean(openThreadId) || isThreadsRoute;
  const setIsThreadsDrawerOpen = useCallback(
    (next: boolean | ((open: boolean) => boolean)) => {
      setDrawerOverride((prev) => {
        const current =
          prev?.pathname === pathname
            ? prev.open
            : Boolean(openThreadId) || isThreadsRoute;
        const resolved = typeof next === 'function' ? next(current) : next;
        return { open: resolved, pathname };
      });
    },
    [isThreadsRoute, openThreadId, pathname],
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
    [
      buildThreadHref,
      host,
      outputLayoutMode,
      push,
      setIsThreadsDrawerOpen,
      setOutputLayoutMode,
    ],
  );

  const handleLayoutModeChange = useCallback(
    (nextMode: AgentOutputLayoutMode) => {
      host?.onCloseContext();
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
    [host, outputLayoutMode, setIsThreadsDrawerOpen, setOutputLayoutMode],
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

  const layoutModeOptions = useMemo<
    ViewMenuProps<AgentOutputLayoutMode>['options']
  >(
    () => [
      {
        ariaLabel: translateWorkspace('layoutStudio'),
        icon: <Columns2 className="size-3.5" />,
        label: translateWorkspace('layoutStudio'),
        type: 'studio',
      },
      {
        ariaLabel: translateWorkspace('layoutBoard'),
        icon: <LayoutGrid className="size-3.5" />,
        label: translateWorkspace('layoutBoard'),
        type: 'board',
      },
      {
        ariaLabel: translateWorkspace('layoutFocus'),
        icon: <Sparkles className="size-3.5" />,
        label: translateWorkspace('layoutFocus'),
        type: 'focus',
      },
    ],
    [translateWorkspace],
  );

  // On desktop the top bar's panel toggle opens and closes the Threads column.
  const toggleThreadsPanel = useCallback(() => {
    host?.onCloseContext();
    setIsThreadsDrawerOpen((open) => !open);
  }, [host, setIsThreadsDrawerOpen]);

  const modeSwitcher = useMemo(
    () => (
      <div
        className="flex items-center gap-2"
        data-testid="agent-layout-mode-switcher"
      >
        <ViewMenu
          activeView={outputLayoutMode}
          onChange={handleLayoutModeChange}
          options={layoutModeOptions}
          trigger="label"
        />
        {outputLayoutMode !== 'focus' ? (
          <Button
            aria-pressed={isThreadsDrawerOpen}
            className="md:hidden"
            data-testid="agent-threads-toggle"
            onClick={toggleThreadsPanel}
            size={ButtonSize.SM}
            variant={
              isThreadsDrawerOpen
                ? ButtonVariant.SECONDARY
                : ButtonVariant.GHOST
            }
            withWrapper={false}
          >
            <MessageSquare className="size-3.5" />
            {translate('threads')}
          </Button>
        ) : null}
      </div>
    ),
    [
      handleLayoutModeChange,
      isThreadsDrawerOpen,
      layoutModeOptions,
      outputLayoutMode,
      toggleThreadsPanel,
      translate,
    ],
  );

  const tabs = useMemo<AgentOutputTabDefinition[]>(
    () => [
      {
        content: <AgentBrandHubPanel onOpenThread={openThreadInPanel} />,
        id: BRAND_HUB_TAB_ID,
        label: translate('brand'),
      },
      {
        content: (
          <AgentOutputsBoardView onOutputAction={handleBoardOutputAction} />
        ),
        id: BOARD_TAB_ID,
        label: translate('board'),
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
      {
        content: (
          <div data-output-empty="true" data-testid="agent-focus-workspace" />
        ),
        id: FOCUS_TAB_ID,
        label: translateWorkspace('layoutFocus'),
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
      translateWorkspace,
    ],
  );

  // The start screen is the first screen of a new workspace: the brand kit
  // exists (onboarding is done) and the Orchestrator has started no thread.
  const { currentUser } = useCurrentUser();
  const showStartScreen =
    currentUser?.isOnboardingCompleted === true &&
    !threads.some((thread) => thread.id !== masterThreadId);

  const agentNode =
    isLoading && !hasFailed ? null : (
      <AgentThreadOpenProvider value={openThreadInPanel}>
        <AgentThreadResolutionProvider value={resolution}>
          <AgentWorkspacePageShell
            showStartScreen={showStartScreen}
            threadId={masterThreadId ?? undefined}
          />
        </AgentThreadResolutionProvider>
      </AgentThreadOpenProvider>
    );

  const isFocusMode =
    outputLayoutMode === 'focus' &&
    !openThreadId &&
    !isThreadsDrawerOpen &&
    !host?.isContextOpen;

  // The drawer opens by itself for a thread URL and the list route, and the
  // top bar toggle closes it again. Focus has no toggle, so an open thread
  // keeps showing there.
  const isThreadsShown =
    outputLayoutMode === 'focus'
      ? Boolean(openThreadId) || isThreadsDrawerOpen
      : isThreadsDrawerOpen;
  const activeTabId = host?.isContextOpen
    ? CONTEXT_TAB_ID
    : isThreadsShown
      ? THREADS_TAB_ID
      : isFocusMode
        ? FOCUS_TAB_ID
        : outputLayoutMode === 'board'
          ? BOARD_TAB_ID
          : BRAND_HUB_TAB_ID;

  return (
    <>
      {outputLayoutMode === 'focus' ? null : (
        <ShellPanelToggle
          collapseLabel={translateWorkspace('hideThreads')}
          expandLabel={translateWorkspace('showThreads')}
          isCollapsed={!isThreadsDrawerOpen}
          onToggle={toggleThreadsPanel}
        />
      )}
      <AgentOutputLayout
        activeTabId={activeTabId}
        agent={agentNode}
        agentHeader={
          isFocusMode ? (
            <div className="flex w-full items-center justify-end">
              {modeSwitcher}
            </div>
          ) : undefined
        }
        headerActions={modeSwitcher}
        isOutputExpandable={!isFocusMode}
        labels={{
          agent: translateWorkspace('orchestrator'),
          collapseOutput: translate('collapseOutput'),
          expandOutput: translate('expandOutput'),
          output: translate('output'),
          resizePanes: translate('resizePanes'),
        }}
        tabs={tabs}
      />
    </>
  );
}
