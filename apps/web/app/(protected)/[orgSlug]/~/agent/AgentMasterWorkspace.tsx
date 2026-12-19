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
import { useAgentThreadPrefetch } from '@genfeedai/agent/components/useAgentThreadPrefetch';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentOutputTabDefinition } from '@props/ui/agent-output-shell.props';
import AgentOutputLayout from '@ui/layout/agent-output-layout/AgentOutputLayout';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ShellPanelToggle } from '@/components/shell/topbar-leading/shell-panel-toggle.context';
import AgentThreadsPanel from '@/components/workspace-shell/AgentThreadsPanel';
import type { AgentMasterWorkspaceProps } from '@/features/agents/props/agent-master-workspace.props';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';
import { useAgentWorkspace } from './agent-workspace-context';
import {
  storeAgentLayoutPreference,
  useAgentLayoutPreference,
} from './use-agent-layout-preference';
import { useAgentThreadLinks } from './use-agent-thread-links';
import { useMasterThread } from './use-master-thread';
import { useThreadResolution } from './use-thread-resolution';

const THREADS_TAB_ID = 'threads';
const CONTEXT_TAB_ID = 'context';
// The column is closed: the page marks it empty and the conversation takes the width.
const CLOSED_TAB_ID = 'closed';

/**
 * `/agent`, `/agent/threads` and `/agent/[id]`: the master conversation on the
 * left, split 50/50 with the Threads panel on the right. Both read like one
 * conversation design, with no header above the master. A record the operator
 * picks swaps the right side to Context. Threads the master starts show up in
 * the panel, where one can be read and steered without leaving the page. The top
 * bar's panel icon hides and shows that column, so the orchestrator can take
 * the full width, and the icon beside it expands the column to the full page.
 * There is no view switch: closing the column is the focused view. The
 * thread open on the right is the one in the URL (`/agent/[id]`), so a reload
 * or a shared link opens it; the list is `/agent/threads`. Bare `/agent` opens
 * focused or split the way the operator last left it with the panel icon.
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
  const [isColumnExpanded, setIsColumnExpanded] = useState(false);
  const layoutPreference = useAgentLayoutPreference();
  // A thread or the list in the URL opens the column; bare `/agent` follows
  // the layout the operator last chose.
  const isDrawerOpenByDefault =
    Boolean(openThreadId) || isThreadsRoute || layoutPreference === 'split';
  const [drawerOverride, setDrawerOverride] = useState<{
    open: boolean;
    pathname: string;
  } | null>(null);
  const isThreadsDrawerOpen =
    drawerOverride?.pathname === pathname
      ? drawerOverride.open
      : isDrawerOpenByDefault;
  const setIsThreadsDrawerOpen = useCallback(
    (next: boolean | ((open: boolean) => boolean)) => {
      setDrawerOverride((prev) => {
        const current =
          prev?.pathname === pathname ? prev.open : isDrawerOpenByDefault;
        const resolved = typeof next === 'function' ? next(current) : next;
        return { open: resolved, pathname };
      });
    },
    [isDrawerOpenByDefault, pathname],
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
      push(buildThreadHref(threadId));
    },
    [buildThreadHref, host, push, setIsThreadsDrawerOpen],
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

  // The top bar's panel icon: closes the right column whatever it shows
  // (Threads or Context), and opens it again on Context when a record is
  // picked, else on Threads. The choice is remembered for the next visit.
  const isRightColumnOpen = isThreadsDrawerOpen || Boolean(host?.isContextOpen);
  const toggleRightColumn = useCallback(() => {
    storeAgentLayoutPreference(isRightColumnOpen ? 'focused' : 'split');
    if (isRightColumnOpen) {
      host?.onCloseContext();
      setIsThreadsDrawerOpen(false);
      setIsColumnExpanded(false);
      return;
    }
    if (selectionKey && shouldOpenContextPanel) {
      host?.onOpenContext();
    } else {
      setIsThreadsDrawerOpen(true);
    }
  }, [
    host,
    isRightColumnOpen,
    selectionKey,
    setIsThreadsDrawerOpen,
    shouldOpenContextPanel,
  ]);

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
        content: (
          <AgentThreadsPanel
            apiService={agentApiService}
            brandId={brandId || null}
            getThreadHref={buildThreadHref}
            hasMoreResolved={hasMoreResolved}
            isLoading={isLoading}
            isLoadingMoreResolved={isLoadingMoreResolved}
            onLoadMoreResolved={loadMoreResolved}
            onNewThread={() => push(activeHref(APP_ROUTES.AGENT.NEW))}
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
      activeHref,
      agentApiService,
      brandId,
      buildThreadHref,
      hasMoreResolved,
      hasThreadOutputsSelection,
      host?.contextPanel,
      isLoading,
      isLoadingMoreResolved,
      loadMoreResolved,
      openFullThread,
      openThreadId,
      pendingThreadIds,
      push,
      reopenThread,
      resolveThread,
      resolvedThreads,
      setOpenThreadId,
      threads,
      translate,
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

  const activeTabId = host?.isContextOpen
    ? CONTEXT_TAB_ID
    : isThreadsDrawerOpen
      ? THREADS_TAB_ID
      : CLOSED_TAB_ID;

  return (
    <>
      <ShellPanelToggle
        collapseLabel={translateWorkspace('hideThreads')}
        expand={{
          collapseLabel: translate('collapseOutput'),
          expandLabel: translate('expandOutput'),
          isExpanded: isColumnExpanded,
          onToggle: () => setIsColumnExpanded((expanded) => !expanded),
        }}
        expandLabel={translateWorkspace('showThreads')}
        isCollapsed={!isRightColumnOpen}
        onToggle={toggleRightColumn}
      />
      <AgentOutputLayout
        activeTabId={activeTabId}
        agent={agentNode}
        isOutputExpanded={isColumnExpanded && isRightColumnOpen}
        labels={{
          agent: translateWorkspace('orchestrator'),
          collapseOutput: translate('collapseOutput'),
          expandOutput: translate('expandOutput'),
          output: translate('output'),
          resizePanes: translate('resizePanes'),
        }}
        narrowView={isRightColumnOpen ? 'output' : 'agent'}
        tabs={tabs}
      />
    </>
  );
}
