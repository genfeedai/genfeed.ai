import type {
  AgentChatMessage,
  AgentThreadSnapshot,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { runDesktopCliAgentTurn } from '@genfeedai/agent/utils/desktop-cli-agent-turn.util';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SHARED_THREAD_SYNC_DEBOUNCE_MS,
  useAgentSharedThreadSync,
} from './use-agent-shared-thread-sync';

const socket = vi.hoisted(() => ({
  handlers: new Map<string, (payload: unknown) => void>(),
  subscribe: vi.fn(),
}));
const runtime = vi.hoisted(() => ({ findAgentStreamEntry: vi.fn() }));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ isReady: true, subscribe: socket.subscribe }),
}));
vi.mock('./agent-chat-stream.runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agent-chat-stream.runtime')>()),
  findAgentStreamEntry: runtime.findAgentStreamEntry,
}));

const snapshot = {
  activeRun: null,
  lastAssistantMessage: null,
  lastSequence: 4,
  latestProposedPlan: null,
  latestUiBlocks: null,
  memorySummaryRefs: [],
  pendingApprovals: [],
  pendingInputRequests: [],
  profileSnapshot: null,
  sessionBinding: null,
  source: null,
  threadId: 'thread-1',
  threadStatus: null,
  timeline: [],
  title: null,
} as unknown as AgentThreadSnapshot;

const teammateReply = {
  content: 'Drafted three hooks for the launch post.',
  id: 'message-2',
  role: 'assistant',
} as AgentChatMessage;

describe('useAgentSharedThreadSync', () => {
  let apiService: AgentApiService;

  const emit = (type: string, threadId: string, runId?: string) =>
    act(() => {
      socket.handlers.get(type)?.({ runId, threadId });
    });
  const settle = () =>
    act(() => vi.advanceTimersByTimeAsync(SHARED_THREAD_SYNC_DEBOUNCE_MS + 1));

  beforeEach(() => {
    vi.useFakeTimers();
    socket.handlers.clear();
    socket.subscribe
      .mockReset()
      .mockImplementation(
        (type: string, handler: (payload: unknown) => void) => {
          socket.handlers.set(type, handler);
          return () => socket.handlers.delete(type);
        },
      );
    runtime.findAgentStreamEntry.mockReset().mockReturnValue(undefined);
    apiService = {
      getMessages: vi.fn().mockResolvedValue([teammateReply]),
      getThreadSnapshot: vi.fn().mockResolvedValue(snapshot),
    } as unknown as AgentApiService;
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.getState().setActiveThread('thread-1');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a teammate's reply in the open thread when their run finishes", async () => {
    renderHook(() => useAgentSharedThreadSync(apiService));

    emit('agent:done', 'thread-1');
    await settle();

    expect(useAgentChatStore.getState().messages).toEqual([teammateReply]);
  });

  it('reloads a burst of events from one run once', async () => {
    renderHook(() => useAgentSharedThreadSync(apiService));

    emit('agent:stream_start', 'thread-1');
    emit('agent:tool_complete', 'thread-1');
    emit('agent:done', 'thread-1');
    await settle();

    expect(apiService.getThreadSnapshot).toHaveBeenCalledTimes(1);
  });

  it('ignores events for a thread that is not open', async () => {
    renderHook(() => useAgentSharedThreadSync(apiService));

    emit('agent:done', 'thread-2');
    await settle();

    expect(useAgentChatStore.getState().messages).toEqual([]);
  });

  it('leaves a thread whose stream this client owns to that stream', async () => {
    runtime.findAgentStreamEntry.mockReturnValue({ terminalAt: null });
    renderHook(() => useAgentSharedThreadSync(apiService));

    emit('agent:done', 'thread-1');
    await settle();

    expect(useAgentChatStore.getState().messages).toEqual([]);
  });

  describe('a turn that runs on a computer (#14336)', () => {
    const LIVE_RUN = 'desktop-cli:turn-remote';

    /** Starts a local turn in this window and returns its controls. */
    const runHere = async () => {
      const emitters: ((payload: unknown) => void)[] = [];
      const cancelTurn = vi.fn().mockResolvedValue(undefined);
      const startTurn = vi.fn(async (request: { turnId: string }) => ({
        threadId: 'thread-1',
        turnId: request.turnId,
      }));
      const done = runDesktopCliAgentTurn({
        activeTurnRef: { current: null },
        apiService: {} as never,
        bridge: {
          agentRuntime: {
            cancelTurn,
            onEvent: (listener: (payload: unknown) => void) => {
              emitters.push(listener);
              return () => undefined;
            },
            startTurn,
          },
        } as never,
        content: 'Draft',
        runtimeKey: 'local/claude-cli',
      });
      const turnId = startTurn.mock.calls[0]?.[0].turnId ?? '';
      return {
        cancelTurn,
        end: async () => {
          for (const emitter of emitters) {
            emitter({
              event: { code: 'cancelled', message: 'Stopped.', type: 'error' },
              turnId,
            });
          }
          await done;
        },
        runId: `desktop-cli:${turnId}`,
        turnId,
      };
    };

    it('is followed from what it wrote so far', async () => {
      vi.mocked(apiService.getThreadSnapshot).mockResolvedValue({
        ...snapshot,
        activeRun: {
          liveText: 'Half of the',
          runId: LIVE_RUN,
          startedAt: '2026-12-23T10:00:00.000Z',
          status: 'running',
        },
      });
      renderHook(() => useAgentSharedThreadSync(apiService));

      emit('agent:stream_start', 'thread-1', LIVE_RUN);
      await settle();

      expect(useAgentChatStore.getState().stream).toMatchObject({
        isStreaming: true,
        streamingContent: 'Half of the',
      });
    });

    it('shows what it saved when it is stopped, also to a client that followed it', async () => {
      runtime.findAgentStreamEntry.mockReturnValue({ terminalAt: null });
      renderHook(() => useAgentSharedThreadSync(apiService));

      emit('agent:error', 'thread-1', LIVE_RUN);
      await settle();

      expect(useAgentChatStore.getState().messages).toEqual([teammateReply]);
    });

    it('is not loaded over the window that runs it, during or just after', async () => {
      renderHook(() => useAgentSharedThreadSync(apiService));
      const turn = await runHere();

      emit('agent:stream_start', 'thread-1', turn.runId);
      await settle();
      await act(() => turn.end());
      emit('agent:error', 'thread-1', turn.runId);
      await settle();

      expect(apiService.getMessages).not.toHaveBeenCalled();
    });

    it('stops in the window that runs it when Stop is pressed elsewhere', async () => {
      renderHook(() => useAgentSharedThreadSync(apiService));
      const turn = await runHere();

      emit('agent:local_turn_stop', 'thread-1', LIVE_RUN);
      expect(turn.cancelTurn).not.toHaveBeenCalled();
      emit('agent:local_turn_stop', 'thread-1', turn.runId);
      expect(turn.cancelTurn).toHaveBeenCalledWith(turn.turnId);

      await act(() => turn.end());
    });
  });

  it('stops listening on unmount', () => {
    const { unmount } = renderHook(() => useAgentSharedThreadSync(apiService));
    expect(socket.handlers.size).toBeGreaterThan(0);

    unmount();

    expect(socket.handlers.size).toBe(0);
  });
});
