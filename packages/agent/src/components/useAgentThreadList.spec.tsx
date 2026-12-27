import {
  mockError,
  mockFetch,
  mockJsonApiCollection,
} from '@agent-tests/json-api-fetch.mock';
import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { AgentApiRequestError } from '@genfeedai/agent/services/agent-api-error';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { AgentRuntimeState, AgentThreadStatus } from '@genfeedai/contracts';
import { logger } from '@genfeedai/services/core/logger.service';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentThreadList } from './useAgentThreadList';

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    connectionState: 'connected',
    isReady: false,
    subscribe: () => () => {},
  }),
}));

function makeThread(
  id: string,
  overrides: Partial<AgentThread> = {},
): AgentThread {
  return {
    contextVersion: 1,
    createdAt: '2026-03-20T10:00:00.000Z',
    id,
    status: AgentThreadStatus.ACTIVE,
    title: `Thread ${id}`,
    updatedAt: '2026-03-20T10:00:00.000Z',
    ...overrides,
  } as AgentThread;
}

interface ApiOverrides {
  [key: string]: ReturnType<typeof vi.fn>;
}

function makeApiService(overrides: ApiOverrides = {}): AgentApiService {
  return {
    archiveAllThreads: vi.fn().mockResolvedValue(undefined),
    archiveThread: vi.fn((id: string) =>
      Promise.resolve(makeThread(id, { status: AgentThreadStatus.ARCHIVED })),
    ),
    branchThread: vi.fn(() => Promise.resolve(makeThread('branched-1'))),
    getMessages: vi.fn().mockResolvedValue([]),
    getThread: vi.fn((id: string) =>
      Promise.resolve(makeThread(id, { systemPrompt: 'be nice' } as never)),
    ),
    getThreads: vi.fn(() => Promise.resolve([makeThread('t-1')])),
    pinThread: vi.fn((id: string) =>
      Promise.resolve(makeThread(id, { isPinned: true })),
    ),
    unarchiveThread: vi.fn((id: string) => Promise.resolve(makeThread(id))),
    unpinThread: vi.fn((id: string) =>
      Promise.resolve(makeThread(id, { isPinned: false })),
    ),
    updateThread: vi.fn((id: string, patch: { title: string }) =>
      Promise.resolve(makeThread(id, { title: patch.title })),
    ),
    ...overrides,
  } as unknown as AgentApiService;
}

function renderThreadList(
  apiService: AgentApiService,
  options: {
    brandId?: string | null;
    onNavigate?: (path: string) => void;
    resolveThreadHref?: (thread: AgentThread) => string;
  } = {},
) {
  return renderHook(() =>
    useAgentThreadList({
      apiService,
      brandId: options.brandId ?? null,
      isActive: true,
      onNavigate: options.onNavigate,
      resolveThreadHref: options.resolveThreadHref,
    }),
  );
}

describe('useAgentThreadList', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('is loading, not empty, on the first render of a first visit', () => {
    const firstRender: { isEmpty: boolean; isLoading: boolean }[] = [];

    renderHook(() => {
      const state = useAgentThreadList({
        apiService: makeApiService(),
        brandId: null,
        isActive: true,
      });
      firstRender.push({
        isEmpty: state.shouldShowEmptyState,
        isLoading: state.isLoading,
      });
      return state;
    });

    expect(firstRender[0]).toEqual({ isEmpty: false, isLoading: true });
  });

  it("is loading on a brand page when the cache only holds other brands' threads", () => {
    useAgentChatStore
      .getState()
      .setThreads([makeThread('t-other', { brandId: 'brand-other' })]);
    const firstRender: boolean[] = [];

    renderHook(() => {
      const state = useAgentThreadList({
        apiService: makeApiService(),
        brandId: 'brand-1',
        isActive: true,
      });
      firstRender.push(state.isLoading);
      return state;
    });

    expect(firstRender[0]).toBe(true);
  });

  it('is loading in the first commit that opens an inactive list', () => {
    const apiService = makeApiService();
    // Layout effects see each committed render before paint and before the
    // load effect runs, which is exactly what the user would see.
    const commits: { isActive: boolean; isEmpty: boolean }[] = [];
    const { rerender } = renderHook(
      ({ isActive }) => {
        const state = useAgentThreadList({
          apiService,
          brandId: null,
          isActive,
        });
        const isEmpty = state.shouldShowEmptyState;
        useLayoutEffect(() => {
          commits.push({ isActive, isEmpty });
        });
        return state;
      },
      { initialProps: { isActive: false } },
    );

    rerender({ isActive: true });

    expect(commits.find((commit) => commit.isActive)?.isEmpty).toBe(false);
  });

  it('paints the cached threads on a return visit without a loading state', () => {
    useAgentChatStore.getState().setThreads([makeThread('t-1')]);
    const firstRender: { isLoading: boolean; threadIds: string[] }[] = [];

    renderHook(() => {
      const state = useAgentThreadList({
        apiService: makeApiService(),
        brandId: null,
        isActive: true,
      });
      firstRender.push({
        isLoading: state.isLoading,
        threadIds: state.threads.map((thread) => thread.id),
      });
      return state;
    });

    expect(firstRender[0]).toEqual({ isLoading: false, threadIds: ['t-1'] });
  });

  it('keeps the typed rename when the thread is deleted before PATCH completes', async () => {
    mockFetch.mockReset();
    const thread = makeThread('t-1');
    mockJsonApiCollection([{ ...thread }], 'agent-thread');
    const apiService = new AgentApiService({
      baseUrl: 'http://api.test',
      getToken: async () => 'test-token',
    });
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => {
      useAgentChatStore.getState().setActiveThread('t-1');
      result.current.handleStartRename(thread);
      result.current.setRenameDraft('My unsaved title');
    });
    mockError(404, { message: 'Thread not found' });
    await act(async () => {
      await result.current.handleSubmitRename(thread);
    });
    expect(result.current.renameDraft).toBe('My unsaved title');
    expect(result.current.renamingThreadId).toBe('t-1');
    expect(useAgentChatStore.getState().activeThreadId).toBe('t-1');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('waits for explicit retry instead of retrying a failed rename on blur', async () => {
    const thread = makeThread('t-1');
    const updateThread = vi
      .fn()
      .mockRejectedValue(
        new AgentApiRequestError({ message: 'Thread not found', status: 404 }),
      );
    const { result } = renderThreadList(makeApiService({ updateThread }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    act(() => {
      result.current.handleStartRename(thread);
      result.current.setRenameDraft('Unsent rename');
    });
    await act(async () => {
      await result.current.handleSubmitRename(thread);
    });
    expect(result.current.updateFailure).toBe('missing-thread');
    await act(async () => {
      await result.current.handleSubmitRename(thread, false);
    });
    expect(updateThread).toHaveBeenCalledTimes(1);
    updateThread.mockResolvedValue(
      makeThread('t-1', { title: 'Unsent rename' }),
    );
    await act(async () => {
      await result.current.handleSubmitRename(thread);
    });
    expect(updateThread).toHaveBeenCalledTimes(2);
    expect(useAgentChatStore.getState().threads[0]?.title).toBe(
      'Unsent rename',
    );
  });
  it('keeps successful updates to two different threads when responses arrive out of order', async () => {
    mockFetch.mockReset();
    const firstThread = makeThread('t-1');
    const secondThread = makeThread('t-2');
    mockJsonApiCollection(
      [{ ...firstThread }, { ...secondThread }],
      'agent-thread',
    );
    const apiService = new AgentApiService({
      baseUrl: 'http://api.test',
      getToken: async () => 'test-token',
    });
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    mockFetch
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    let firstUpdate: Promise<void>;
    let secondUpdate: Promise<void>;
    act(() => {
      firstUpdate = result.current.handleTogglePinned(firstThread);
      secondUpdate = result.current.handleTogglePinned(secondThread);
    });
    await act(async () => {
      second.resolve(
        new Response(
          JSON.stringify({
            data: {
              id: 't-2',
              type: 'agent-thread',
              attributes: { ...secondThread, isPinned: true },
            },
          }),
        ),
      );
      await secondUpdate;
      first.resolve(
        new Response(
          JSON.stringify({
            data: {
              id: 't-1',
              type: 'agent-thread',
              attributes: { ...firstThread, isPinned: true },
            },
          }),
        ),
      );
      await firstUpdate;
    });
    expect(
      useAgentChatStore.getState().threads.filter((thread) => thread.isPinned),
    ).toHaveLength(2);
  });

  it.each([
    'handleTogglePinned',
    'handleUnarchiveFromMenu',
    'handleArchiveFromMenu',
  ] as const)(
    'shows missing-thread recovery for %s without navigating or clearing input',
    async (action) => {
      mockFetch.mockReset();
      const thread = makeThread('t-1');
      mockJsonApiCollection([{ ...thread }], 'agent-thread');
      const apiService = new AgentApiService({
        baseUrl: 'http://api.test',
        getToken: async () => 'test-token',
      });
      const onNavigate = vi.fn();
      const { result } = renderThreadList(apiService, { onNavigate });
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      act(() => {
        useAgentChatStore.getState().setActiveThread('t-1');
        result.current.setRenameDraft('Unsent input');
      });
      mockError(404, { message: 'Thread not found' });
      await act(async () => {
        await result.current[action](thread);
      });
      expect(result.current.updateFailure).toBe('missing-thread');
      expect(result.current.renameDraft).toBe('Unsent input');
      expect(useAgentChatStore.getState().activeThreadId).toBe('t-1');
      expect(onNavigate).not.toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['archiveThread', 'handleArchiveFromMenu', 'Failed to archive thread'],
    [
      'unarchiveThread',
      'handleUnarchiveFromMenu',
      'Failed to unarchive thread',
    ],
    ['branchThread', 'handleForkThread', 'Failed to branch thread'],
    ['pinThread', 'handleTogglePinned', 'Failed to update thread pin'],
    [
      'archiveAllThreads',
      'handleArchiveAllThreads',
      'Failed to archive threads',
    ],
    ['updateThread', 'handleSubmitRename', 'Failed to rename thread'],
  ] as const)(
    'reports %s failures without mutating the thread',
    async (method, action, message) => {
      const error = new Error('Request rejected');
      const apiService = makeApiService({
        [method]: vi.fn().mockRejectedValue(error),
      });
      const { result } = renderThreadList(apiService);
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      const before = useAgentChatStore.getState().threads;
      if (action === 'handleSubmitRename') {
        act(() => result.current.setRenameDraft('New title'));
      }
      await act(async () => {
        if (action === 'handleArchiveAllThreads')
          await result.current[action]();
        else await result.current[action](makeThread('t-1'));
      });
      expect(logger.error).toHaveBeenCalledWith(
        message,
        expect.objectContaining({ error }),
      );
      expect(useAgentChatStore.getState().threads).toEqual(before);
    },
  );

  it('loads threads on mount and splits pinned from regular', async () => {
    const apiService = makeApiService({
      getThreads: vi
        .fn()
        .mockResolvedValue([
          makeThread('t-1', { isPinned: true }),
          makeThread('t-2'),
        ]),
    });

    const { result } = renderThreadList(apiService);

    await waitFor(() => expect(result.current.threads).toHaveLength(2));
    expect(result.current.pinnedThreads.map((t) => t.id)).toEqual(['t-1']);
    expect(result.current.regularThreads.map((t) => t.id)).toEqual(['t-2']);
    expect(result.current.shouldShowEmptyState).toBe(false);
    expect(result.current.shouldShowHeader).toBe(true);
  });

  it('shows the empty state when the API returns nothing', async () => {
    const apiService = makeApiService({
      getThreads: vi.fn().mockResolvedValue([]),
    });

    const { result } = renderThreadList(apiService);

    await waitFor(() => expect(result.current.shouldShowEmptyState).toBe(true));
  });

  it('handleSelect loads messages and the thread prompt', async () => {
    const messages = [
      {
        content: 'hi',
        createdAt: '2026-03-20T10:00:00.000Z',
        id: 'm-1',
        role: 'assistant',
        threadId: 't-1',
      },
    ];
    const apiService = makeApiService({
      getMessages: vi.fn().mockResolvedValue(messages),
    });
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleSelect(makeThread('t-1'));
    });

    expect(useAgentChatStore.getState().activeThreadId).toBe('t-1');
    expect(useAgentChatStore.getState().messages).toEqual(messages);
    expect(useAgentChatStore.getState().threadPrompts['t-1']).toBe('be nice');
  });

  it('handleSelect navigates instead of loading when onNavigate is provided', async () => {
    const onNavigate = vi.fn();
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService, {
      onNavigate,
      resolveThreadHref: (thread) => `/acme/moonrise/agent/${thread.id}`,
    });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleSelect(makeThread('t-1'));
    });

    expect(onNavigate).toHaveBeenCalledWith('/acme/moonrise/agent/t-1');
    expect(apiService.getMessages).not.toHaveBeenCalled();
    expect(useAgentChatStore.getState().activeThreadId).toBeNull();
  });

  it('paints a cached target before the route transition commits', async () => {
    const onNavigate = vi.fn();
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService, {
      onNavigate,
      resolveThreadHref: (thread) => `/acme/moonrise/agent/${thread.id}`,
    });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    act(() => {
      useAgentChatStore.getState().primeConversationCache('t-1', {
        error: null,
        hasMoreMessages: false,
        latestProposedPlan: null,
        messages: [
          {
            content: 'prefetched reply',
            createdAt: '2026-03-20T10:00:00.000Z',
            id: 'm-prefetched',
            role: 'assistant',
            threadId: 't-1',
          },
        ],
        messagesCursor: null,
        pendingInputRequest: null,
        workEvents: [],
      });
    });

    await act(async () => {
      await result.current.handleSelect(makeThread('t-1'));
    });

    expect(useAgentChatStore.getState().activeThreadId).toBe('t-1');
    expect(useAgentChatStore.getState().messages[0]?.content).toBe(
      'prefetched reply',
    );
    expect(onNavigate).toHaveBeenCalledWith('/acme/moonrise/agent/t-1');
    expect(apiService.getMessages).not.toHaveBeenCalled();
  });

  it('handleSelect is a no-op for the already-active thread', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    act(() => {
      useAgentChatStore.getState().setActiveThread('t-1');
    });

    await act(async () => {
      await result.current.handleSelect(makeThread('t-1'));
    });

    expect(apiService.getMessages).not.toHaveBeenCalled();
  });

  it('archives an inactive thread and removes it from the list', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleArchiveFromMenu(makeThread('t-1'));
    });

    expect(apiService.archiveThread).toHaveBeenCalledWith(
      't-1',
      expect.any(AbortSignal),
    );
    expect(useAgentChatStore.getState().threads).toHaveLength(0);
  });

  it('drops the row without reporting an error when the thread is already gone', async () => {
    const apiService = makeApiService({
      archiveThread: vi.fn().mockRejectedValue(
        new AgentApiRequestError({
          message: 'Failed to update thread: 404 - Thread not found.',
          status: 404,
        }),
      ),
    });
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    vi.mocked(logger.error).mockClear();

    await act(async () => {
      await result.current.handleArchiveFromMenu(makeThread('t-1'));
    });

    expect(useAgentChatStore.getState().threads).toHaveLength(0);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('archiving the active thread keeps it with archived status and navigates away', async () => {
    const onNavigate = vi.fn();
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService, { onNavigate });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    act(() => {
      useAgentChatStore.getState().setActiveThread('t-1');
    });

    await act(async () => {
      await result.current.handleArchiveFromMenu(makeThread('t-1'));
    });

    expect(useAgentChatStore.getState().threads[0]?.status).toBe(
      AgentThreadStatus.ARCHIVED,
    );
    expect(onNavigate).toHaveBeenCalledWith('/agent/new');
  });

  it('unarchive removes the thread from the archived list', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleUnarchiveFromMenu(makeThread('t-1'));
    });

    expect(apiService.unarchiveThread).toHaveBeenCalledWith(
      't-1',
      expect.any(AbortSignal),
    );
    expect(useAgentChatStore.getState().threads).toHaveLength(0);
  });

  it('fork navigates to the branched thread', async () => {
    const onNavigate = vi.fn();
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService, { onNavigate });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleForkThread(makeThread('t-1'));
    });

    expect(apiService.branchThread).toHaveBeenCalledWith('t-1');
    expect(onNavigate).toHaveBeenCalledWith('/agent/branched-1');
    expect(
      useAgentChatStore.getState().threads.map((thread) => thread.id),
    ).toContain('branched-1');
  });

  describe('forking a thread that runs on this computer', () => {
    const forkThread = vi.fn();
    const local = makeThread('t-1', {
      runStatus: 'completed',
      runtimeKey: 'local/antigravity-cli',
    });

    beforeEach(() => {
      forkThread.mockReset();
      Object.assign(window, {
        genfeedDesktop: {
          studio: {
            forkThread,
            getThreadLineage: async () => null,
            listDelegations: async () => [],
          },
        },
      });
    });
    afterEach(() => {
      Reflect.deleteProperty(window, 'genfeedDesktop');
    });

    it('goes through Desktop, which keeps its runtime and origin', async () => {
      forkThread.mockResolvedValue({
        childThreadId: 'fork-1',
        createdAt: '2026-12-26T00:00:00.000Z',
        parentThreadId: 't-1',
        title: 'Copy',
      });
      const apiService = makeApiService();
      const { result } = renderThreadList(apiService);
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(() => result.current.handleForkThread(local));

      expect(forkThread).toHaveBeenCalledWith({ parentThreadId: 't-1' });
      expect(apiService.branchThread).not.toHaveBeenCalled();
      expect(useAgentChatStore.getState().activeThreadId).toBe('fork-1');
      expect(result.current.forkError).toBeNull();
    });

    it('opens the copy even when its row cannot be read yet', async () => {
      forkThread.mockResolvedValue({
        childThreadId: 'fork-1',
        createdAt: '2026-12-26T00:00:00.000Z',
        parentThreadId: 't-1',
        title: 'Copy',
      });
      const { result } = renderThreadList(
        makeApiService({
          getThread: vi.fn().mockRejectedValue(new Error('offline')),
        }),
      );
      await waitFor(() => expect(result.current.isLoading).toBe(false));

      await act(() => result.current.handleForkThread(local));

      expect(
        useAgentChatStore
          .getState()
          .threads.find((thread) => thread.id === 'fork-1'),
      ).toMatchObject({
        runtimeKey: 'local/antigravity-cli',
        title: 'Copy',
      });
      expect(result.current.forkError).toBeNull();
    });

    it('says why it failed and leaves the thread and its run alone', async () => {
      forkThread.mockRejectedValue(
        new Error(
          "Error invoking remote method 'desktop:studio:forkThread': Error: Genfeed could not find this conversation.",
        ),
      );
      const { result } = renderThreadList(makeApiService());
      await waitFor(() => expect(result.current.isLoading).toBe(false));
      const before = useAgentChatStore.getState();

      await act(() => result.current.handleForkThread(local));

      expect(formatAgentError(result.current.forkError)).toMatchObject({
        summary: 'Genfeed could not find this conversation.',
        title: 'Fork failed',
      });
      const after = useAgentChatStore.getState();
      expect(after.threads).toEqual(before.threads);
      expect(after.runsByThread).toEqual(before.runsByThread);
      expect(after.error).toBeNull();

      act(() => result.current.clearForkError());
      expect(result.current.forkError).toBeNull();
    });
  });

  it('says why a fork on the server failed', async () => {
    const { result } = renderThreadList(
      makeApiService({
        branchThread: vi.fn().mockRejectedValue(new Error('Request rejected')),
      }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(() => result.current.handleForkThread(makeThread('t-1')));
    expect(formatAgentError(result.current.forkError)).toMatchObject({
      summary: 'Request rejected',
      title: 'Fork failed',
    });
  });

  it('fork without navigation activates the branched thread locally', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleForkThread(makeThread('t-1'));
    });

    expect(useAgentChatStore.getState().activeThreadId).toBe('branched-1');
  });

  it('toggles pinning through the pin/unpin effects', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    await act(async () => {
      await result.current.handleTogglePinned(makeThread('t-1'));
    });
    expect(apiService.pinThread).toHaveBeenCalledWith(
      't-1',
      expect.any(AbortSignal),
    );
    expect(useAgentChatStore.getState().threads[0]?.isPinned).toBe(true);

    await act(async () => {
      await result.current.handleTogglePinned(
        makeThread('t-1', { isPinned: true }),
      );
    });
    expect(apiService.unpinThread).toHaveBeenCalledWith(
      't-1',
      expect.any(AbortSignal),
    );
  });

  it('archive all clears the list and navigates when the active thread dies', async () => {
    const onNavigate = vi.fn();
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService, { onNavigate });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    act(() => {
      useAgentChatStore.getState().setActiveThread('t-1');
    });

    await act(async () => {
      await result.current.handleArchiveAllThreads();
    });

    expect(apiService.archiveAllThreads).toHaveBeenCalled();
    expect(useAgentChatStore.getState().threads).toHaveLength(0);
    expect(onNavigate).toHaveBeenCalledWith('/agent/new');
  });

  it('rename lifecycle updates the thread title', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    act(() => {
      result.current.handleStartRename(makeThread('t-1'));
    });
    expect(result.current.renamingThreadId).toBe('t-1');
    expect(result.current.renameDraft).toBe('Thread t-1');

    act(() => {
      result.current.setRenameDraft('Better title');
    });
    await act(async () => {
      await result.current.handleSubmitRename(makeThread('t-1'));
    });

    expect(apiService.updateThread).toHaveBeenCalledWith(
      't-1',
      {
        title: 'Better title',
      },
      expect.any(AbortSignal),
    );
    expect(useAgentChatStore.getState().threads[0]?.title).toBe('Better title');
    expect(result.current.renamingThreadId).toBeNull();
  });

  it('rename with an unchanged title cancels silently', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    act(() => {
      result.current.handleStartRename(makeThread('t-1'));
    });
    await act(async () => {
      await result.current.handleSubmitRename(makeThread('t-1'));
    });

    expect(apiService.updateThread).not.toHaveBeenCalled();
  });

  it('handleToggleView flips between active and archived', async () => {
    const apiService = makeApiService();
    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    expect(result.current.isArchivedView).toBe(false);
    act(() => {
      result.current.handleToggleView();
    });
    expect(result.current.viewStatus).toBe(AgentThreadStatus.ARCHIVED);
    expect(result.current.isArchivedView).toBe(true);
  });

  it('auto-switches to archived view when the open thread is archived', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'archived-open',
      threads: [
        makeThread('archived-open', {
          brandId: 'brand-1',
          status: AgentThreadStatus.ARCHIVED,
        }),
      ],
    });

    const apiService = makeApiService({
      getThreads: vi.fn().mockResolvedValue([
        makeThread('archived-open', {
          brandId: 'brand-1',
          status: AgentThreadStatus.ARCHIVED,
        }),
      ]),
    });

    const { result } = renderThreadList(apiService, { brandId: 'brand-1' });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ARCHIVED),
    );
    expect(result.current.isArchivedView).toBe(true);
    await waitFor(() =>
      expect(result.current.threads.some((t) => t.id === 'archived-open')).toBe(
        true,
      ),
    );
  });

  it('keeps Recent after the operator toggles even when the open thread is archived', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'archived-open',
      threads: [
        makeThread('archived-open', {
          brandId: 'brand-1',
          status: AgentThreadStatus.ARCHIVED,
        }),
      ],
    });

    const apiService = makeApiService({
      getThreads: vi.fn((params?: { status?: string }) => {
        if (params?.status === AgentThreadStatus.ARCHIVED) {
          return Promise.resolve([
            makeThread('archived-open', {
              brandId: 'brand-1',
              status: AgentThreadStatus.ARCHIVED,
            }),
          ]);
        }
        return Promise.resolve([
          makeThread('active-1', {
            brandId: 'brand-1',
            status: AgentThreadStatus.ACTIVE,
          }),
        ]);
      }),
    });

    const { result } = renderThreadList(apiService, { brandId: 'brand-1' });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ARCHIVED),
    );

    act(() => {
      result.current.handleToggleView();
    });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ACTIVE),
    );
    // Must not bounce back to Archived while the same thread stays open.
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.viewStatus).toBe(AgentThreadStatus.ACTIVE);
    expect(result.current.isArchivedView).toBe(false);
  });

  it('returns to Recent when an active thread is opened after an archived one', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'archived-open',
      threads: [
        makeThread('archived-open', {
          brandId: 'brand-1',
          status: AgentThreadStatus.ARCHIVED,
        }),
      ],
    });

    const apiService = makeApiService({
      getThreads: vi.fn((params?: { status?: string }) =>
        Promise.resolve(
          params?.status === AgentThreadStatus.ARCHIVED
            ? [
                makeThread('archived-open', {
                  brandId: 'brand-1',
                  status: AgentThreadStatus.ARCHIVED,
                }),
              ]
            : [
                makeThread('active-1', {
                  brandId: 'brand-1',
                  status: AgentThreadStatus.ACTIVE,
                }),
              ],
        ),
      ),
    });

    const { result } = renderThreadList(apiService, { brandId: 'brand-1' });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ARCHIVED),
    );

    act(() => {
      useAgentChatStore.setState({
        activeThreadId: 'active-1',
        threads: [
          makeThread('active-1', {
            brandId: 'brand-1',
            status: AgentThreadStatus.ACTIVE,
          }),
        ],
      });
    });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ACTIVE),
    );
    expect(result.current.isArchivedView).toBe(false);
  });

  it('keeps an archived open thread out of a pinned Recent list', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'archived-open',
      threads: [
        makeThread('archived-open', {
          brandId: 'brand-1',
          status: AgentThreadStatus.ARCHIVED,
        }),
      ],
    });

    const apiService = makeApiService({
      getThreads: vi.fn((params?: { status?: string }) =>
        Promise.resolve(
          params?.status === AgentThreadStatus.ARCHIVED
            ? [
                makeThread('archived-open', {
                  brandId: 'brand-1',
                  status: AgentThreadStatus.ARCHIVED,
                }),
              ]
            : [
                makeThread('active-1', {
                  brandId: 'brand-1',
                  status: AgentThreadStatus.ACTIVE,
                }),
              ],
        ),
      ),
    });

    const { result } = renderThreadList(apiService, { brandId: 'brand-1' });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ARCHIVED),
    );

    act(() => {
      result.current.handleToggleView();
    });

    await waitFor(() =>
      expect(result.current.viewStatus).toBe(AgentThreadStatus.ACTIVE),
    );
    await waitFor(() =>
      expect(result.current.threads.map((t) => t.id)).toEqual(['active-1']),
    );
  });

  it('shows a store upsert title immediately without refetching conversations', async () => {
    const getThreads = vi.fn().mockResolvedValue([makeThread('t-1')]);
    const apiService = makeApiService({ getThreads });

    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(getThreads).toHaveBeenCalledTimes(1);

    act(() => {
      useAgentChatStore.getState().upsertThread(
        makeThread('t-send', {
          title: 'Visible from send',
          updatedAt: '2026-03-20T12:00:00.000Z',
        }),
      );
    });

    expect(result.current.threads[0]?.title).toBe('Visible from send');
    expect(result.current.threads.map((thread) => thread.id)).toContain(
      't-send',
    );
    expect(getThreads).toHaveBeenCalledTimes(1);
  });

  it('reorders the list from a store finalize write without refetching', async () => {
    const getThreads = vi.fn().mockResolvedValue([
      makeThread('stale', {
        title: 'Stale',
        updatedAt: '2026-03-20T08:00:00.000Z',
      }),
      makeThread('fresh', {
        title: 'Fresh',
        updatedAt: '2026-03-20T11:00:00.000Z',
      }),
    ]);
    const apiService = makeApiService({ getThreads });

    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(2));
    expect(getThreads).toHaveBeenCalledTimes(1);

    act(() => {
      useAgentChatStore.getState().updateThread('stale', {
        lastActivityAt: '2026-03-20T12:00:00.000Z',
        runStatus: 'completed',
      });
    });

    expect(result.current.threads.map((thread) => thread.id)).toEqual([
      'stale',
      'fresh',
    ]);
    expect(getThreads).toHaveBeenCalledTimes(1);
  });

  it('ignores the retired window refresh event and only refetches from handleRefresh', async () => {
    const getThreads = vi.fn().mockResolvedValue([makeThread('t-1')]);
    const apiService = makeApiService({ getThreads });

    const { result } = renderThreadList(apiService);
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(getThreads).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new Event('agent:threads:refresh'));
      window.dispatchEvent(new Event('agent:threads:refresh'));
    });

    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });
    expect(getThreads).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.handleRefresh();
    });
    expect(getThreads).toHaveBeenCalledTimes(2);
  });

  it('surfaces load failures with a retry state', async () => {
    const apiService = makeApiService({
      getThreads: vi.fn().mockRejectedValue(new Error('network down')),
    });

    const { result } = renderThreadList(apiService);

    await waitFor(() =>
      expect(result.current.shouldShowLoadFailureState).toBe(true),
    );
    expect(result.current.loadError).toBeTruthy();
  });

  it('brand scope filters out threads from other brands', async () => {
    const apiService = makeApiService({
      getThreads: vi
        .fn()
        .mockResolvedValue([
          makeThread('t-1', { brandId: 'brand-1' } as never),
          makeThread('t-2', { brandId: 'brand-2' } as never),
        ]),
    });

    const { result } = renderThreadList(apiService, { brandId: 'brand-1' });

    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(result.current.threads[0]?.id).toBe('t-1');
  });
});

describe('useAgentThreadList status pushes (#5636)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('keeps a status pushed while the list request was in flight, not the older response', async () => {
    let respond: (threads: AgentThread[]) => void = () => {};
    const getThreads = vi.fn(
      () =>
        new Promise<AgentThread[]>((resolve) => {
          respond = resolve;
        }),
    );
    useAgentChatStore
      .getState()
      .setThreads([makeThread('t-1', { statusSequence: 1 })]);
    const { result } = renderThreadList(makeApiService({ getThreads }));
    await waitFor(() => expect(getThreads).toHaveBeenCalled());

    act(() => {
      useAgentChatStore.getState().applyThreadStatusPush({
        organizationId: 'org-1',
        pendingInputCount: 0,
        runStatus: 'running',
        runtimeState: AgentRuntimeState.RUNNING,
        sequence: 6,
        threadId: 't-1',
        timestamp: '2026-09-29T08:00:00.000Z',
        userId: 'user-1',
      });
    });
    await act(async () => {
      respond([makeThread('t-1', { runStatus: 'idle', statusSequence: 3 })]);
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(useAgentChatStore.getState().threads[0]).toMatchObject({
      attentionState: 'running',
      runStatus: 'running',
      statusSequence: 6,
    });
  });

  it('takes a list response that is newer than the status it holds', async () => {
    useAgentChatStore
      .getState()
      .setThreads([
        makeThread('t-1', { runStatus: 'running', statusSequence: 2 }),
      ]);
    const getThreads = vi.fn(() =>
      Promise.resolve([
        makeThread('t-1', { runStatus: 'completed', statusSequence: 9 }),
      ]),
    );
    const { result } = renderThreadList(makeApiService({ getThreads }));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() =>
      expect(useAgentChatStore.getState().threads[0]?.runStatus).toBe(
        'completed',
      ),
    );
  });
});
