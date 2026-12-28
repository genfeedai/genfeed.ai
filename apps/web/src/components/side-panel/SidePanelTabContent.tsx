'use client';

import type { SidePanelAppTab } from '@genfeedai/props/ui/side-panel.props';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { SkeletonList } from '@ui/display/skeleton/skeleton';
import { getClosableTabId } from '@ui/primitives/closable-tabs';
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import SidePanelTabList from './SidePanelTabList';
import { SIDE_PANEL_ID_PREFIX } from './SidePanelTabRow';
import { useSidePanel } from './side-panel.context';

function TabPending() {
  return (
    <div className="p-4">
      <SkeletonList />
    </div>
  );
}

// Each tab is its own chunk, loaded when the tab is first opened. Next.js reads
// the options at build time, so each call spells them out.
const TAB_CONTENT: Record<Exclude<SidePanelAppTab, 'chat'>, ComponentType> = {
  assets: dynamic(() => import('./tabs/AssetsTab'), {
    loading: TabPending,
    ssr: false,
  }),
  notifications: dynamic(() => import('./tabs/NotificationsTab'), {
    loading: TabPending,
    ssr: false,
  }),
  post: dynamic(() => import('./tabs/PostTab'), {
    loading: TabPending,
    ssr: false,
  }),
  references: dynamic(() => import('./tabs/ReferencesTab'), {
    loading: TabPending,
    ssr: false,
  }),
  storyboard: dynamic(() => import('./tabs/StoryboardTab'), {
    loading: TabPending,
    ssr: false,
  }),
  'workflow-runs': dynamic(() => import('./tabs/WorkflowRunsTab'), {
    loading: TabPending,
    ssr: false,
  }),
};

/**
 * The tab in front, or the list of tabs to open. A tab behind another one is
 * not mounted, so it neither loads nor polls; what it had loaded is cached.
 */
export default function SidePanelTabContent() {
  const panel = useSidePanel();
  if (!panel?.isOpen) {
    return null;
  }

  const { activeTab, scopeKey } = panel;
  if (activeTab === null) {
    return <SidePanelTabList />;
  }
  if (activeTab === 'details' || activeTab === 'chat') {
    return null;
  }

  const Content = TAB_CONTENT[activeTab];
  return (
    <div
      aria-labelledby={getClosableTabId(SIDE_PANEL_ID_PREFIX, activeTab)}
      className="flex min-h-0 flex-1 flex-col"
      data-testid={`side-panel-tab-${activeTab}`}
      // Another brand's tab starts over.
      key={`${scopeKey}:${activeTab}`}
      role="tabpanel"
    >
      <ErrorBoundary presentation="inline">
        <Content />
      </ErrorBoundary>
    </div>
  );
}
