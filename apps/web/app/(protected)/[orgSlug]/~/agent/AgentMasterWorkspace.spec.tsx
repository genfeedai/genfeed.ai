// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { useAgentChatStore } from '@genfeedai/agent';
import type {
  ContextSidebarContextValue,
  ContextSidebarSelectionOrigin,
} from '@props/ui/context-sidebar.props';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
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

vi.mock('@contexts/ui/agent-output-host-context', () => ({
  useAgentOutputHost: () => ({
    ...mocks.host,
    contextPanel: <div data-testid="context-panel">Context</div>,
  }),
}));

const sidebar = vi.hoisted(() => {
  const state: {
    isMobileOpen: boolean;
    isOpen: boolean;
    selection: ContextSidebarContextValue['selection'];
  } = {
    isMobileOpen: false,
    isOpen: false,
    selection: null,
  };
  return state;
});
vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => sidebar,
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
  default: ({ onNewThread }: { onNewThread?: () => void }) => (
    <div data-testid="agent-threads-panel">
      Threads
      <button onClick={onNewThread} type="button">
        New thread
      </button>
    </div>
  ),
}));

vi.mock('@ui/layout/agent-output-layout/AgentOutputLayout', () => ({
  default: ({
    activeTabId,
    agent,
    isOutputExpandable,
    isOutputExpanded,
    narrowView,
    tabs,
  }: {
    activeTabId: string;
    agent: ReactNode;
    isOutputExpandable?: boolean;
    isOutputExpanded?: boolean;
    narrowView?: 'agent' | 'output';
    tabs: ReadonlyArray<{ content: ReactNode; id: string; label: string }>;
  }) => (
    <div
      data-active-tab={activeTabId}
      data-expandable={String(Boolean(isOutputExpandable))}
      data-expanded={String(Boolean(isOutputExpanded))}
      data-narrow-view={narrowView}
      data-testid="agent-output-layout"
    >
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

describe('AgentMasterWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.host.isContextOpen = false;
    sidebar.isOpen = false;
    sidebar.isMobileOpen = false;
    sidebar.selection = null;
    mocks.pathname = '/acme/moonrise/agent';
    mocks.user = { isOnboardingCompleted: true };
    window.localStorage.clear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('opens with the right column closed and has no view switch', () => {
    render(<AgentMasterWorkspace openThreadId={null} />);

    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'closed',
    );
    expect(screen.getByTestId('agent-right-column-closed')).toBeInTheDocument();
    // One expand icon only, in the top bar: the column draws none of its own.
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-expandable',
      'false',
    );
  });

  it('opens Threads on /agent/threads and gives explicit Context priority', () => {
    mocks.pathname = '/acme/moonrise/agent/threads';
    const view = render(<AgentMasterWorkspace openThreadId={null} />);
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'threads',
    );

    // Explicit Context request supersedes Threads and restores when closed.
    mocks.pathname = '/acme/moonrise/agent';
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
      'closed',
    );
  });

  it('starts a new thread from the list', () => {
    mocks.pathname = '/acme/moonrise/agent/threads';
    render(<AgentMasterWorkspace openThreadId={null} />);

    fireEvent.click(screen.getByRole('button', { name: 'New thread' }));

    expect(mocks.push).toHaveBeenCalledWith('/acme/moonrise/agent/new');
  });

  describe('the top bar panel toggle', () => {
    const renderInShell = () =>
      render(
        <ShellPanelToggleProvider>
          <TopBarStub />
          <AgentMasterWorkspace openThreadId={null} />
        </ShellPanelToggleProvider>,
      );

    it.each([
      { origin: 'automatic', isOpen: true },
      { origin: 'user', isOpen: false },
    ] satisfies Array<{
      origin: ContextSidebarSelectionOrigin;
      isOpen: boolean;
    }>)(
      'opens Threads for a passive $origin context selection',
      ({ origin, isOpen }) => {
        sidebar.selection = {
          id: 'record-1',
          kind: 'record',
          title: 'Carried record',
          origin,
        };
        sidebar.isOpen = isOpen;
        renderInShell();
        fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
        expect(screen.getByTestId('agent-threads-panel')).toBeVisible();
      },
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
        'closed',
      );
    });

    it('reopens /agent split after the operator chose split and left the page', () => {
      const { unmount } = renderInShell();
      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      unmount();

      renderInShell();
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
      );
      expect(screen.getByTestId('topbar-panel-toggle')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });

    it('reopens /agent focused after the operator closed the column on a thread', () => {
      window.localStorage.setItem('genfeed:agent-layout', 'split');
      mocks.pathname = '/acme/moonrise/agent/thread-1';
      const { unmount } = render(
        <ShellPanelToggleProvider>
          <TopBarStub />
          <AgentMasterWorkspace openThreadId="thread-1" />
        </ShellPanelToggleProvider>,
      );
      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      unmount();

      mocks.pathname = '/acme/moonrise/agent';
      renderInShell();
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'closed',
      );
    });

    it('still opens a thread named in the URL when the last layout was focused', () => {
      window.localStorage.setItem('genfeed:agent-layout', 'focused');
      mocks.pathname = '/acme/moonrise/agent/thread-1';
      render(<AgentMasterWorkspace openThreadId="thread-1" />);
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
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
        'closed',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-active-tab',
        'threads',
      );
    });

    it('expands the column to the full page from the top bar only', () => {
      renderInShell();
      // Closed: there is nothing to expand.
      expect(screen.queryByTestId('topbar-panel-expand')).toBeNull();

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      const expand = screen.getByTestId('topbar-panel-expand');
      expect(expand).toHaveAccessibleName('expandOutput');
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-expanded',
        'false',
      );

      fireEvent.click(expand);
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-expanded',
        'true',
      );
      expect(screen.getByTestId('topbar-panel-expand')).toHaveAccessibleName(
        'collapseOutput',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-expand'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-expanded',
        'false',
      );
    });

    it('closing the column also leaves the expanded page', () => {
      renderInShell();
      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      fireEvent.click(screen.getByTestId('topbar-panel-expand'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-expanded',
        'true',
      );

      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-expanded',
        'false',
      );
      expect(screen.queryByTestId('topbar-panel-expand')).toBeNull();
    });

    it('on a small screen, the panel icon switches between the conversation and the column', () => {
      renderInShell();
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-narrow-view',
        'agent',
      );
      fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
      expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
        'data-narrow-view',
        'output',
      );
    });

    it('closes the column when Context is showing in it', () => {
      mocks.host.isContextOpen = true;
      renderInShell();

      const toggle = screen.getByTestId('topbar-panel-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(toggle);
      expect(mocks.host.onCloseContext).toHaveBeenCalled();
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
