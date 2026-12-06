// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { useAgentChatStore } from '@genfeedai/agent';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  captureAnalyticsEvent: vi.fn(),
  host: {
    isContextOpen: false,
    onCloseContext: vi.fn(),
    onOpenContext: vi.fn(),
  },
  push: vi.fn(),
}));

vi.mock('@/lib/analytics', () => ({
  ANALYTICS_EVENTS: {
    AGENT_LAYOUT_MODE_CHANGED: 'agent_layout_mode_changed',
    AGENT_OUTPUT_ACTION_CLICKED: 'agent_output_action_clicked',
  },
  captureAnalyticsEvent: mocks.captureAnalyticsEvent,
}));

vi.mock('@contexts/ui/agent-output-host-context', () => ({
  useAgentOutputHost: () => ({
    ...mocks.host,
    contextPanel: <div data-testid="context-panel">Context</div>,
  }),
}));

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => ({
    isMobileOpen: false,
    isOpen: false,
    selection: null,
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: 'brand-1',
    selectedBrand: { id: 'brand-1', label: 'Moonrise', slug: 'moonrise' },
  }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => `/acme/moonrise${path}`,
    orgSlug: 'acme',
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('./agent-workspace-context', () => ({
  useAgentWorkspace: () => ({
    agentApiService: {},
    isLoaded: true,
  }),
}));

vi.mock('./use-master-thread', () => ({
  useMasterThread: () => ({
    hasFailed: false,
    isLoading: false,
    masterThreadId: 'master-1',
  }),
}));

vi.mock('./use-thread-resolution', () => ({
  useThreadResolution: () => ({
    hasMoreResolved: false,
    isLoadingMoreResolved: false,
    loadMoreResolved: vi.fn(),
    pendingThreadIds: new Set<string>(),
    reopenThread: vi.fn(),
    resolveThread: vi.fn(),
    resolvedThreads: [],
  }),
}));

vi.mock('./use-agent-thread-links', () => ({
  useAgentThreadLinks: () => ({
    buildThreadHref: (id: string) => `/acme/moonrise/agent/${id}`,
    openFullThread: vi.fn(),
  }),
}));

vi.mock('@genfeedai/agent/components/useAgentThreadPrefetch', () => ({
  useAgentThreadPrefetch: () => ({ prefetchThread: vi.fn() }),
}));

vi.mock('./AgentWorkspacePageShell', () => ({
  AgentWorkspacePageShell: ({ threadId }: { threadId?: string }) => (
    <div data-testid="agent-workspace-shell">Shell:{threadId}</div>
  ),
}));

vi.mock('@/components/workspace-shell/AgentThreadsPanel', () => ({
  default: () => <div data-testid="agent-threads-panel">Threads</div>,
}));

vi.mock('@ui/layout/agent-output-layout/AgentOutputLayout', () => ({
  default: ({
    activeTabId,
    agent,
    headerActions,
    tabs,
  }: {
    activeTabId: string;
    agent: ReactNode;
    headerActions?: ReactNode;
    tabs: ReadonlyArray<{ content: ReactNode; id: string; label: string }>;
  }) => (
    <div data-active-tab={activeTabId} data-testid="agent-output-layout">
      <div>{headerActions}</div>
      <div>{agent}</div>
      <div>{tabs.find((tab) => tab.id === activeTabId)?.content}</div>
    </div>
  ),
}));

const { default: AgentMasterWorkspace } = await import(
  './AgentMasterWorkspace'
);

describe('AgentMasterWorkspace multi-mode layout switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ outputLayoutMode: 'studio' });
  });

  it('defaults to Studio mode showing Brand Hub and switches cleanly to Board and Focus with telemetry', async () => {
    render(<AgentMasterWorkspace openThreadId={null} />);

    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'brand-hub',
    );
    expect(screen.getByTestId('agent-brand-hub-panel')).toBeInTheDocument();

    // Switch to Board mode via ViewMenu
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'label: layoutStudio' }),
    );
    fireEvent.click(
      await screen.findByRole('menuitemradio', { name: 'layoutBoard' }),
    );
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'board',
    );
    expect(mocks.captureAnalyticsEvent).toHaveBeenCalledWith(
      'agent_layout_mode_changed',
      { fromMode: 'studio', toMode: 'board' },
    );

    // Switch to Focus mode (full-width conversation, no split output layout)
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'label: layoutBoard' }),
    );
    fireEvent.click(
      await screen.findByRole('menuitemradio', { name: 'layoutFocus' }),
    );
    expect(screen.getByTestId('agent-focus-workspace')).toBeInTheDocument();
    expect(screen.queryByTestId('agent-output-layout')).toBeNull();
    expect(mocks.captureAnalyticsEvent).toHaveBeenLastCalledWith(
      'agent_layout_mode_changed',
      { fromMode: 'board', toMode: 'focus' },
    );
  });
});
