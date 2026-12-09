import { type AgentThread, useAgentChatStore } from '@genfeedai/agent';
import { AgentThreadKind, AgentThreadStatus } from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_DOCK_THREAD_KEYS_STORAGE_KEY,
  readRememberedThreadId,
} from './agent-dock-thread-keys';
import { useAgentDockThreads } from './use-agent-dock-threads';

type StoredMessage = ReturnType<
  typeof useAgentChatStore.getState
>['messages'][number];

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});
function makeThread(id: string, title: string): AgentThread {
  return {
    id,
    title,
    contextVersion: 0,
    status: AgentThreadStatus.ACTIVE,
    createdAt: '2026-10-25T00:00:00Z',
    updatedAt: '2026-10-25T00:00:00Z',
  };
}
const getMessages = vi.fn(async (): Promise<StoredMessage[]> => []);
const getThreads = vi.fn(async (): Promise<AgentThread[]> => []);
const apiService = { getMessages, getThreads } satisfies Parameters<
  typeof useAgentDockThreads
>[0];
describe('useAgentDockThreads history and lifecycle', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    getMessages.mockReset().mockResolvedValue([]);
    getThreads.mockReset().mockResolvedValue([]);
    useAgentChatStore
      .getState()
      .setThreads([
        makeThread('thread-1', 'Spring launch plan'),
        makeThread('thread-2', 'Caption ideas'),
      ]);
  });
  it('offers actual stored conversations without creating a parallel chat-tab model', () => {
    const { result } = renderHook(() => useAgentDockThreads(apiService, false));
    expect(result.current.threads).toEqual([
      { id: 'thread-1', title: 'Spring launch plan' },
      { id: 'thread-2', title: 'Caption ideas' },
    ]);
    expect(getThreads).not.toHaveBeenCalled();
  });
  it('loads real History and publishes its loading state', async () => {
    getThreads.mockResolvedValue([makeThread('loaded', 'Loaded conversation')]);
    const { result } = renderHook(() => useAgentDockThreads(apiService, true));
    await waitFor(() =>
      expect(result.current.threads).toEqual([
        { id: 'loaded', title: 'Loaded conversation' },
      ]),
    );
    expect(result.current.isThreadListLoading).toBe(false);
    expect(getThreads).toHaveBeenCalledWith(
      { limit: 30, status: AgentThreadStatus.ACTIVE },
      expect.any(AbortSignal),
    );
  });
  it('selects the actual thread and restores cached messages when revisiting it', async () => {
    const message: StoredMessage = {
      id: 'message-1',
      threadId: 'thread-1',
      role: 'assistant',
      content: 'Existing draft',
      createdAt: '2026-10-25T00:00:00Z',
    };
    getMessages.mockResolvedValueOnce([message]);
    const { result } = renderHook(() => useAgentDockThreads(apiService, false));
    await act(async () => {
      await result.current.selectThread('thread-1');
    });
    await act(async () => {
      await result.current.selectThread('thread-2');
    });
    await act(async () => {
      await result.current.selectThread('thread-1');
    });
    expect(result.current.activeThreadId).toBe('thread-1');
    expect(useAgentChatStore.getState().messages).toEqual([message]);
    expect(getMessages).toHaveBeenCalledTimes(2);
  });
  it('starts a new unsaved conversation through the existing store reset', async () => {
    const { result } = renderHook(() => useAgentDockThreads(apiService, false));
    await act(async () => {
      await result.current.selectThread('thread-1');
    });
    act(() => result.current.startThread());
    expect(result.current.activeThreadId).toBeNull();
    expect(useAgentChatStore.getState().messages).toEqual([]);
    expect(result.current.threads).toHaveLength(2);
  });

  describe('master conversation', () => {
    const master: AgentThread = {
      ...makeThread('master-1', 'Master'),
      kind: AgentThreadKind.MASTER,
    };
    const getMasterThread = vi.fn(async (): Promise<AgentThread> => master);
    const apiWithMaster = { getMasterThread, getMessages, getThreads };

    beforeEach(() => {
      getMasterThread.mockClear();
      useAgentChatStore.getState().setThreads([]);
    });

    it('opens the master when the dock has no thread of its own', async () => {
      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true),
      );

      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('master-1'),
      );
      expect(getMessages).toHaveBeenCalledWith('master-1', { limit: 100 });
    });

    it('reads nothing for a master that came back without an id', async () => {
      const idless = vi.fn(async () => ({}) as AgentThread);
      const getMessagesForIdless = vi.fn(async () => []);

      const apiWithIdlessMaster = {
        getMasterThread: idless,
        getMessages: getMessagesForIdless,
        getThreads,
      };

      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithIdlessMaster, true),
      );

      await waitFor(() => expect(idless).toHaveBeenCalledTimes(1));
      await act(async () => undefined);
      expect(getMessagesForIdless).not.toHaveBeenCalled();
      expect(result.current.activeThreadId).toBeNull();
      // Nothing changed, so nothing is asked for a second time either.
      expect(idless).toHaveBeenCalledTimes(1);
    });

    it('asks for the master once when a dependency changes while it is in flight', async () => {
      let resolveMaster: (thread: AgentThread) => void = () => undefined;
      const slowMaster = vi.fn(
        () =>
          new Promise<AgentThread>((resolve) => {
            resolveMaster = resolve;
          }),
      );
      const slowApi = { getMasterThread: slowMaster, getMessages, getThreads };

      const { result, rerender } = renderHook(
        ({ shouldOpenMaster }) =>
          useAgentDockThreads(slowApi, true, shouldOpenMaster),
        { initialProps: { shouldOpenMaster: true } },
      );
      await waitFor(() => expect(slowMaster).toHaveBeenCalledTimes(1));

      rerender({ shouldOpenMaster: false });
      rerender({ shouldOpenMaster: true });
      await act(async () => undefined);
      expect(slowMaster).toHaveBeenCalledTimes(1);

      await act(async () => resolveMaster(master));
      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('master-1'),
      );
      expect(slowMaster).toHaveBeenCalledTimes(1);
    });

    it('asks for the master once when the dock switches off and on again', async () => {
      const once = vi.fn(async (): Promise<AgentThread> => master);
      const onceApi = { getMasterThread: once, getMessages, getThreads };

      const { result, rerender } = renderHook(
        ({ isEnabled }) => useAgentDockThreads(onceApi, isEnabled),
        { initialProps: { isEnabled: true } },
      );
      rerender({ isEnabled: false });
      await act(async () => undefined);
      rerender({ isEnabled: true });

      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('master-1'),
      );
      expect(once).toHaveBeenCalledTimes(1);
    });

    it('asks again after the master could not be read', async () => {
      const flaky = vi
        .fn<() => Promise<AgentThread>>()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(master);
      const flakyApi = { getMasterThread: flaky, getMessages, getThreads };

      const { result, rerender } = renderHook(
        ({ isEnabled }) => useAgentDockThreads(flakyApi, isEnabled),
        { initialProps: { isEnabled: true } },
      );
      await waitFor(() => expect(flaky).toHaveBeenCalledTimes(1));
      await act(async () => undefined);
      rerender({ isEnabled: false });
      rerender({ isEnabled: true });

      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('master-1'),
      );
      expect(flaky).toHaveBeenCalledTimes(2);
    });

    it('keeps a thread that is already open', async () => {
      useAgentChatStore.getState().setActiveThread('thread-1');

      renderHook(() => useAgentDockThreads(apiWithMaster, true));

      await waitFor(() => expect(getThreads).toHaveBeenCalled());
      expect(getMasterThread).not.toHaveBeenCalled();
    });

    it('does not undo a blank conversation the operator asked for', async () => {
      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true),
      );
      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('master-1'),
      );

      act(() => result.current.startThread());

      expect(result.current.activeThreadId).toBeNull();
      await act(async () => undefined);
      expect(getMasterThread).toHaveBeenCalledTimes(1);
      expect(result.current.activeThreadId).toBeNull();
    });

    it('leads the thread list with the master under its own name', async () => {
      getThreads.mockResolvedValue([
        makeThread('thread-1', 'Spring launch plan'),
        master,
      ]);

      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true),
      );

      await waitFor(() =>
        expect(result.current.threads.map((thread) => thread.title)).toEqual([
          'Orchestrator',
          'Spring launch plan',
        ]),
      );
    });
  });

  describe('record conversation', () => {
    const master: AgentThread = {
      ...makeThread('master-1', 'Master'),
      kind: AgentThreadKind.MASTER,
    };
    const getMasterThread = vi.fn(async (): Promise<AgentThread> => master);
    const apiWithMaster = { getMasterThread, getMessages, getThreads };

    beforeEach(() => {
      getMasterThread.mockClear();
      window.localStorage.removeItem(AGENT_DOCK_THREAD_KEYS_STORAGE_KEY);
    });

    it('opens a fresh conversation for a post, not the master', async () => {
      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true, true, 'post:post-1'),
      );

      await waitFor(() => expect(getThreads).toHaveBeenCalled());
      expect(getMasterThread).not.toHaveBeenCalled();
      expect(result.current.activeThreadId).toBeNull();
    });

    it("remembers the post's thread once the first message creates it", async () => {
      renderHook(() =>
        useAgentDockThreads(apiWithMaster, true, true, 'post:post-1'),
      );

      act(() => useAgentChatStore.getState().setActiveThread('thread-2'));

      await waitFor(() =>
        expect(readRememberedThreadId('post:post-1')).toBe('thread-2'),
      );
    });

    it("reopens the post's own thread when the post is opened again", async () => {
      window.localStorage.setItem(
        AGENT_DOCK_THREAD_KEYS_STORAGE_KEY,
        JSON.stringify({ 'post:post-1': 'thread-2' }),
      );
      useAgentChatStore.getState().setActiveThread('thread-1');

      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true, true, 'post:post-1'),
      );

      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('thread-2'),
      );
      expect(getMessages).toHaveBeenCalledWith('thread-2', { limit: 100 });
    });

    it('switches threads as the selected post changes', async () => {
      window.localStorage.setItem(
        AGENT_DOCK_THREAD_KEYS_STORAGE_KEY,
        JSON.stringify({ 'post:post-1': 'thread-1' }),
      );

      const { rerender, result } = renderHook(
        ({ threadKey }) =>
          useAgentDockThreads(apiWithMaster, true, true, threadKey),
        { initialProps: { threadKey: 'post:post-1' } },
      );
      await waitFor(() =>
        expect(result.current.activeThreadId).toBe('thread-1'),
      );

      rerender({ threadKey: 'post:post-2' });

      expect(result.current.activeThreadId).toBeNull();
    });

    it('starts the post over when its remembered thread is gone', async () => {
      window.localStorage.setItem(
        AGENT_DOCK_THREAD_KEYS_STORAGE_KEY,
        JSON.stringify({ 'post:post-1': 'deleted-thread' }),
      );
      getMessages.mockRejectedValueOnce(new Error('not found'));

      const { result } = renderHook(() =>
        useAgentDockThreads(apiWithMaster, true, true, 'post:post-1'),
      );

      await waitFor(() =>
        expect(readRememberedThreadId('post:post-1')).toBeNull(),
      );
      expect(result.current.activeThreadId).toBeNull();
      expect(useAgentChatStore.getState().error).toBeNull();
    });
  });
});
