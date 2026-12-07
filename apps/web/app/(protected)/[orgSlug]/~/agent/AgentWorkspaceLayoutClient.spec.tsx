import { resetDesktopLocalToolsCache } from '@genfeedai/agent/hooks/use-desktop-local-tools';
import type { AgentRunRecord } from '@genfeedai/agent/stores/agent-chat.store.run';
import { act, render, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentWorkspaceLayoutClient } from './AgentWorkspaceLayoutClient';

const routerReplace = vi.fn();
const sendMessage = vi.fn();
const touchSession = vi.fn();
const getToken = vi.fn();
const useAgentChatStreamSpy = vi.fn();
// Hoisted: the `@genfeedai/agent` factory reads `getThreads` eagerly as a
// property value, so a plain `const` would still be in its temporal dead zone
// when the hoisted `vi.mock` runs.
const { getThreads } = vi.hoisted(() => ({
  getThreads: vi.fn(),
}));

const navigationState = {
  params: {
    orgSlug: 'acme-org',
    brandSlug: 'acme-creator',
  } as { id?: string; threadId?: string; orgSlug?: string; brandSlug?: string },
  pathname: '/agent/new',
  searchParams: new URLSearchParams(),
};

const storeState = {
  activeThreadId: 'thread-existing' as string | null,
  draftRuntimeKey: null as string | null,
  setError: vi.fn(),
  upsertThread: vi.fn(),
  messages: [] as Array<{ content: string }>,
  runsByThread: {} as Record<string, AgentRunRecord>,
  stream: { isStreaming: false },
  threads: [] as Array<{
    brandId?: string | null;
    id: string;
    organizationId?: string;
    status?: string;
  }>,
};

type MockBrand = {
  id: string;
  organization: { id?: string; slug: string };
  slug: string;
};

const AUTHORIZED_BRANDS: MockBrand[] = [
  {
    id: 'brand-1',
    organization: { id: 'org-1', slug: 'acme-org' },
    slug: 'acme-creator',
  },
  {
    id: 'brand-2',
    organization: { id: 'org-1', slug: 'acme-org' },
    slug: 'second-brand',
  },
];

const brandState = {
  brandId: 'brand-1',
  brands: AUTHORIZED_BRANDS,
  isBrandScopeResolved: true,
  organizationId: 'org-1',
  accountType: 'CREATOR',
};

vi.mock('@genfeedai/auth-client/react', () => ({
  useAuth: () => ({
    getToken: vi.fn().mockResolvedValue('token'),
    isLoaded: true,
  }),
  useSession: () => ({
    session: {
      touch: touchSession,
    },
  }),
}));

vi.mock('@genfeedai/hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken,
    isLoaded: true,
  }),
}));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({
    brandId: brandState.brandId,
    brands: brandState.brands,
    isBrandScopeResolved: brandState.isBrandScopeResolved,
    organizationId: brandState.organizationId,
    selectedBrand: {
      id: 'brand-1',
      organization: { slug: 'acme-org', accountType: brandState.accountType },
      slug: 'acme-creator',
    },
  }),
}));

vi.mock('@genfeedai/agent', () => ({
  AgentApiService: class AgentApiService {
    getThreads = getThreads;
  },
  AgentApiServiceProvider: ({ children }: PropsWithChildren) => <>{children}</>,
  isRenderableThreadId: (id: string) =>
    Boolean(id && id !== 'undefined' && id !== 'null'),
  AgentFullPage: ({
    children,
    threadId,
  }: PropsWithChildren<{ threadId?: string }>) => (
    <div data-testid="agent-full-page" data-thread-id={threadId ?? ''}>
      {children}
    </div>
  ),
  useAgentChatStore: Object.assign(
    (selector: (state: typeof storeState) => unknown) => selector(storeState),
    { getState: () => storeState },
  ),
  useAgentChatStream: ({ apiService }: { apiService: unknown }) => {
    useAgentChatStreamSpy(apiService);
    return { sendMessage };
  },
}));

vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    JWT_LABEL: 'jwt',
  },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: {
    error: vi.fn(),
  },
}));

vi.mock('@services/external/services.service', () => ({
  ServicesService: class ServicesService {
    postConnect = vi.fn();
  },
}));

vi.mock('next/navigation', () => ({
  useParams: () => navigationState.params,
  usePathname: () => navigationState.pathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: routerReplace,
  }),
  useSearchParams: () => navigationState.searchParams,
}));

describe('AgentWorkspaceLayoutClient', () => {
  beforeEach(() => {
    navigationState.params = { orgSlug: 'acme-org', brandSlug: 'acme-creator' };
    navigationState.pathname = '/agent/new';
    navigationState.searchParams = new URLSearchParams();
    storeState.activeThreadId = 'thread-existing';
    storeState.draftRuntimeKey = null;
    storeState.threads = [];
    storeState.messages = [];
    storeState.runsByThread = {};
    storeState.stream.isStreaming = false;
    storeState.setError.mockReset();
    brandState.brandId = 'brand-1';
    brandState.brands = AUTHORIZED_BRANDS;
    brandState.isBrandScopeResolved = true;
    brandState.organizationId = 'org-1';
    brandState.accountType = 'CREATOR';
    routerReplace.mockReset();
    sendMessage.mockReset();
    sendMessage.mockResolvedValue(undefined);
    touchSession.mockReset();
    getToken.mockReset();
    getToken.mockResolvedValue('token');
    useAgentChatStreamSpy.mockClear();
    storeState.upsertThread.mockReset();
    getThreads.mockReset();
    getThreads.mockResolvedValue([]);
  });

  it('reuses a protected-shell agent service when one is provided', () => {
    const providedAgentApiService = {};

    render(
      <AgentWorkspaceLayoutClient
        agentApiService={providedAgentApiService as never}
      >
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    expect(useAgentChatStreamSpy).toHaveBeenCalledWith(providedAgentApiService);
  });

  it('does not immediately redirect /agent/new back to the previously active thread', async () => {
    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(routerReplace).not.toHaveBeenCalled();
    expect(getThreads).not.toHaveBeenCalled();
  });

  it('redirects a deep-linked thread to the brand that owns it', async () => {
    navigationState.pathname = '/agent/thread-on-other-brand';
    storeState.activeThreadId = 'thread-on-other-brand';
    storeState.threads = [
      {
        brandId: 'brand-2',
        id: 'thread-on-other-brand',
        organizationId: 'org-1',
        status: 'archived',
      },
    ];

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith(
        '/acme-org/second-brand/agent/thread-on-other-brand',
      );
    });
  });

  it('does not redirect when the open thread already matches the route brand', async () => {
    navigationState.pathname = '/agent/thread-same-brand';
    storeState.activeThreadId = 'thread-same-brand';
    storeState.threads = [
      {
        brandId: 'brand-1',
        id: 'thread-same-brand',
        organizationId: 'org-1',
        status: 'active',
      },
    ];

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(routerReplace).not.toHaveBeenCalled();
  });

  it('keeps bare /agent on the master instead of resuming a thread', async () => {
    navigationState.pathname = '/agent';
    navigationState.params = { orgSlug: 'acme-org', brandSlug: undefined };
    storeState.activeThreadId = null;

    const view = render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    // The master opens in the store once the page loads it.
    storeState.activeThreadId = 'master-thread';
    view.rerender(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(getThreads).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it('preserves explicit thread routes', async () => {
    navigationState.pathname = '/agent/explicit-thread';
    navigationState.params.id = 'explicit-thread';
    storeState.activeThreadId = null;

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(getThreads).not.toHaveBeenCalled();
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it('navigates to the newly created thread after /agent/new produces a different active thread id', async () => {
    const view = render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    storeState.activeThreadId = 'thread-new';

    view.rerender(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(routerReplace).toHaveBeenCalledWith(
        '/acme-org/acme-creator/agent/thread-new?view=full',
      );
    });
  });

  it('starts Library review in Manual mode even when another mode was saved', async () => {
    navigationState.pathname = '/org-123/~/agent/new';
    navigationState.searchParams = new URLSearchParams(
      'prompt=review&agentMode=manual',
    );
    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(
        'review',
        expect.objectContaining({ agentMode: 'manual', forceNewThread: true }),
      ),
    );
  });

  it('recognizes org-scoped /agent/new routes when bootstrapping prefills', async () => {
    navigationState.pathname = '/org-123/~/agent/new';
    navigationState.searchParams = new URLSearchParams('prompt=hello');

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith('hello', {
        brandId: 'brand-1',
        forceNewThread: true,
        signal: expect.any(AbortSignal),
        source: 'agent',
      });
    });
  });

  it('turns workspace task query context into an Agent prefill', async () => {
    navigationState.pathname = '/org-123/~/agent/new';
    navigationState.searchParams = new URLSearchParams({
      taskExecutionPath: 'caption_generation',
      taskId: 'task-42',
      taskOutputType: 'newsletter',
      taskSource: 'workspace',
      taskTitle: 'Draft the weekly update',
    });

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        'Continue the workspace task "Draft the weekly update". Task id: task-42. Requested output: newsletter. Execution path: caption_generation.',
        {
          brandId: 'brand-1',
          forceNewThread: true,
          signal: expect.any(AbortSignal),
          source: 'agent',
        },
      );
    });
  });

  it('boots a prefilled prompt only once per query string', async () => {
    navigationState.searchParams = new URLSearchParams('prompt=hello');
    const view = render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith('hello', {
        brandId: 'brand-1',
        forceNewThread: true,
        signal: expect.any(AbortSignal),
        source: 'agent',
      });
    });

    view.rerender(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('waits for the brand scope before bootstrapping a prefilled prompt (#2702)', async () => {
    navigationState.searchParams = new URLSearchParams('prompt=hello');
    brandState.isBrandScopeResolved = false;
    const view = render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await Promise.resolve();
    expect(sendMessage).not.toHaveBeenCalled();

    brandState.isBrandScopeResolved = true;
    view.rerender(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith('hello', {
        brandId: 'brand-1',
        forceNewThread: true,
        signal: expect.any(AbortSignal),
        source: 'agent',
      });
    });
  });

  it('does not look up a thread to resume when a prefill prompt is bootstrapping one', async () => {
    navigationState.pathname = '/agent/new';
    navigationState.searchParams = new URLSearchParams('prompt=hello');
    storeState.activeThreadId = null;

    render(
      <AgentWorkspaceLayoutClient>
        <div>child</div>
      </AgentWorkspaceLayoutClient>,
    );

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalled();
    });

    expect(getThreads).not.toHaveBeenCalled();
  });

  it('routes a prefilled prompt through the local Desktop CLI when draftRuntimeKey is local', async () => {
    resetDesktopLocalToolsCache();
    navigationState.pathname = '/agent/new';
    navigationState.searchParams = new URLSearchParams('prompt=Draft a hook');
    storeState.activeThreadId = null;
    storeState.draftRuntimeKey = 'local/claude-cli';

    const startTurn = vi.fn().mockResolvedValue({
      threadId: 'thread-local-1',
      turnId: 'turn-12345678',
    });
    (
      window as Window & {
        genfeedDesktop?: unknown;
      }
    ).genfeedDesktop = {
      agentRuntime: {
        cancelTurn: vi.fn().mockResolvedValue(undefined),
        onEvent: vi.fn(() => () => undefined),
        startTurn,
      },
      app: {
        detectLocalTools: vi.fn().mockResolvedValue({
          anyDetected: true,
          claude: true,
          codex: false,
          detected: ['claude'],
          grok: false,
        }),
      },
    };

    try {
      render(
        <AgentWorkspaceLayoutClient>
          <div>child</div>
        </AgentWorkspaceLayoutClient>,
      );

      await waitFor(() => {
        expect(startTurn).toHaveBeenCalledWith(
          expect.objectContaining({
            brandId: 'brand-1',
            prompt: 'Draft a hook',
            runtimeKey: 'local/claude-cli',
          }),
        );
      });
      expect(sendMessage).not.toHaveBeenCalled();
    } finally {
      delete (window as Window & { genfeedDesktop?: unknown }).genfeedDesktop;
      resetDesktopLocalToolsCache();
    }
  });

  it('keeps a bootstrapped local Desktop CLI turn running when navigating from /agent/new to the created thread route', async () => {
    resetDesktopLocalToolsCache();
    navigationState.pathname = '/agent/new';
    navigationState.searchParams = new URLSearchParams('prompt=Draft a hook');
    storeState.activeThreadId = null;
    storeState.draftRuntimeKey = 'local/claude-cli';

    const listeners = new Set<
      (payload: { event: { type: string }; turnId: string }) => void
    >();
    const cancelTurn = vi.fn().mockResolvedValue(undefined);
    const startTurn = vi.fn().mockResolvedValue({
      threadId: 'thread-local-1',
      turnId: 'turn-12345678',
    });
    (
      window as Window & {
        genfeedDesktop?: unknown;
      }
    ).genfeedDesktop = {
      agentRuntime: {
        cancelTurn,
        onEvent: vi.fn(
          (
            listener: (payload: {
              event: { type: string };
              turnId: string;
            }) => void,
          ) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        ),
        startTurn,
      },
      app: {
        detectLocalTools: vi.fn().mockResolvedValue({
          anyDetected: true,
          claude: true,
          codex: false,
          detected: ['claude'],
          grok: false,
        }),
      },
    };

    try {
      const view = render(
        <AgentWorkspaceLayoutClient>
          <div>child</div>
        </AgentWorkspaceLayoutClient>,
      );

      await waitFor(() => {
        expect(startTurn).toHaveBeenCalledTimes(1);
      });

      const startedTurnId = (
        startTurn.mock.calls[0]?.[0] as { turnId: string } | undefined
      )?.turnId;
      expect(startedTurnId).toBeTruthy();

      // Simulate the layout navigating to the newly created thread route while
      // the local turn is still streaming.
      navigationState.pathname = '/agent/thread-local-1';
      navigationState.searchParams = new URLSearchParams('view=full');
      storeState.activeThreadId = 'thread-local-1';
      act(() => {
        view.rerender(
          <AgentWorkspaceLayoutClient>
            <div>child</div>
          </AgentWorkspaceLayoutClient>,
        );
      });

      // The route transition must not abort or cancel the in-flight local turn.
      expect(cancelTurn).not.toHaveBeenCalled();
      expect(listeners.size).toBe(1);

      // Settle the turn cleanly so no leaked listeners remain.
      if (startedTurnId) {
        act(() => {
          for (const listener of listeners) {
            listener({
              event: {
                isPersisted: true,
                text: 'Hook ready',
                toolCalls: [],
                type: 'completed',
              } as { type: string },
              turnId: startedTurnId,
            });
          }
        });
      }
    } finally {
      delete (window as Window & { genfeedDesktop?: unknown }).genfeedDesktop;
      resetDesktopLocalToolsCache();
    }
  });
});
