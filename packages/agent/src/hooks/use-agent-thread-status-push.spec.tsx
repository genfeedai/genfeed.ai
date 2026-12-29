import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { AgentRuntimeState, AgentThreadStatus } from '@genfeedai/contracts';
import {
  AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE,
  AGENT_THREAD_STATUS_EVENT_TYPE,
} from '@genfeedai/contracts/constants';
import type { AgentThreadStatusEvent } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS,
  useAgentThreadStatusPush,
} from './use-agent-thread-status-push';

type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const socket = vi.hoisted(() => ({
  connectionState: 'connected' as ConnectionState,
  handlers: new Map<string, (payload: unknown) => void>(),
}));
/** The live stream this client owns, if any. */
const stream = vi.hoisted(() => ({
  entry: undefined as { terminalAt: number | null } | undefined,
}));
const counted = vi.hoisted(() => new Map<string, number>());

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => {
  const subscribe = (event: string, handler: (payload: unknown) => void) => {
    // The session has one socket: a second handler would replace the first.
    if (socket.handlers.has(event)) throw new Error(`Subscribed to ${event}`);
    socket.handlers.set(event, handler);
    return () => socket.handlers.delete(event);
  };
  return {
    useSocketManager: () => ({
      connectionState: socket.connectionState,
      isReady: true,
      subscribe,
    }),
  };
});
vi.mock('./agent-chat-stream.runtime', () => ({
  findAgentStreamEntry: () => stream.entry,
}));
vi.mock('@genfeedai/services/core/agent-thread-status-metrics.service', () => ({
  countAgentThreadStatusClient: (metric: string) => {
    counted.set(metric, (counted.get(metric) ?? 0) + 1);
  },
}));

const thread = (id: string, overrides: Partial<AgentThread> = {}) =>
  ({
    contextVersion: 1,
    createdAt: '2026-09-29T08:00:00.000Z',
    id,
    status: AgentThreadStatus.ACTIVE,
    title: id,
    updatedAt: '2026-09-29T08:00:00.000Z',
    ...overrides,
  }) as AgentThread;

const statusEvent = (
  overrides: Partial<AgentThreadStatusEvent> = {},
): AgentThreadStatusEvent => ({
  organizationId: 'org-1',
  pendingInputCount: 0,
  runStatus: 'running',
  runtimeState: AgentRuntimeState.RUNNING,
  sequence: 5,
  threadId: 'a',
  timestamp: '2026-09-29T08:01:00.000Z',
  userId: 'user-1',
  ...overrides,
});

const push = (event: AgentThreadStatusEvent) =>
  act(async () => {
    socket.handlers.get(AGENT_THREAD_STATUS_EVENT_TYPE)?.(event);
  });
const revoke = (threadId: string) =>
  act(async () => {
    server.threads = server.threads.filter(({ id }) => id !== threadId);
    socket.handlers.get(AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE)?.({
      organizationId: 'org-1',
      threadId,
      timestamp: '2026-11-11T08:01:00.000Z',
      userId: 'user-1',
    });
  });
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const focusWindow = () =>
  act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
const row = (id: string) =>
  useAgentChatStore.getState().threads.find((item) => item.id === id);
const listed = () =>
  useAgentChatStore.getState().threads.map((item) => item.id);

/** The server's thread list, and when each reload of it was asked for. */
const server = {
  isDown: false,
  reloadedAt: [] as number[],
  threads: [] as AgentThread[],
};
let startedAt: number;

/** One list scope: a new one is a new function, as in the sidebar. */
const createReload = () => async () => {
  server.reloadedAt.push(Date.now() - startedAt);
  if (server.isDown) return false;
  useAgentChatStore.getState().setThreads(server.threads);
  return true;
};

describe('useAgentThreadStatusPush', () => {
  const mount = (isActive = true) =>
    renderHook(
      ({ active, reloadThreads }) =>
        useAgentThreadStatusPush({ isActive: active, reloadThreads }),
      { initialProps: { active: isActive, reloadThreads: createReload() } },
    );

  /** Changes the socket's state and lets the sidebar see it. */
  const connect = async (
    view: ReturnType<typeof mount>,
    state: ConnectionState,
    reloadThreads: () => Promise<boolean>,
  ) => {
    socket.connectionState = state;
    await act(async () => view.rerender({ active: true, reloadThreads }));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    startedAt = Date.now();
    socket.connectionState = 'connected';
    socket.handlers.clear();
    stream.entry = undefined;
    counted.clear();
    server.isDown = false;
    server.reloadedAt = [];
    server.threads = [thread('a', { statusSequence: 2 }), thread('b')];
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.getState().setThreads(server.threads);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('listens on the session socket only while the sidebar is active', () => {
    mount(false).unmount();
    expect(socket.handlers.size).toBe(0);

    const active = mount();
    expect([...socket.handlers.keys()]).toEqual([
      AGENT_THREAD_STATUS_EVENT_TYPE,
      AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE,
    ]);

    active.unmount();
    expect(socket.handlers.size).toBe(0);
  });

  it('drops a thread whose share was removed and closes it when it is open', async () => {
    mount();
    useAgentChatStore.getState().setActiveThread('a');
    server.isDown = true;

    await revoke('a');

    expect(listed()).toEqual(['b']);
    expect(useAgentChatStore.getState().activeThreadId).toBeNull();
  });

  it('confirms a removed share with the server list', async () => {
    mount();
    server.threads = [...server.threads, thread('c')];

    await revoke('a');

    expect(listed()).toEqual(['b', 'c']);
  });

  it('leaves the open thread alone when another thread is revoked', async () => {
    mount();
    useAgentChatStore.getState().setActiveThread('a');

    await revoke('b');

    expect(listed()).toEqual(['a']);
    expect(useAgentChatStore.getState().activeThreadId).toBe('a');
  });

  it('shows a run started elsewhere under Working, then clears it when it finishes', async () => {
    mount();

    await push(statusEvent({ sequence: 5 }));
    expect(row('a')).toMatchObject({
      attentionState: 'running',
      runStatus: 'running',
    });

    await push(
      statusEvent({
        runStatus: 'completed',
        runtimeState: AgentRuntimeState.COMPLETED,
        sequence: 8,
      }),
    );
    expect(row('a')).toMatchObject({
      attentionState: null,
      runStatus: 'completed',
    });
    expect(Object.fromEntries(counted)).toEqual({ applied: 2, received: 2 });
  });

  it('ignores an event that is not newer, and counts it as out of order', async () => {
    mount();
    await push(statusEvent({ sequence: 5 }));

    await push(
      statusEvent({
        runStatus: 'failed',
        runtimeState: AgentRuntimeState.FAILED,
        sequence: 5,
      }),
    );
    await push(statusEvent({ runStatus: 'idle', sequence: 3 }));

    expect(row('a')?.runStatus).toBe('running');
    expect(Object.fromEntries(counted)).toEqual({
      applied: 1,
      dropped_out_of_order: 2,
      received: 3,
    });
  });

  it('does not let a push overwrite a live stream that is ahead of it', async () => {
    stream.entry = { terminalAt: null };
    useAgentChatStore.setState({ threadEventSequenceById: { a: 9 } });
    mount();

    await push(statusEvent({ sequence: 7 }));
    expect(row('a')?.runStatus).toBeUndefined();

    await push(statusEvent({ sequence: 10 }));
    expect(row('a')?.runStatus).toBe('running');
  });

  it('applies a push to a thread whose stream already ended, whatever the stream reached', async () => {
    stream.entry = { terminalAt: 123 };
    useAgentChatStore.setState({ threadEventSequenceById: { a: 9 } });
    mount();

    await push(statusEvent({ sequence: 7 }));

    expect(row('a')?.runStatus).toBe('running');
  });

  describe('threads the list does not hold yet', () => {
    it('brings in every thread of a burst with one reload', async () => {
      mount();
      server.threads = [
        ...server.threads,
        thread('elsewhere-1'),
        thread('elsewhere-2'),
      ];

      await push(statusEvent({ threadId: 'elsewhere-1' }));
      await push(statusEvent({ threadId: 'elsewhere-2' }));
      await pass(999);
      expect(listed()).toEqual(['a', 'b']);

      await pass(1);
      expect(listed()).toEqual(['a', 'b', 'elsewhere-1', 'elsewhere-2']);
      expect(server.reloadedAt).toEqual([1_000]);
      expect(counted.get('unknown_thread')).toBe(2);
    });

    it('does not reload again for a thread the server list left out', async () => {
      mount();
      await push(statusEvent({ threadId: 'outside-page' }));
      await pass(1_000);

      await push(statusEvent({ sequence: 6, threadId: 'outside-page' }));
      await pass(5_000);

      expect(server.reloadedAt).toEqual([1_000]);
    });

    it('tries again at the next event after a failed reload', async () => {
      mount();
      server.isDown = true;
      await push(statusEvent({ threadId: 'elsewhere' }));
      await pass(1_000);

      server.isDown = false;
      server.threads = [...server.threads, thread('elsewhere')];
      await push(statusEvent({ sequence: 6, threadId: 'elsewhere' }));
      await pass(1_000);

      expect(listed()).toContain('elsewhere');
    });

    it('looks for a left-out thread again when the list scope changes', async () => {
      const view = mount();
      await push(statusEvent({ threadId: 'other-brand' }));
      await pass(1_000);

      server.threads = [thread('other-brand')];
      view.rerender({ active: true, reloadThreads: createReload() });
      await push(statusEvent({ sequence: 6, threadId: 'other-brand' }));
      await pass(1_000);

      expect(listed()).toEqual(['other-brand']);
    });

    it('brings a thread back that was listed once and then left the list', async () => {
      mount();
      server.threads = [thread('elsewhere')];
      await push(statusEvent({ threadId: 'elsewhere' }));
      await pass(1_000);
      expect(listed()).toEqual(['elsewhere']);

      useAgentChatStore.getState().setThreads([]);
      await push(statusEvent({ sequence: 6, threadId: 'elsewhere' }));
      await pass(1_000);

      expect(listed()).toEqual(['elsewhere']);
    });
  });

  it('catches up with the server when the channel connects, and on every reconnect', async () => {
    socket.connectionState = 'connecting';
    const view = mount();
    const reloadThreads = createReload();
    await push(statusEvent({ sequence: 5 }));
    expect(row('a')?.runStatus).toBe('running');

    server.threads = [
      thread('a', {
        attentionState: null,
        runStatus: 'completed',
        statusSequence: 9,
      }),
    ];
    await connect(view, 'connected', reloadThreads);
    expect(row('a')).toMatchObject({
      attentionState: null,
      runStatus: 'completed',
    });

    await connect(view, 'reconnecting', reloadThreads);
    server.threads = [...server.threads, thread('started-while-away')];
    await connect(view, 'connected', reloadThreads);
    expect(listed()).toEqual(['a', 'started-while-away']);
    expect(counted.get('reconnect_reload')).toBe(2);
  });

  describe('while the channel is unavailable', () => {
    /** Another device starts a thread that no push will announce. */
    const startElsewhere = () => {
      server.threads = [...server.threads, thread('elsewhere')];
    };

    it.each(['offline', 'reconnecting'] as const)(
      'keeps the visible list current on an interval while %s',
      async (state) => {
        socket.connectionState = state;
        mount();
        startElsewhere();

        await pass(AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS * 2);

        expect(listed()).toEqual(['a', 'b', 'elsewhere']);
        expect(server.reloadedAt).toEqual([
          AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS,
          AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS * 2,
        ]);
        expect(counted.get('fallback_refetch')).toBe(2);
      },
    );

    it.each(['offline', 'reconnecting', 'connecting'] as const)(
      'catches up when the window regains focus while %s',
      async (state) => {
        socket.connectionState = state;
        mount();
        startElsewhere();

        await focusWindow();

        expect(listed()).toEqual(['a', 'b', 'elsewhere']);
      },
    );

    it('asks the server for nothing while the push channel is connected', async () => {
      // Mounting on a connected channel counts as already synchronized.
      mount();

      await focusWindow();
      await pass(AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS * 4);

      expect(server.reloadedAt).toEqual([]);
    });

    it('asks the server for nothing once the sidebar is inactive', async () => {
      socket.connectionState = 'offline';
      const view = mount();
      view.rerender({ active: false, reloadThreads: createReload() });

      await focusWindow();
      await pass(AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS * 2);

      expect(server.reloadedAt).toEqual([]);
    });

    it('does not poll while the tab is in the background', async () => {
      socket.connectionState = 'offline';
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      mount();

      await pass(AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS * 2);

      expect(server.reloadedAt).toEqual([]);
    });

    it('shows no error when a fallback refetch fails', async () => {
      socket.connectionState = 'offline';
      renderHook(() =>
        useAgentThreadStatusPush({ isActive: true, reloadThreads: failReload }),
      );

      await pass(AGENT_THREAD_STATUS_FALLBACK_INTERVAL_MS);

      expect(useAgentChatStore.getState().error).toBeNull();
      expect(listed()).toEqual(['a', 'b']);
    });
  });
});

const failReload = async (): Promise<boolean> => {
  throw new Error('network');
};
