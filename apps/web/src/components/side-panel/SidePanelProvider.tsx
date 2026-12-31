'use client';

import { AgentDockProvider } from '@contexts/ui/agent-dock-context';
import { useContextSidebar } from '@contexts/ui/context-sidebar-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import type {
  SidePanelAppTab,
  SidePanelContextValue,
  SidePanelProviderProps,
  SidePanelScopeState,
  SidePanelTab,
  SidePanelTool,
} from '@genfeedai/props/ui/side-panel.props';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { usePathname } from 'next/navigation';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  useIsCompactViewport,
  useIsSinglePaneViewport,
} from '@/components/workspace-shell/use-compact-viewport';
import { normalizeProtectedPathname } from '@/lib/navigation/operator-shell';
import { isAgentRoute } from '@/lib/workspace-shell/agent-dock-routes';
import { isAgentOutputRoute } from '@/lib/workspace-shell/agent-output-routes';
import { SidePanelContext } from './side-panel.context';
import {
  createSidePanelStore,
  NO_SIDE_PANEL_STATES,
} from './side-panel-storage.util';
import { useSidePanelEntries } from './use-side-panel-entries';

const CLOSED: SidePanelScopeState = {
  activeTab: null,
  isOpen: false,
  tabs: [],
};

/**
 * The one right-hand panel and its tabs. It sits above the top bar and the
 * shell, so the toggle, ⌘J and the panel share one state.
 *
 * Details is not stored: it is on screen exactly while the page's context
 * sidebar is open, so a selection covers the open tabs and gives them back
 * when it goes. The other tabs are remembered per organization and brand, ids
 * only, so switching never shows another brand's tabs or data.
 */
export default function SidePanelProvider({
  children,
  isAdmin,
  isHosted,
}: SidePanelProviderProps) {
  const { brandId, isBrandScopeResolved, organizationId } = useBrand();
  const contextSidebar = useContextSidebar();
  // Until the brand is known, a tab would be stored where no reload looks.
  const entries = useSidePanelEntries(
    isHosted && !isAdmin && isBrandScopeResolved && organizationId !== '',
  );
  const isCompact = useIsCompactViewport();
  const isSinglePane = useIsSinglePaneViewport();
  const pathname = usePathname();
  const route = normalizeProtectedPathname(pathname ?? '');
  const scopeKey = isAdmin ? 'admin' : `${organizationId}:${brandId || '~'}`;
  const [store] = useState(createSidePanelStore);
  const states = useSyncExternalStore(
    store.subscribe,
    store.get,
    () => NO_SIDE_PANEL_STATES,
  );
  // The phone drawer covers the page, so a reload never reopens it.
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isFullWidthRequested, setIsFullWidthRequested] = useState(false);
  const [shouldFocusList, setShouldFocusList] = useState(false);
  const [closedDetailsKey, setClosedDetailsKey] = useState<string | null>(null);
  const [wasDetailsInFront, setWasDetailsInFront] = useState(false);
  const [tool, setTool] = useState<SidePanelTool | null>(null);
  const [hiddenToolKey, setHiddenToolKey] = useState<string | null>(null);
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  const stored = states[scopeKey] ?? CLOSED;
  const appTabs = useMemo(
    () =>
      stored.tabs.filter((tab) =>
        entries.some(
          (entry) =>
            entry.id === tab &&
            (entry.blockedReason === null || entry.blockedReason === 'loading'),
        ),
      ),
    [entries, stored.tabs],
  );
  const selection = contextSidebar?.selection ?? null;
  const selectionKey = selection ? `${selection.kind}:${selection.id}` : null;
  const detailsKey = tool ? tool.key : selectionKey;
  const isDetailsInFront =
    isHosted &&
    (tool
      ? tool.key !== hiddenToolKey
      : Boolean(
          selection &&
            (isCompact ? contextSidebar?.isMobileOpen : contextSidebar?.isOpen),
        ));
  // The open project's own output, as opposed to a tool someone opened.
  const isPageOutput = Boolean(tool && !tool.onClose);
  // A tool opened again after another tab covered it comes back in front. A
  // project's output starts behind the conversation where only one fits.
  useResetOnChange([tool?.key], () => {
    setHiddenToolKey(tool && isPageOutput && isSinglePane ? tool.key : null);
  });
  const hasDetails =
    isHosted &&
    detailsKey !== null &&
    (isDetailsInFront || detailsKey !== closedDetailsKey);
  const isStoredOpen =
    entries.length > 0 && (isCompact ? isDrawerOpen : stored.isOpen);
  // The tab in front may be one this page cannot show (Chat on the Agent
  // page). Another open tab stands in; with none, the panel stays shut.
  const visibleAppTab =
    stored.activeTab === null || appTabs.includes(stored.activeTab)
      ? stored.activeTab
      : (appTabs.at(-1) ?? 'none');
  const isOpen = isDetailsInFront || (isStoredOpen && visibleAppTab !== 'none');
  const activeTab: SidePanelTab | null = isDetailsInFront
    ? 'details'
    : visibleAppTab === 'none'
      ? null
      : visibleAppTab;
  const isFullWidth = isFullWidthRequested && isOpen && !isCompact;

  // A link followed from the panel shows the page it leads to. On a phone the
  // conversation stays up, since the agent may move the page behind it.
  useResetOnChange([pathname], () => {
    setIsFullWidthRequested(false);
    if (activeTab !== 'chat') {
      setIsDrawerOpen(false);
    }
  });

  const holdAutomaticSelections = contextSidebar?.holdAutomaticSelections;
  const hasAppTabInFront = isOpen && !isDetailsInFront && activeTab !== null;
  // What a page selects on its own stays behind an open tab, and out of the way
  // on pages that already fill both columns.
  const isAutomaticHeld =
    hasAppTabInFront ||
    isAgentOutputRoute(route) ||
    (isSinglePane && isAgentRoute(route));
  // Known before the sidebar looks at a selection made in the same commit.
  useLayoutEffect(() => {
    holdAutomaticSelections?.(isAutomaticHeld);
  }, [holdAutomaticSelections, isAutomaticHeld]);

  const updateStored = useCallback(
    (update: (current: SidePanelScopeState) => SidePanelScopeState) =>
      store.update((current) => ({
        ...current,
        [scopeKey]: update(current[scopeKey] ?? CLOSED),
      })),
    [scopeKey, store],
  );

  const collapseDetails = contextSidebar?.collapse;
  const closeDetails = contextSidebar?.close;
  const hideDetails = contextSidebar?.hide;
  const revealDetails = contextSidebar?.reveal;
  const toolKey = tool?.key ?? null;
  const closeTool = tool?.onClose;

  const bringForward = useCallback(
    (tab: SidePanelAppTab | null) => {
      setShouldFocusList(tab === null);
      setHiddenToolKey(toolKey);
      collapseDetails?.();
      setIsDrawerOpen(true);
      updateStored((current) => ({
        activeTab: tab,
        isOpen: true,
        tabs:
          tab === null || current.tabs.includes(tab)
            ? current.tabs
            : [...current.tabs, tab],
      }));
    },
    [collapseDetails, toolKey, updateStored],
  );

  const openTab = useCallback(
    (tab: SidePanelTab) => {
      if (tab !== 'details') {
        bringForward(tab);
        return;
      }
      setClosedDetailsKey(null);
      setHiddenToolKey(null);
      if (!toolKey) {
        revealDetails?.();
      }
    },
    [bringForward, revealDetails, toolKey],
  );

  const showList = useCallback(() => bringForward(null), [bringForward]);

  const closeTab = useCallback(
    (tab: SidePanelTab) => {
      if (tab === 'details') {
        if (isPageOutput) {
          return;
        }
        setClosedDetailsKey(detailsKey);
        if (closeTool) {
          closeTool();
        } else {
          closeDetails?.();
        }
        // Closing a tab leaves the panel up, on another tab or on the list.
        setIsDrawerOpen(true);
        setShouldFocusList(appTabs.length === 0);
        updateStored((current) => ({
          ...current,
          activeTab:
            current.activeTab && appTabs.includes(current.activeTab)
              ? current.activeTab
              : (appTabs.at(-1) ?? null),
          isOpen: true,
        }));
        return;
      }

      const index = appTabs.indexOf(tab);
      const next = appTabs[index + 1] ?? appTabs[index - 1] ?? null;
      const isInFront = activeTab === tab;
      if (isInFront && next === null && hasDetails) {
        openTab('details');
      } else if (isInFront) {
        setShouldFocusList(next === null);
      }
      updateStored((current) => ({
        activeTab: current.activeTab === tab ? next : current.activeTab,
        // Details now holds the panel open, so deselecting closes it.
        isOpen: current.isOpen && !(isInFront && next === null && hasDetails),
        tabs: current.tabs.filter((item) => item !== tab),
      }));
    },
    [
      activeTab,
      appTabs,
      closeDetails,
      closeTool,
      detailsKey,
      hasDetails,
      isPageOutput,
      openTab,
      updateStored,
    ],
  );

  const close = useCallback(() => {
    setWasDetailsInFront(isDetailsInFront);
    setIsFullWidthRequested(false);
    setIsDrawerOpen(false);
    updateStored((current) => ({ ...current, isOpen: false }));
    if (!isDetailsInFront) {
      return;
    }
    if (isPageOutput) {
      setHiddenToolKey(toolKey);
      return;
    }
    // An asset stays selected and comes back with the panel. Any other page
    // deselects, so picking the same record opens it again.
    if (closeTool) {
      closeTool();
    } else {
      hideDetails?.();
    }
  }, [
    closeTool,
    hideDetails,
    isDetailsInFront,
    isPageOutput,
    toolKey,
    updateStored,
  ]);

  const canOpen = isHosted && (entries.length > 0 || detailsKey !== null);
  const open = useCallback(() => {
    if (!canOpen) {
      return;
    }
    if (
      detailsKey !== null &&
      (isPageOutput || wasDetailsInFront || appTabs.length === 0)
    ) {
      openTab('details');
      return;
    }
    bringForward(
      stored.activeTab && appTabs.includes(stored.activeTab)
        ? stored.activeTab
        : (appTabs.at(-1) ?? null),
    );
  }, [
    appTabs,
    bringForward,
    canOpen,
    detailsKey,
    isPageOutput,
    openTab,
    stored.activeTab,
    wasDetailsInFront,
  ]);

  const toggle = isOpen ? close : open;
  const toggleFullWidth = useCallback(
    () => setIsFullWidthRequested((current) => !current),
    [],
  );
  const openChat = useCallback(() => openTab('chat'), [openTab]);
  const isChatAvailable = entries.some(
    (entry) => entry.id === 'chat' && entry.blockedReason === null,
  );
  const detailsLabel = tool?.label ?? selection?.title ?? null;

  const value = useMemo<SidePanelContextValue>(
    () => ({
      activeTab,
      canOpen,
      close,
      closeTab,
      detailsLabel,
      entries,
      isFullWidth,
      isOpen,
      open,
      openTab,
      scopeKey,
      setTool,
      setTopbarSlot,
      shouldFocusList,
      showList,
      tabs: hasDetails ? ['details', ...appTabs] : appTabs,
      toggle,
      toggleFullWidth,
      toggleRef,
      tool,
      topbarSlot,
    }),
    [
      activeTab,
      appTabs,
      canOpen,
      close,
      closeTab,
      detailsLabel,
      entries,
      hasDetails,
      isFullWidth,
      isOpen,
      open,
      openTab,
      scopeKey,
      shouldFocusList,
      showList,
      toggle,
      toggleFullWidth,
      tool,
      topbarSlot,
    ],
  );

  return (
    <SidePanelContext value={value}>
      <AgentDockProvider
        isAvailable={isChatAvailable}
        isOpen={isOpen && activeTab === 'chat'}
        onClose={close}
        onOpen={openChat}
      >
        {children}
      </AgentDockProvider>
    </SidePanelContext>
  );
}
