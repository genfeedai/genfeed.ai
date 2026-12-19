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
import type { AgentThreadsPanelProps } from '@/components/workspace-shell/props/agent-threads-panel.props';
import type { AgentConversationWorkspaceProps } from '@/features/agents/props/agent-conversation-workspace.props';

const mocks = vi.hoisted(() => ({
  host: {
    isContextOpen: false,
    onCloseContext: vi.fn(),
    onOpenContext: vi.fn(),
  },
  master: {
    hasFailed: false,
    isLoading: false,
    masterThreadId: 'master-1' as string | null,
  },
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
    ...mocks.master,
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
  default: ({
    assistantHref,
    isAssistantOpen,
    onNewThread,
    onOpenThread,
    openThreadId,
  }: AgentThreadsPanelProps) => (
    <div
      data-assistant-href={assistantHref}
      data-assistant-open={String(Boolean(isAssistantOpen))}
      data-open-thread={openThreadId ?? ''}
      data-testid="agent-threads-panel"
    >
      <button onClick={onNewThread} type="button">
        New thread
      </button>
      <button onClick={() => onOpenThread?.('thread-2')} type="button">
        Open thread 2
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
const { AgentConversationWorkspace } = await import(
  './AgentConversationWorkspace'
);

/** Stands in for the top bar: the slot a page's panel toggle is drawn into. */
function TopBarStub() {
  return <ShellPanelToggleSlot />;
}

describe('AgentConversationWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.host.isContextOpen = false;
    mocks.master = {
      hasFailed: false,
      isLoading: false,
      masterThreadId: 'master-1',
    };
    mocks.user = { isOnboardingCompleted: true };
    sidebar.isOpen = false;
    sidebar.isMobileOpen = false;
    sidebar.selection = null;
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  const renderInShell = (
    props: AgentConversationWorkspaceProps = { kind: 'assistant' },
  ) =>
    render(
      <ShellPanelToggleProvider>
        <TopBarStub />
        <AgentConversationWorkspace {...props} />
      </ShellPanelToggleProvider>,
    );

  it('lists the threads beside the assistant on its own page', () => {
    renderInShell();

    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:master-1',
    );
    const panel = screen.getByTestId('agent-threads-panel');
    expect(panel).toHaveAttribute('data-assistant-open', 'true');
    expect(panel).toHaveAttribute(
      'data-assistant-href',
      '/acme/moonrise/agent',
    );
    expect(panel).toHaveAttribute('data-open-thread', '');
  });

  it('gives the page to the picked thread and keeps the list', () => {
    renderInShell({ kind: 'thread', threadId: 'thread-1' });

    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:thread-1',
    );
    const panel = screen.getByTestId('agent-threads-panel');
    expect(panel).toHaveAttribute('data-assistant-open', 'false');
    expect(panel).toHaveAttribute('data-open-thread', 'thread-1');
  });

  it('navigates to a picked thread and closes the last one’s outputs', () => {
    renderInShell();
    fireEvent.click(screen.getByRole('button', { name: 'Open thread 2' }));

    expect(mocks.push).toHaveBeenCalledWith('/acme/moonrise/agent/thread-2');
    expect(mocks.host.onCloseContext).toHaveBeenCalled();
  });

  it('starts a new thread from the list', () => {
    renderInShell();
    fireEvent.click(screen.getByRole('button', { name: 'New thread' }));

    expect(mocks.push).toHaveBeenCalledWith('/acme/moonrise/agent/new');
  });

  it('waits for the assistant instead of showing an empty chat in its place', () => {
    mocks.master = { hasFailed: false, isLoading: true, masterThreadId: null };
    const { rerender } = render(
      <AgentConversationWorkspace kind="assistant" />,
    );
    expect(screen.queryByTestId('agent-workspace-shell')).toBeNull();

    // A thread does not depend on the assistant.
    rerender(<AgentConversationWorkspace kind="thread" threadId="thread-1" />);
    expect(screen.getByTestId('agent-workspace-shell')).toBeInTheDocument();
  });

  it('opens and closes the outputs from the top bar', () => {
    const view = renderInShell();
    expect(screen.getByTestId('agent-output-layout')).toHaveAttribute(
      'data-active-tab',
      'closed',
    );
    fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
    expect(mocks.host.onOpenContext).toHaveBeenCalledTimes(1);

    mocks.host.isContextOpen = true;
    view.unmount();
    renderInShell();
    expect(screen.getByTestId('context-panel')).toBeVisible();
    fireEvent.click(screen.getByTestId('topbar-panel-toggle'));
    expect(mocks.host.onCloseContext).toHaveBeenCalledTimes(1);
  });

  it.each([
    { isOpen: true, opens: 1, origin: 'user' },
    { isOpen: true, opens: 0, origin: 'automatic' },
    { isOpen: false, opens: 0, origin: 'user' },
  ] satisfies Array<{
    isOpen: boolean;
    opens: number;
    origin: ContextSidebarSelectionOrigin;
  }>)(
    'opens the panel $opens times for a $origin selection, sidebar open: $isOpen',
    ({ isOpen, opens, origin }) => {
      sidebar.selection = {
        id: 'record-1',
        kind: 'record',
        origin,
        title: 'Carried record',
      };
      sidebar.isOpen = isOpen;
      renderInShell();

      expect(mocks.host.onOpenContext).toHaveBeenCalledTimes(opens);
    },
  );

  it('offers the start screen only on an onboarded member’s empty assistant', () => {
    const startScreen = () =>
      screen
        .getByTestId('agent-workspace-shell')
        .getAttribute('data-start-screen');

    const assistant = renderInShell();
    expect(startScreen()).toBe('true');
    assistant.unmount();

    const thread = renderInShell({ kind: 'thread', threadId: 'thread-1' });
    expect(startScreen()).toBe('false');
    thread.unmount();

    mocks.user = { isOnboardingCompleted: false };
    renderInShell();
    expect(startScreen()).toBe('false');
  });
});
