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
  pathname: '/acme/moonrise/agent',
  push: vi.fn(),
  user: { isOnboardingCompleted: true } as {
    isOnboardingCompleted?: boolean;
  } | null,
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
    organizationId: 'org-1',
    selectedBrand: { id: 'brand-1', label: 'Moonrise', slug: 'moonrise' },
  }),
}));

vi.mock('@contexts/user/user-context/user-context', () => ({
  useCurrentUser: () => ({ currentUser: mocks.user }),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    activeHref: (path: string) => `/acme/moonrise${path}`,
    orgSlug: 'acme',
  }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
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
  AgentWorkspacePageShell: ({
    showStartScreen,
    threadId,
  }: {
    showStartScreen?: boolean;
    threadId?: string;
  }) => (
    <div
      data-start-screen={String(Boolean(showStartScreen))}
      data-testid="agent-workspace-shell"
    >
      Shell:{threadId}
    </div>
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
    isOutputExpandable,
    tabs,
  }: {
    activeTabId: string;
    agent: ReactNode;
    headerActions?: ReactNode;
    isOutputExpandable?: boolean;
    tabs: ReadonlyArray<{ content: ReactNode; id: string; label: string }>;
  }) => (
    <div
      data-active-tab={activeTabId}
      data-expandable={String(Boolean(isOutputExpandable))}
      data-testid="agent-output-layout"
    >
      <div>{headerActions}</div>
      <div>{agent}</div>
      <div>{tabs.find((tab) => tab.id === activeTabId)?.content}</div>
    </div>
  ),
}));

const { ShellPanelToggleProvider, ShellPanelToggleSlot } = await import(
  '@/components/shell/topbar-leading/shell-panel-toggle.context'
);
const { default: AgentMasterWorkspace } = await import(
  './AgentMasterWorkspace'
);

/** Stands in for the top bar: the slot a page's panel toggle is drawn into. */
function TopBarStub() {
  return <ShellPanelToggleSlot />;
}

describe('AgentMasterWorkspace multi-mode layout switcher', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.host.isContextOpen = false;
    mocks.pathname = '/acme/moonrise/agent';
    mocks.user = { isOnboardingCompleted: true };
    window.localStorage.clear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ outputLayoutMode: 'studio' });
  });

  it('defaults to Studio mode showing Brand Hub and switches cleanly to Board and Focus without remounting the conversation', async () => {
    render(<AgentMasterWorkspace openThreadId={null} />);

    const initialShellNode = screen.getByTestId('agent-workspace-shell');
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
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-expandable',
      'true',
    );
    expect(mocks.captureAnalyticsEvent).toHaveBeenCalledWith(
      'agent_layout_mode_changed',
      { fromMode: 'studio', toMode: 'board' },
    );

    // Switch to Focus mode — keeps AgentOutputLayout and conversation subtree mounted
    fireEvent.pointerDown(
      screen.getByRole('button', { name: 'label: layoutBoard' }),
    );
    fireEvent.click(
      await screen.findByRole('menuitemradio', { name: 'layoutFocus' }),
    );
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'focus',
    );
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-expandable',
      'false',
    );
    expect(screen.getByTestId('agent-focus-workspace')).toHaveAttribute(
      'data-output-empty',
      'true',
    );
    expect(screen.getByTestId('agent-workspace-shell')).toBe(initialShellNode);
    expect(mocks.captureAnalyticsEvent).toHaveBeenLastCalledWith(
      'agent_layout_mode_changed',
      { fromMode: 'board', toMode: 'focus' },
    );
  });

  it('opens Threads on /agent/threads and gives explicit Context priority over Board', () => {
    mocks.pathname = '/acme/moonrise/agent/threads';
    const view = render(<AgentMasterWorkspace openThreadId={null} />);
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'threads',
    );

    // Explicit Context request supersedes active Board/Threads and restores when closed.
    mocks.pathname = '/acme/moonrise/agent';
    useAgentChatStore.setState({ outputLayoutMode: 'board' });
    mocks.host.isContextOpen = true;
    view.rerender(<AgentMasterWorkspace openThreadId={null} />);
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'context',
    );

    mocks.host.isContextOpen = false;
    view.rerender(<AgentMasterWorkspace openThreadId={null} />);
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'board',
    );
  });

  it('passes organizationId and brandId to Desktop workspace.openFolder from Brand Hub', async () => {
    const openFolder = vi.fn().mockResolvedValue(null);
    (window as unknown as { genfeedDesktop?: unknown }).genfeedDesktop = {
      workspace: {
        getState: vi.fn().mockResolvedValue({
          activeWorkspaceId: null,
          workspaces: [],
        }),
        openFolder,
      },
    };
    try {
      render(<AgentMasterWorkspace openThreadId={null} />);
      fireEvent.click(screen.getByRole('button', { name: 'openFolder' }));
      expect(openFolder).toHaveBeenCalledWith({
        brandId: 'brand-1',
        organizationId: 'org-1',
      });
    } finally {
      delete (window as unknown as { genfeedDesktop?: unknown }).genfeedDesktop;
    }
  });

  describe('the top bar panel toggle', () => {
    const renderInShell = () =>
      render(
        <ShellPanelToggleProvider>
          <TopBarStub />
          <AgentMasterWorkspace openThreadId={null} />
        </ShellPanelToggleProvider>,
      );

    it('hides and shows the Threads column', () => {
      renderInShell();

      const toggle = screen.getByTestId('topbar-panel-toggle');
      expect(toggle).toHaveAccessibleName('showThreads');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle);
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
      );
      expect(screen.getByTestId('topbar-panel-toggle')).toHaveAccessibleName(
        'hideThreads',
      );
      expect(screen.getByTestId('topbar-panel-toggle')).toHaveAttribute(
        'aria-expanded',
        'true',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'brand-hub',
      );
    });

    it('shows the start screen only in a new workspace with a brand kit', () => {
      const { rerender } = render(<AgentMasterWorkspace openThreadId={null} />);
      expect(screen.getByTestId('agent-workspace-shell')).toHaveAttribute(
        'data-start-screen',
        'true',
      );

      // Onboarding (the brand kit) is not finished yet.
      mocks.user = { isOnboardingCompleted: false };
      rerender(<AgentMasterWorkspace openThreadId={null} />);
      expect(screen.getByTestId('agent-workspace-shell')).toHaveAttribute(
        'data-start-screen',
        'false',
      );

      // The Orchestrator has started a thread: the suggestions never return.
      mocks.user = { isOnboardingCompleted: true };
      useAgentChatStore.setState({
        threads: [{ id: 'master-1' }, { id: 'thread-1' }] as ReturnType<
          typeof useAgentChatStore.getState
        >['threads'],
      });
      rerender(<AgentMasterWorkspace openThreadId={null} />);
      expect(screen.getByTestId('agent-workspace-shell')).toHaveAttribute(
        'data-start-screen',
        'false',
      );
    });

    it('hides the column even while a thread is open in it', () => {
      render(
        <ShellPanelToggleProvider>
          <TopBarStub />
          <AgentMasterWorkspace openThreadId="thread-1" />
        </ShellPanelToggleProvider>,
      );

      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
      );
      expect(screen.getByTestId('topbar-panel-toggle')).toHaveAttribute(
        'aria-expanded',
        'true',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'brand-hub',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
      );
    });

    it('offers no toggle in Focus, where the conversation is alone', () => {
      useAgentChatStore.setState({ outputLayoutMode: 'focus' });
      renderInShell();

      expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
    });

    it('leaves nothing in the top bar once the Agent is gone', () => {
      const view = renderInShell();
      expect(screen.getByTestId('topbar-panel-toggle')).toBeInTheDocument();

      view.rerender(
        <ShellPanelToggleProvider>
          <TopBarStub />
        </ShellPanelToggleProvider>,
      );
      expect(screen.queryByTestId('topbar-panel-toggle')).toBeNull();
    });
  });
});
