// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { useAgentChatStore } from '@genfeedai/agent';
import type { ContextSidebarContextValue } from '@props/ui/context-sidebar.props';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConversationWorkspaceProps } from '@/features/agents/props/agent-conversation-workspace.props';

const mocks = vi.hoisted(() => ({
  shownConversationRef: { current: null as string | null },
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

vi.mock('@/components/workspace-shell/agent-thread-directory.provider', () => ({
  useAgentThreadDirectory: () => ({
    agentApiService: null,
    buildThreadHref: (id: string) => `/acme/moonrise/agent/${id}`,
    isLoading: false,
    resolution: {},
    shownConversationRef: mocks.shownConversationRef,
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
    mocks.shownConversationRef.current = null;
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

  it('gives the page to the assistant, then to the picked thread', () => {
    const assistant = renderInShell();
    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:master-1',
    );
    assistant.unmount();

    renderInShell({ kind: 'thread', threadId: 'thread-1' });
    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:thread-1',
    );
  });

  it('closes the last thread’s outputs when another one is picked', () => {
    const { rerender } = render(
      <AgentConversationWorkspace kind="thread" threadId="thread-1" />,
    );
    expect(mocks.host.onCloseContext).not.toHaveBeenCalled();

    rerender(<AgentConversationWorkspace kind="thread" threadId="thread-2" />);
    expect(mocks.host.onCloseContext).toHaveBeenCalled();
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
