// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { useAgentChatStore } from '@genfeedai/agent';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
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

const { AgentConversationWorkspace } = await import(
  './AgentConversationWorkspace'
);

describe('AgentConversationWorkspace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.master = {
      hasFailed: false,
      isLoading: false,
      masterThreadId: 'master-1',
    };
    mocks.user = { isOnboardingCompleted: true };
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('gives the page to the assistant, then to the picked thread', () => {
    const { rerender } = render(
      <AgentConversationWorkspace kind="assistant" />,
    );
    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:master-1',
    );

    rerender(<AgentConversationWorkspace kind="thread" threadId="thread-1" />);
    expect(screen.getByTestId('agent-workspace-shell')).toHaveTextContent(
      'Shell:thread-1',
    );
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

  it('offers an onboarded member the start screen on New thread and an empty assistant', () => {
    const startScreen = () =>
      screen
        .getByTestId('agent-workspace-shell')
        .getAttribute('data-start-screen');

    const { rerender } = render(
      <AgentConversationWorkspace kind="assistant" />,
    );
    expect(startScreen()).toBe('true');

    rerender(<AgentConversationWorkspace kind="thread" threadId="thread-1" />);
    expect(startScreen()).toBe('false');

    rerender(<AgentConversationWorkspace kind="thread" />);
    expect(startScreen()).toBe('true');

    mocks.user = { isOnboardingCompleted: false };
    rerender(<AgentConversationWorkspace kind="assistant" />);
    expect(startScreen()).toBe('false');

    rerender(<AgentConversationWorkspace kind="thread" />);
    expect(startScreen()).toBe('false');
  });
});
