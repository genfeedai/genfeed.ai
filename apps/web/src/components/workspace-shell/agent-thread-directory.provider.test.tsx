// @vitest-environment jsdom

import {
  type AgentApiService,
  type AgentThread,
  useAgentChatStore,
} from '@genfeedai/agent';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  orgSlug: 'acme',
  organizationId: 'org-1',
  pathname: '/acme/brand/library',
}));

vi.mock('next/navigation', () => ({ usePathname: () => state.pathname }));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: state.orgSlug }),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [], organizationId: state.organizationId }),
}));
vi.mock(
  '@genfeedai/agent/hooks/use-reset-agent-on-organization-change',
  () => ({ useResetAgentOnOrganizationChange: vi.fn() }),
);
vi.mock('@/components/workspace-shell/use-thread-resolution', () => ({
  useThreadResolution: () => ({ resolvedThreads: [] }),
}));
vi.mock('@/components/workspace-shell/use-agent-thread-links', () => ({
  useAgentThreadLinks: () => ({ buildThreadHref: (id: string) => id }),
}));

import {
  AgentThreadDirectoryProvider,
  useAgentThreadDirectory,
} from './agent-thread-directory.provider';

const getThreads = vi.fn();
const agentApiService = { getThreads } as unknown as AgentApiService;

function renderDirectory() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderHook(() => useAgentThreadDirectory(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>
        <AgentThreadDirectoryProvider agentApiService={agentApiService}>
          {children}
        </AgentThreadDirectoryProvider>
      </QueryClientProvider>
    ),
  });
}

describe('AgentThreadDirectoryProvider', () => {
  beforeEach(() => {
    Object.assign(state, {
      orgSlug: 'acme',
      organizationId: 'org-1',
      pathname: '/acme/brand/library',
    });
    getThreads.mockReset().mockResolvedValue([]);
    useAgentChatStore.setState({ threads: [] });
  });

  it.each([
    '/acme/brand/agent',
    '/acme/brand/agent/new',
    '/acme/brand/agent/thread-9',
  ])('leads back to %s from another page', (pathname) => {
    state.pathname = pathname;
    const { result, rerender } = renderDirectory();

    state.pathname = '/acme/brand/messages';
    rerender();

    expect(result.current.lastConversationHref).toBe(pathname);
  });

  it('forgets the conversation in another organization', () => {
    state.pathname = '/acme/brand/agent/thread-9';
    const { result, rerender } = renderDirectory();

    Object.assign(state, {
      orgSlug: 'other',
      organizationId: 'org-2',
      pathname: '/other/brand/messages',
    });
    rerender();

    expect(result.current.lastConversationHref).toBeNull();
  });

  it.each(['/acme/brand/library', '/acme/brand/agent', '/acme/~/settings'])(
    'loads the threads on %s',
    async (pathname) => {
      state.pathname = pathname;
      const threads = [{ id: 'thread-1' }];
      getThreads.mockResolvedValue(threads);
      const { result } = renderDirectory();

      expect(result.current.isLoading).toBe(true);
      await waitFor(() =>
        expect(useAgentChatStore.getState().threads).toEqual(threads),
      );
      expect(result.current.isLoading).toBe(false);
    },
  );

  it('reports threads it cannot read, and reads them on retry', async () => {
    getThreads.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderDirectory();
    await waitFor(() => expect(result.current.hasLoadFailed).toBe(true));
    expect(result.current.isLoading).toBe(false);

    getThreads.mockResolvedValue([{ id: 'thread-1' }]);
    act(() => result.current.retryLoad());

    await waitFor(() =>
      expect(useAgentChatStore.getState().threads).toEqual([
        { id: 'thread-1' },
      ]),
    );
    expect(result.current.hasLoadFailed).toBe(false);
  });

  it('keeps an older thread the page opened while the list was loading', async () => {
    const opened = { id: 'older-thread' } as AgentThread;
    useAgentChatStore.setState({ threads: [opened] });
    getThreads.mockResolvedValue([{ id: 'thread-1' }]);
    renderDirectory();

    await waitFor(() =>
      expect(useAgentChatStore.getState().threads).toEqual([
        { id: 'thread-1' },
        opened,
      ]),
    );
  });

  it('keeps a load the operator left behind out of the next organization', async () => {
    let finishFirst: (threads: unknown[]) => void = () => undefined;
    getThreads
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue([{ id: 'other-thread' }]);
    const { rerender } = renderDirectory();
    await waitFor(() => expect(getThreads).toHaveBeenCalledTimes(1));

    state.organizationId = 'org-2';
    rerender();
    await waitFor(() =>
      expect(useAgentChatStore.getState().threads).toEqual([
        { id: 'other-thread' },
      ]),
    );
    await act(async () => finishFirst([{ id: 'late-thread' }]));

    expect(useAgentChatStore.getState().threads).toEqual([
      { id: 'other-thread' },
    ]);
  });

  describe('with more threads than one page', () => {
    const makeThreads = (
      from: number,
      to: number,
      fields: Partial<AgentThread> = {},
    ) =>
      Array.from(
        { length: to - from + 1 },
        (_, index) =>
          ({ id: `thread-${from + index}`, ...fields }) as AgentThread,
      );
    const serve = (all: () => AgentThread[]) =>
      getThreads.mockImplementation(
        async ({ limit, page }: { limit: number; page: number }) =>
          all().slice((page - 1) * limit, page * limit),
      );
    const loadedIds = () =>
      new Set(useAgentChatStore.getState().threads.map(({ id }) => id));

    it('reads the next page when asked, until the list ends', async () => {
      const all = makeThreads(1, 70);
      serve(() => all);
      const { result } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));
      expect(loadedIds().size).toBe(30);

      act(() => result.current.paging.loadMore(null));
      await waitFor(() => expect(loadedIds().size).toBe(60));
      await waitFor(() =>
        expect(result.current.paging.isLoadingMore).toBe(false),
      );
      expect(result.current.paging.hasMore).toBe(true);

      act(() => result.current.paging.loadMore(null));
      await waitFor(() => expect(loadedIds().size).toBe(70));
      await waitFor(() => expect(result.current.paging.hasMore).toBe(false));
    });

    it('reads every page that is left for a search, also while the first is loading', async () => {
      const all = makeThreads(1, 100);
      serve(() => all);
      const { result } = renderDirectory();

      act(() => result.current.paging.loadAll());
      expect(result.current.paging.isLoadingMore).toBe(true);

      await waitFor(() =>
        expect(result.current.paging.isLoadingMore).toBe(false),
      );
      expect(loadedIds().size).toBe(100);
      expect(result.current.paging.hasMore).toBe(false);
    });

    it('reads to the end when a search starts during Load more', async () => {
      const all = makeThreads(1, 130);
      serve(() => all);
      const { result } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));

      act(() => {
        result.current.paging.loadMore(null);
        result.current.paging.loadAll();
      });

      await waitFor(() => expect(loadedIds().size).toBe(130));
    });

    it('reads on until the brand on screen has another thread', async () => {
      const all = [
        ...makeThreads(1, 65, { brandId: 'brand-a' }),
        ...makeThreads(66, 100, { brandId: 'brand-b' }),
      ];
      serve(() => all);
      const { result } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));

      act(() => result.current.paging.loadMore('brand-b'));

      await waitFor(() => expect(loadedIds().has('thread-66')).toBe(true));
      await waitFor(() =>
        expect(result.current.paging.isLoadingMore).toBe(false),
      );
      expect(loadedIds().size).toBe(90);
    });

    it('skips no thread after some were resolved between two pages', async () => {
      let all = makeThreads(1, 70);
      serve(() => all);
      const { result } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));

      const resolved = new Set(['thread-1', 'thread-2', 'thread-3']);
      all = all.filter(({ id }) => !resolved.has(id));
      act(() => {
        const { setThreads, threads } = useAgentChatStore.getState();
        setThreads(
          threads.map((thread) =>
            resolved.has(thread.id)
              ? { ...thread, status: AgentThreadStatus.ARCHIVED }
              : thread,
          ),
        );
      });
      act(() => result.current.paging.loadAll());

      await waitFor(() => expect(result.current.paging.hasMore).toBe(false));
      expect(all.filter(({ id }) => !loadedIds().has(id))).toEqual([]);
    });

    it('reports a page it cannot read, keeps the rest, and goes on from there', async () => {
      const all = makeThreads(1, 100);
      serve(() => all);
      const { result } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));

      getThreads.mockRejectedValueOnce(new Error('offline'));
      act(() => result.current.paging.loadAll());
      await waitFor(() => expect(result.current.hasLoadFailed).toBe(true));
      expect(result.current.paging.isLoadingMore).toBe(false);
      expect(result.current.paging.hasMore).toBe(true);
      expect(loadedIds().size).toBe(30);

      act(() => result.current.retryLoad());

      await waitFor(() => expect(loadedIds().size).toBe(100));
      await waitFor(() => expect(result.current.paging.hasMore).toBe(false));
      expect(result.current.hasLoadFailed).toBe(false);
    });

    it('starts at the first page again after a switch to another organization and back', async () => {
      const all = makeThreads(1, 70);
      serve(() => all);
      const { result, rerender } = renderDirectory();
      await waitFor(() => expect(result.current.paging.hasMore).toBe(true));
      act(() => result.current.paging.loadMore(null));
      await waitFor(() => expect(loadedIds().size).toBe(60));

      for (const organizationId of ['org-2', 'org-1']) {
        act(() => useAgentChatStore.setState({ threads: [] }));
        state.organizationId = organizationId;
        rerender();
        await waitFor(() => expect(loadedIds().size).toBe(30));
      }

      expect(result.current.paging.hasMore).toBe(true);
    });
  });
});
