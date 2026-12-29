'use client';

import { useAgentThreadList } from '@genfeedai/agent/components/useAgentThreadList';
import {
  createAgentStreamEntry,
  findAgentStreamEntry,
  resetAgentStreamRuntime,
} from '@genfeedai/agent/hooks/agent-chat-stream.runtime';
import { useAgentChatStream } from '@genfeedai/agent/hooks/use-agent-chat-stream';
import {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  type AgentRunRecord,
  IDLE_RUN,
  runKeyFor,
  selectActiveRun,
} from '@genfeedai/agent/stores/agent-chat.store.run';
import {
  AgentGenerationMode,
  AgentThreadStatus,
  WorkflowExecutionStatus,
} from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type SocketHandler = (data: unknown) => void;

const socketHandlers = new Map<string, SocketHandler[]>();
let socketReady = true;
let socketConnected = true;
let socketConnectionState:
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'offline' = 'connected';

function createApiService(overrides: Record<string, unknown>): AgentApiService {
  return overrides as unknown as AgentApiService;
}

function createCircularIcon(): unknown {
  const icon: Record<string, unknown> = {};
  icon.Provider = icon;
  return icon;
}

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    connectionState: socketConnectionState,
    getSocketManager: () => ({
      isConnected: () => socketConnected,
    }),
    isReady: socketReady,
    subscribe: (event: string, handler: SocketHandler) => {
      const handlers = socketHandlers.get(event) ?? [];
      handlers.push(handler);
      socketHandlers.set(event, handlers);

      return () => {
        socketHandlers.set(
          event,
          (socketHandlers.get(event) ?? []).filter((item) => item !== handler),
        );
      };
    },
  }),
}));

vi.mock('../utils/apply-dashboard-operation', () => ({
  applyDashboardOperation: vi.fn(),
}));

function withRun(
  state: { runsByThread: Record<string, AgentRunRecord> },
  threadId: string,
  patch: Partial<AgentRunRecord>,
): Record<string, AgentRunRecord> {
  const key = runKeyFor(threadId);
  return {
    ...state.runsByThread,
    [key]: { ...IDLE_RUN, ...state.runsByThread[key], ...patch },
  };
}

describe('useAgentChatStream', () => {
  beforeEach(() => {
    socketReady = true;
    socketConnected = true;
    socketConnectionState = 'connected';
    socketHandlers.clear();
    resetAgentStreamRuntime();
    useAgentChatStore.setState({
      activeThreadId: null,
      error: null,
      messages: [],
      pendingInputRequest: null,
      pageContext: null,
      stream: {
        activeToolCalls: [],
        isStreaming: false,
        pendingUiActions: [],
        streamingContent: '',
        streamingReasoning: '',
      },
      threads: [],
      workEvents: [],
      runsByThread: {},
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('mounts without triggering a callback initialization error', () => {
    const apiService = createApiService({});

    expect(() =>
      renderHook(() =>
        useAgentChatStream({
          apiService,
        }),
      ),
    ).not.toThrow();
  });

  it('keeps its handlers across renders so streamed tokens do not re-render the chat', () => {
    const apiService = createApiService({});
    const { result, rerender } = renderHook(() =>
      useAgentChatStream({ apiService }),
    );
    const first = result.current;

    rerender();
    act(() => {
      useAgentChatStore.getState().setError('token arrived');
    });
    rerender();

    expect(result.current.sendMessage).toBe(first.sendMessage);
    expect(result.current.beginRunHandoff).toBe(first.beginRunHandoff);
    expect(result.current.adoptRun).toBe(first.adoptRun);
    expect(result.current.cancelRunHandoff).toBe(first.cancelRunHandoff);
    expect(result.current.abandonRun).toBe(first.abandonRun);
    expect(result.current.resumeRunWatch).toBe(first.resumeRunWatch);
    expect(result.current.clearChat).toBe(first.clearChat);
  });

  it('buffers early socket events until the stream response provides the thread id', async () => {
    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn(async () => {
        for (const handler of socketHandlers.get('agent:stream_start') ?? []) {
          handler({
            runId: 'run-1',
            startedAt,
            threadId: 'thread-new',
          });
        }

        for (const handler of socketHandlers.get('agent:token') ?? []) {
          handler({
            threadId: 'thread-new',
            token: 'Hello world',
          });
        }

        return {
          brandId: null,
          contextVersion: 1,
          executionId: 'run-1',
          queuedAt: startedAt,
          threadId: 'thread-new',
        };
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Start a new run');
    });

    const state = useAgentChatStore.getState();

    expect(apiService.chatStream).toHaveBeenCalledTimes(1);
    expect(state.activeThreadId).toBe('thread-new');
    expect(selectActiveRun(state).runId).toBe('run-1');
    expect(selectActiveRun(state).startedAt).toBe(startedAt);
    // Tokens land on the next animation frame, not on the emitting tick —
    // `appendStreamToken` buffers and schedules a single coalesced flush.
    await waitFor(() =>
      expect(useAgentChatStore.getState().stream.streamingContent).toBe(
        'Hello world',
      ),
    );
    expect(state.threads[0]).toEqual(
      expect.objectContaining({
        brandId: null,
        contextVersion: 1,
        id: 'thread-new',
        title: 'Start a new run',
      }),
    );
  });

  it('retries an ambiguous acknowledgement once with the same client request identity', async () => {
    const acceptedAt = '2026-08-26T08:00:00.000Z';
    const chatStream = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('Network request failed'), { status: 0 }),
      )
      .mockResolvedValue({
        clientRequestId: 'server-echo',
        contextId: 'thread-recovered:v1',
        contextVersion: 1,
        queuedAt: acceptedAt,
        executionId: 'run-recovered',
        status: 'queued',
        threadId: 'thread-recovered',
      });
    const apiService = createApiService({ chatStream });

    const { result } = renderHook(() => useAgentChatStream({ apiService }));

    await act(async () => {
      await result.current.sendMessage('Recover this acknowledgement');
    });

    expect(chatStream).toHaveBeenCalledTimes(2);
    const firstRequest = chatStream.mock.calls[0]?.[0];
    const retryRequest = chatStream.mock.calls[1]?.[0];
    expect(firstRequest.clientRequestId).toEqual(expect.any(String));
    expect(retryRequest.clientRequestId).toBe(firstRequest.clientRequestId);
    expect(useAgentChatStore.getState()).toEqual(
      expect.objectContaining({
        activeThreadId: 'thread-recovered',
      }),
    );
    expect(selectActiveRun(useAgentChatStore.getState())).toMatchObject({
      runId: 'run-recovered',
      startedAt: acceptedAt,
      status: 'running',
    });
  });

  describe('picks made before the first message', () => {
    const image = { choiceId: 'hd', modelKey: '' } as const;
    const video = { choiceId: 'draft', modelKey: '' } as const;
    const accepted = {
      clientRequestId: 'server-echo',
      contextId: 'thread-new:v1',
      contextVersion: 1,
      executionId: 'run-new',
      queuedAt: '2026-08-26T08:00:00.000Z',
      status: 'queued',
      threadId: 'thread-new',
    };
    const openThread = () =>
      useAgentChatStore
        .getState()
        .threads.find((thread) => thread.id === 'thread-new');

    it('creates the conversation with them and empties the draft', async () => {
      useAgentChatStore.setState({ draftModelChoices: { image } });
      const chatStream = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Network request failed'), { status: 0 }),
        )
        .mockResolvedValue(accepted);
      const updateThread = vi.fn();
      const apiService = createApiService({ chatStream, updateThread });
      const { result } = renderHook(() => useAgentChatStream({ apiService }));

      await act(() => result.current.sendMessage('A launch image'));

      expect(chatStream.mock.calls.map(([body]) => body.modelChoices)).toEqual([
        { image },
        { image },
      ]);
      expect(openThread()?.modelChoices).toEqual({ image });
      expect(useAgentChatStore.getState().draftModelChoices).toEqual({});
      expect(updateThread).not.toHaveBeenCalled();
    });

    it('saves a pick changed while the conversation was being created', async () => {
      useAgentChatStore.setState({ draftModelChoices: { image } });
      const acknowledgement = Promise.withResolvers<typeof accepted>();
      const updateThread = vi.fn().mockResolvedValue({});
      const apiService = createApiService({
        chatStream: () => acknowledgement.promise,
        updateThread,
      });
      const { result } = renderHook(() => useAgentChatStream({ apiService }));

      await act(async () => {
        const sending = result.current.sendMessage('A launch image');
        useAgentChatStore.getState().setDraftModelChoices({ image, video });
        acknowledgement.resolve(accepted);
        await sending;
      });

      expect(updateThread).toHaveBeenCalledWith('thread-new', {
        modelChoices: { image, video },
      });
      expect(openThread()?.modelChoices).toEqual({ image, video });
    });

    it('shows the picks the conversation has when the late one is not saved', async () => {
      useAgentChatStore.setState({ draftModelChoices: {} });
      const acknowledgement = Promise.withResolvers<typeof accepted>();
      const apiService = createApiService({
        chatStream: () => acknowledgement.promise,
        updateThread: () => Promise.reject(new Error('offline')),
      });
      const { result } = renderHook(() => useAgentChatStream({ apiService }));

      await act(async () => {
        const sending = result.current.sendMessage('A launch clip');
        useAgentChatStore.getState().setDraftModelChoices({ video });
        acknowledgement.resolve(accepted);
        await sending;
      });

      expect(openThread()?.modelChoices).toEqual({});
    });
  });

  it('writes the send title into the store immediately without a refresh event', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('agent:threads:refresh', refreshListener);

    useAgentChatStore.setState({
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-03-09T08:00:00.000Z',
          id: 'recent-other',
          status: AgentThreadStatus.ACTIVE,
          title: 'Already recent',
          updatedAt: '2026-03-09T12:00:00.000Z',
        },
      ],
    });

    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        brandId: null,
        contextVersion: 1,
        executionId: 'run-send',
        queuedAt: '2026-03-09T13:00:00.000Z',
        threadId: 'thread-send',
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Visible sidebar title from send');
    });

    const threads = useAgentChatStore.getState().threads;
    expect(threads[0]?.id).toBe('thread-send');
    expect(threads[0]?.title).toBe('Visible sidebar title from send');
    expect(refreshListener).not.toHaveBeenCalled();

    vi.useFakeTimers();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(refreshListener).not.toHaveBeenCalled();
    window.removeEventListener('agent:threads:refresh', refreshListener);
  });

  it('reorders the list from finalize without a guessed refresh timeout', async () => {
    const refreshListener = vi.fn();
    window.addEventListener('agent:threads:refresh', refreshListener);

    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        brandId: null,
        contextVersion: 1,
        executionId: 'run-finalize',
        queuedAt: startedAt,
        threadId: 'thread-finalize',
      }),
    });

    useAgentChatStore.setState({
      threads: [
        {
          contextVersion: 1,
          createdAt: startedAt,
          id: 'thread-other',
          status: AgentThreadStatus.ACTIVE,
          title: 'Other',
          updatedAt: '2026-03-09T12:00:00.000Z',
        },
        {
          contextVersion: 1,
          createdAt: startedAt,
          id: 'thread-finalize',
          status: AgentThreadStatus.ACTIVE,
          title: 'Finalize me',
          updatedAt: startedAt,
        },
      ],
    });
    useAgentChatStore.getState().setActiveThread('thread-finalize');

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Finalize me');
    });

    act(() => {
      const finalizedThread = useAgentChatStore
        .getState()
        .threads.find((thread) => thread.id === 'thread-finalize');

      useAgentChatStore.setState({
        threads: [
          {
            contextVersion: 1,
            createdAt: startedAt,
            id: 'thread-other',
            status: AgentThreadStatus.ACTIVE,
            title: 'Other',
            updatedAt: '2026-03-09T14:00:00.000Z',
          },
          {
            contextVersion: 1,
            createdAt: startedAt,
            id: 'thread-finalize',
            runStatus: finalizedThread?.runStatus,
            status: AgentThreadStatus.ACTIVE,
            title: finalizedThread?.title ?? 'Finalize me',
            updatedAt: startedAt,
          },
        ],
      });
    });

    await act(async () => {
      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          creditsRemaining: 88,
          fullContent: 'Final answer',
          metadata: {},
          runId: 'run-finalize',
          startedAt,
          threadId: 'thread-finalize',
          toolCalls: [],
        });
      }
    });

    const threads = useAgentChatStore.getState().threads;
    expect(threads[0]?.id).toBe('thread-finalize');
    expect(threads[0]?.runStatus).toBe('completed');
    expect(refreshListener).not.toHaveBeenCalled();

    vi.useFakeTimers();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(refreshListener).not.toHaveBeenCalled();
    window.removeEventListener('agent:threads:refresh', refreshListener);
  });

  it('adopts another visible thread without changing the first owner', () => {
    const streamRuntime = createAgentStreamEntry('thread-a', 'request-a');
    const ownedUnsub = vi.fn();
    streamRuntime.activeStreamThreadRef.current = 'thread-a';
    streamRuntime.unsubscribersRef.current = [ownedUnsub];
    streamRuntime.pendingCompletionRef.current = {
      initiatedAt: 1,
      preAssistantIds: new Set(),
      runId: 'run-a',
      startedAt: '2026-08-16T10:00:00.000Z',
      threadId: 'thread-a',
    };

    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-b',
      stream: {
        activeToolCalls: [],
        isStreaming: true,
        pendingUiActions: [],
        streamingContent: 'partial from A',
        streamingReasoning: '',
      },
      runsByThread: withRun(state, 'thread-b', {
        runId: 'run-a',
        startedAt: '2026-08-16T10:00:00.000Z',
      }),
    }));

    renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({}),
      }),
    );

    expect(streamRuntime.activeStreamThreadRef.current).toBe('thread-a');
    expect(streamRuntime.pendingCompletionRef.current?.threadId).toBe(
      'thread-a',
    );
    expect(streamRuntime.unsubscribersRef.current).toEqual([ownedUnsub]);
    expect(findAgentStreamEntry('thread-b')).toBeDefined();
    expect(socketHandlers.get('agent:token')).toHaveLength(1);
  });

  it('adopts a live stream when no thread owns it yet', () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-orphan',
      stream: {
        activeToolCalls: [],
        isStreaming: true,
        pendingUiActions: [],
        streamingContent: '',
        streamingReasoning: '',
      },
      runsByThread: withRun(state, 'thread-orphan', {
        runId: 'run-orphan',
        startedAt: '2026-08-16T10:00:00.000Z',
      }),
    }));

    renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({}),
      }),
    );

    expect(
      findAgentStreamEntry('thread-orphan')?.activeStreamThreadRef.current,
    ).toBe('thread-orphan');
    expect(
      findAgentStreamEntry('thread-orphan')?.pendingCompletionRef.current
        ?.threadId,
    ).toBe('thread-orphan');
    expect(
      findAgentStreamEntry('thread-orphan')?.unsubscribersRef.current.length,
    ).toBeGreaterThan(0);
  });

  it('adopts a restored run once the store marks the stream live', async () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-1',
      runsByThread: withRun(state, 'thread-1', {
        runId: 'run-restored',
        status: 'running',
      }),
    }));

    renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({}),
      }),
    );

    expect(findAgentStreamEntry('thread-1')).toBeUndefined();

    act(() => {
      useAgentChatStore.getState().markStreamLive();
    });

    expect(
      findAgentStreamEntry('thread-1')?.activeStreamThreadRef.current,
    ).toBe('thread-1');
    expect(findAgentStreamEntry('thread-1')?.activeStreamRunIdRef.current).toBe(
      'run-restored',
    );
    expect(
      findAgentStreamEntry('thread-1')?.unsubscribersRef.current.length,
    ).toBeGreaterThan(0);

    act(() => {
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({ runId: 'run-stale', threadId: 'thread-1', token: 'stale ' });
        handler({
          runId: 'run-restored',
          threadId: 'thread-1',
          token: 'current',
        });
      }
    });

    await waitFor(() =>
      expect(useAgentChatStore.getState().stream.streamingContent).toBe(
        'current',
      ),
    );
  });

  it('ignores an earlier run on the thread while a new send awaits acknowledgement', async () => {
    const queuedAt = '2026-09-23T15:08:00.000Z';
    const emit = (event: string, payload: unknown) => {
      for (const handler of socketHandlers.get(event) ?? []) {
        handler(payload);
      }
    };
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-09-23T15:06:00.000Z',
          id: 'thread-1',
          status: AgentThreadStatus.ACTIVE,
          title: 'Branding',
          updatedAt: '2026-09-23T15:06:00.000Z',
        },
      ],
    });
    const apiService = createApiService({
      chatStream: vi.fn(async () => {
        emit('agent:token', {
          runId: 'run-1',
          threadId: 'thread-1',
          token: 'late reply to the first message',
        });
        emit('agent:done', {
          creditsRemaining: 10,
          fullContent: 'late reply to the first message',
          metadata: {},
          runId: 'run-1',
          threadId: 'thread-1',
          toolCalls: [],
        });
        emit('agent:stream_start', {
          runId: 'run-2',
          startedAt: queuedAt,
          threadId: 'thread-1',
        });
        emit('agent:token', {
          runId: 'run-2',
          threadId: 'thread-1',
          token: 'status reply',
        });

        return {
          brandId: null,
          contextVersion: 1,
          executionId: 'run-2',
          queuedAt,
          threadId: 'thread-1',
        };
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('status?');
    });

    const state = useAgentChatStore.getState();
    expect(selectActiveRun(state).runId).toBe('run-2');
    expect(selectActiveRun(state).status).toBe('running');
    expect(
      state.messages.filter((message) => message.role === 'assistant'),
    ).toHaveLength(0);
    await waitFor(() =>
      expect(useAgentChatStore.getState().stream.streamingContent).toBe(
        'status reply',
      ),
    );
  });

  it('lets a buffered input request own the run state after acknowledgement', async () => {
    const queuedAt = '2026-09-23T15:10:00.000Z';
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const apiService = createApiService({
      chatStream: vi.fn(async () => {
        for (const handler of socketHandlers.get('agent:input_request') ?? []) {
          handler({
            inputRequestId: 'input-1',
            options: [],
            prompt: 'Pick a format',
            runId: 'run-2',
            threadId: 'thread-1',
            timestamp: queuedAt,
            title: 'Format',
          });
        }
        return {
          brandId: null,
          contextVersion: 1,
          executionId: 'run-2',
          queuedAt,
          threadId: 'thread-1',
        };
      }),
    });

    const { result } = renderHook(() => useAgentChatStream({ apiService }));

    await act(async () => {
      await result.current.sendMessage('Draft a post');
    });

    const state = useAgentChatStore.getState();
    expect(selectActiveRun(state).runId).toBe('run-2');
    expect(selectActiveRun(state).status).toBe('awaiting_input');
    expect(state.pendingInputRequest?.inputRequestId).toBe('input-1');
  });

  it('stops holding events when a send is aborted before acknowledgement', async () => {
    const controller = new AbortController();
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const apiService = createApiService({
      chatStream: vi.fn(async () => {
        controller.abort();
        throw new DOMException('Aborted', 'AbortError');
      }),
    });

    const { result } = renderHook(() => useAgentChatStream({ apiService }));

    await act(async () => {
      await result.current.sendMessage('Draft a post', {
        signal: controller.signal,
      });
    });

    expect(findAgentStreamEntry('thread-1')?.phase).not.toBe('awaiting_run_id');
    expect(
      findAgentStreamEntry('thread-1')?.unsubscribersRef.current,
    ).toHaveLength(0);
    expect(useAgentChatStore.getState().stream.isStreaming).toBe(false);
  });

  it('adopts a restored run on a thread the finished stream no longer listens to', () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-b',
      runsByThread: withRun(state, 'thread-b', {
        runId: 'run-b',
        status: 'running',
      }),
    }));

    renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({}),
      }),
    );

    act(() => {
      useAgentChatStore.getState().markStreamLive();
    });

    expect(
      findAgentStreamEntry('thread-b')?.activeStreamThreadRef.current,
    ).toBe('thread-b');
    expect(findAgentStreamEntry('thread-b')?.activeStreamRunIdRef.current).toBe(
      'run-b',
    );
    expect(
      findAgentStreamEntry('thread-b')?.unsubscribersRef.current.length,
    ).toBeGreaterThan(0);
  });

  it('hands the stream over to the execution that continues an answered input', async () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-1',
      runsByThread: withRun(state, 'thread-1', {
        runId: 'run-ask',
        status: 'awaiting_input',
      }),
    }));

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({}),
      }),
    );

    let handoff: ReturnType<typeof result.current.beginRunHandoff> | null =
      null;
    act(() => {
      handoff = result.current.beginRunHandoff('thread-1');
    });

    act(() => {
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({
          runId: 'run-answer',
          threadId: 'thread-1',
          token: 'continuing',
        });
      }
    });

    expect(useAgentChatStore.getState().stream.streamingContent).toBe('');

    act(() => {
      if (handoff) {
        result.current.adoptRun(
          handoff,
          'run-answer',
          '2026-09-23T15:10:00.000Z',
        );
      }
    });

    const state = useAgentChatStore.getState();
    expect(findAgentStreamEntry('thread-1')?.activeStreamRunIdRef.current).toBe(
      'run-answer',
    );
    expect(selectActiveRun(state).runId).toBe('run-answer');
    expect(selectActiveRun(state).status).toBe('running');
    expect(state.stream.isStreaming).toBe(true);
    await waitFor(() =>
      expect(useAgentChatStore.getState().stream.streamingContent).toBe(
        'continuing',
      ),
    );
  });

  it('keeps a hidden input continuation owned until completion and then adopts the visible restore', () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-a',
      threads: ['thread-a', 'thread-b'].map((id) => ({
        id,
        title: id,
        contextVersion: 1,
        status: AgentThreadStatus.ACTIVE,
        createdAt: '2026-09-24T08:00:00Z',
        updatedAt: '2026-09-24T08:00:00Z',
      })),
      runsByThread: withRun(state, 'thread-a', {
        runId: 'run-ask',
        status: 'awaiting_input',
      }),
    }));
    const { result } = renderHook(() =>
      useAgentChatStream({ apiService: createApiService({}) }),
    );
    let handoff: ReturnType<typeof result.current.beginRunHandoff>;
    act(() => {
      handoff = result.current.beginRunHandoff('thread-a');
    });
    act(() => {
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-b',
        runsByThread: withRun(state, 'thread-b', {
          runId: 'run-b',
          status: 'running',
        }),
      }));
      useAgentChatStore.getState().markStreamLive();
    });
    act(() => {
      result.current.adoptRun(handoff, 'run-answer', null);
    });
    expect(findAgentStreamEntry('thread-a')?.activeStreamRunIdRef.current).toBe(
      'run-answer',
    );
    expect(
      findAgentStreamEntry('thread-a')?.pendingCompletionRef.current,
    ).toMatchObject({
      threadId: 'thread-a',
      runId: 'run-answer',
    });
    expect(
      findAgentStreamEntry('thread-a')?.unsubscribersRef.current.length,
    ).toBeGreaterThan(0);
    expect(selectActiveRun(useAgentChatStore.getState()).runId).toBe('run-b');
    expect(
      useAgentChatStore.getState().threads.find((t) => t.id === 'thread-a')
        ?.runStatus,
    ).toBe('running');
    act(() => {
      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          threadId: 'thread-a',
          runId: 'run-answer',
          fullContent: 'Hidden answer',
          toolCalls: [],
          creditsRemaining: 8,
        });
      }
    });
    expect(
      useAgentChatStore.getState().threads.find((t) => t.id === 'thread-a')
        ?.runStatus,
    ).toBe('completed');
    expect(useAgentChatStore.getState().messages).toEqual([]);
    expect(
      findAgentStreamEntry('thread-b')?.activeStreamThreadRef.current,
    ).toBe('thread-b');
    expect(findAgentStreamEntry('thread-b')?.activeStreamRunIdRef.current).toBe(
      'run-b',
    );
    expect(
      findAgentStreamEntry('thread-b')?.unsubscribersRef.current.length,
    ).toBeGreaterThan(0);
  });

  it.each(['agent:done', 'agent:input_resolved'])(
    'replays %s after a failed handoff without restoring the resolved request',
    (event) => {
      const request = {
        threadId: 'thread-a',
        runId: 'run-ask',
        inputRequestId: 'input-a',
        title: 'Choose',
        prompt: 'Choose',
        options: [],
        allowFreeText: true,
      };
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-a',
        runsByThread: withRun(state, 'thread-a', {
          runId: 'run-ask',
          status: 'awaiting_input',
        }),
      }));
      const { result } = renderHook(() =>
        useAgentChatStream({ apiService: createApiService({}) }),
      );
      let handoff: ReturnType<typeof result.current.beginRunHandoff>;
      act(() => {
        handoff = result.current.beginRunHandoff('thread-a');
      });
      act(() => {
        for (const handler of socketHandlers.get('agent:input_resolved') ??
          []) {
          handler({
            threadId: 'thread-a',
            runId: 'run-answer',
            inputRequestId: 'input-a',
            answer: 'yes',
            timestamp: '2026-09-24T08:00:00Z',
          });
        }
        for (const handler of socketHandlers.get(event) ?? []) {
          handler({
            threadId: 'thread-a',
            runId: 'run-answer',
            inputRequestId: 'input-a',
            answer: 'yes',
            timestamp: '2026-09-24T08:00:00Z',
            fullContent: 'Continued',
            toolCalls: [],
            creditsRemaining: 8,
          });
        }
        result.current.cancelRunHandoff(handoff, request);
      });
      expect(findAgentStreamEntry('thread-a')?.phase).not.toBe(
        'awaiting_run_id',
      );
      expect(
        findAgentStreamEntry('thread-a')?.activeStreamRunIdRef.current,
      ).not.toBe('run-ask');
      expect(useAgentChatStore.getState().pendingInputRequest).toBeNull();
      expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
        event === 'agent:done' ? 'completed' : 'running',
      );
    },
  );

  it.each(['socket', 'recovery'])(
    'preserves the visible transcript and buffered completion when a hidden run settles by %s',
    async (settlement) => {
      vi.useFakeTimers();
      const visibleMessage = {
        id: 'user-b',
        threadId: 'thread-b',
        role: 'user' as const,
        content: 'Visible question',
        createdAt: '2026-09-24T08:00:00Z',
      };
      const getMessages = vi.fn().mockResolvedValue([
        {
          id: 'answer-a',
          threadId: 'thread-a',
          role: 'assistant',
          content: 'Hidden answer',
          metadata: { runId: 'run-answer' },
        },
      ]);
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-a',
        threads: ['thread-a', 'thread-b'].map((id) => ({
          id,
          title: id,
          contextVersion: 1,
          status: AgentThreadStatus.ACTIVE,
          createdAt: '2026-09-24T08:00:00Z',
          updatedAt: '2026-09-24T08:00:00Z',
        })),
        runsByThread: withRun(state, 'thread-a', {
          runId: 'run-ask',
          status: 'awaiting_input',
        }),
      }));
      const { result } = renderHook(() =>
        useAgentChatStream({ apiService: createApiService({ getMessages }) }),
      );
      let handoff: ReturnType<typeof result.current.beginRunHandoff>;
      act(() => {
        handoff = result.current.beginRunHandoff('thread-a');
      });
      act(() => {
        useAgentChatStore.setState((state) => ({
          activeThreadId: 'thread-b',
          messages: [visibleMessage],
          runsByThread: withRun(state, 'thread-b', {
            runId: 'run-b',
            status: 'running',
          }),
        }));
        useAgentChatStore.getState().markStreamLive();
        for (const handler of socketHandlers.get('agent:done') ?? []) {
          handler({
            threadId: 'thread-b',
            runId: 'run-b',
            fullContent: 'Visible answer',
            toolCalls: [],
            creditsRemaining: 8,
          });
        }
      });
      act(() => {
        result.current.adoptRun(handoff, 'run-answer', null);
      });
      if (settlement === 'socket') {
        act(() => {
          for (const handler of socketHandlers.get('agent:done') ?? []) {
            handler({
              threadId: 'thread-a',
              runId: 'run-answer',
              fullContent: 'Hidden answer',
              toolCalls: [],
              creditsRemaining: 8,
            });
          }
        });
      } else {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(10_000);
        });
      }
      expect(useAgentChatStore.getState().activeThreadId).toBe('thread-b');
      expect(
        useAgentChatStore.getState().messages.map((m) => m.content),
      ).toEqual(['Visible question', 'Visible answer']);
      expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
        'completed',
      );
      expect(
        useAgentChatStore.getState().threads.find((t) => t.id === 'thread-a')
          ?.runStatus,
      ).toBe('completed');
      expect(
        findAgentStreamEntry('thread-a')?.pendingCompletionRef.current,
      ).toBeNull();
      expect(
        findAgentStreamEntry('thread-a')?.completionTimeoutRef.current,
      ).toBeNull();
    },
  );

  it.each([null, 'agent:input_resolved', 'agent:token'])(
    'does not time out a rejected handoff; continuation received: %s',
    async (continuationEvent) => {
      const continued = continuationEvent === 'agent:input_resolved';
      vi.useFakeTimers();
      const request = {
        threadId: 'thread-a',
        runId: 'run-ask',
        inputRequestId: 'input-a',
        title: 'Choose',
        prompt: 'Choose',
        options: [],
        allowFreeText: true,
      };
      const getMessages = vi.fn().mockResolvedValue([]);
      const getWorkflowExecution = vi.fn().mockResolvedValue({
        id: 'run-answer',
        status: WorkflowExecutionStatus.RUNNING,
      });
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-a',
        runsByThread: withRun(state, 'thread-a', {
          runId: 'run-ask',
          status: 'awaiting_input',
        }),
      }));
      const { result } = renderHook(() =>
        useAgentChatStream({
          apiService: createApiService({ getMessages, getWorkflowExecution }),
        }),
      );
      let handoff: ReturnType<typeof result.current.beginRunHandoff>;
      act(() => {
        handoff = result.current.beginRunHandoff('thread-a');
      });
      act(() => {
        if (continued) {
          for (const handler of socketHandlers.get('agent:token') ?? []) {
            handler({
              threadId: 'thread-a',
              runId: 'run-answer',
              token: 'Early continuation',
            });
          }
        }
        if (continuationEvent) {
          for (const handler of socketHandlers.get(continuationEvent ?? '') ??
            []) {
            handler({
              threadId: 'thread-a',
              runId: 'run-answer',
              inputRequestId: 'input-a',
              answer: 'yes',
              token: 'Continuing',
              timestamp: '2026-09-24T08:00:00Z',
            });
          }
        }
        result.current.cancelRunHandoff(handoff, request);
      });
      expect(
        findAgentStreamEntry('thread-a')?.activeStreamRunIdRef.current,
      ).toBe(continued ? 'run-answer' : null);
      if (continued) {
        expect(
          findAgentStreamEntry('thread-a')?.pendingCompletionRef.current?.runId,
        ).toBe('run-answer');
      } else {
        expect(
          findAgentStreamEntry('thread-a')?.pendingCompletionRef.current,
        ).toBeNull();
        expect(
          findAgentStreamEntry('thread-a')?.completionTimeoutRef.current,
        ).toBeNull();
      }
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100_000);
      });
      expect(useAgentChatStore.getState().error).toBeNull();
      expect(useAgentChatStore.getState().pendingInputRequest).toEqual(
        continued ? null : request,
      );
      expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
        continued ? 'running' : 'awaiting_input',
      );
      if (continued)
        expect(getWorkflowExecution).toHaveBeenCalledWith('run-answer');
      else expect(getMessages).not.toHaveBeenCalled();
    },
  );

  it('adopts the already-restored visible run immediately after a hidden handoff is rejected', () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-a',
      runsByThread: withRun(state, 'thread-a', { runId: 'run-ask' }),
    }));
    const { result } = renderHook(() =>
      useAgentChatStream({ apiService: createApiService({}) }),
    );
    let handoff: ReturnType<typeof result.current.beginRunHandoff>;
    act(() => {
      handoff = result.current.beginRunHandoff('thread-a');
    });
    act(() => {
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-b',
        runsByThread: withRun(state, 'thread-b', {
          runId: 'run-b',
          status: 'running',
        }),
      }));
      useAgentChatStore.getState().markStreamLive();
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({ threadId: 'thread-b', runId: 'run-b', token: 'Visible' });
      }
    });
    act(() => {
      result.current.cancelRunHandoff(handoff);
    });
    expect(
      findAgentStreamEntry('thread-b')?.activeStreamThreadRef.current,
    ).toBe('thread-b');
    expect(findAgentStreamEntry('thread-b')?.activeStreamRunIdRef.current).toBe(
      'run-b',
    );
    expect(
      findAgentStreamEntry('thread-b')?.bufferedEventsRef.current,
    ).toHaveLength(0);
    act(() => {
      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          threadId: 'thread-b',
          runId: 'run-b',
          fullContent: 'Visible answer',
          toolCalls: [],
          creditsRemaining: 8,
        });
      }
    });
    expect(useAgentChatStore.getState().messages.at(-1)?.content).toBe(
      'Visible answer',
    );
    expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
      'completed',
    );
  });

  it.each(['run-old', 'run-ask'])(
    'never mistakes uncorrelated %s events for the rejected answer continuation',
    (runId) => {
      const request = {
        threadId: 'thread-a',
        runId: 'run-ask',
        inputRequestId: 'input-a',
        title: 'Choose',
        prompt: 'Choose',
        options: [],
        allowFreeText: true,
      };
      useAgentChatStore.setState((state) => ({
        activeThreadId: 'thread-a',
        runsByThread: withRun(state, 'thread-a', {
          runId: 'run-ask',
          status: 'awaiting_input',
        }),
      }));
      const { result } = renderHook(() =>
        useAgentChatStream({ apiService: createApiService({}) }),
      );
      let handoff: ReturnType<typeof result.current.beginRunHandoff>;
      act(() => {
        handoff = result.current.beginRunHandoff('thread-a');
      });
      act(() => {
        for (const handler of socketHandlers.get('agent:done') ?? []) {
          handler({
            threadId: 'thread-a',
            runId,
            fullContent: 'Obsolete answer',
            toolCalls: [],
            creditsRemaining: 8,
          });
        }
        result.current.cancelRunHandoff(handoff, request);
      });
      expect(
        findAgentStreamEntry('thread-a')?.activeStreamRunIdRef.current,
      ).toBeNull();
      expect(
        findAgentStreamEntry('thread-a')?.pendingCompletionRef.current,
      ).toBeNull();
      expect(
        findAgentStreamEntry('thread-a')?.completionTimeoutRef.current,
      ).toBeNull();
      expect(useAgentChatStore.getState().pendingInputRequest).toEqual(request);
      expect(useAgentChatStore.getState().messages).toHaveLength(0);
      expect(findAgentStreamEntry('thread-a')?.terminalAt).toBeNull();
    },
  );

  it('settles the entry when a rejected handoff has no failed request and no pending continuation', () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-a',
      runsByThread: withRun(state, 'thread-a', {
        runId: 'run-ask',
        status: 'awaiting_input',
      }),
    }));
    const { result } = renderHook(() =>
      useAgentChatStream({ apiService: createApiService({}) }),
    );
    let handoff: ReturnType<typeof result.current.beginRunHandoff>;
    act(() => {
      handoff = result.current.beginRunHandoff('thread-a');
    });
    expect(findAgentStreamEntry('thread-a')?.terminalAt).toBeNull();
    act(() => {
      result.current.cancelRunHandoff(handoff);
    });
    expect(findAgentStreamEntry('thread-a')?.terminalAt).not.toBeNull();
    expect(
      findAgentStreamEntry('thread-a')?.pendingCompletionRef.current,
    ).toBeNull();
    expect(
      findAgentStreamEntry('thread-a')?.unsubscribersRef.current,
    ).toHaveLength(0);
  });

  async function markThreadRunningNotificationCount(
    seedCacheEntry: boolean,
  ): Promise<number> {
    useAgentChatStore.setState({
      threads: [
        {
          id: 'thread-a',
          contextVersion: 1,
          status: AgentThreadStatus.ACTIVE,
          createdAt: '2026-09-08T10:00:00Z',
          updatedAt: '2026-09-08T10:00:00Z',
          attentionState: null,
          pendingInputCount: 0,
          runStatus: 'running',
        },
      ],
    });
    const apiService = createApiService({
      chatStream: vi.fn(async () => ({
        brandId: null,
        contextVersion: 1,
        executionId: 'run-1',
        queuedAt: '2026-09-08T10:00:00.000Z',
        threadId: 'thread-a',
      })),
    });
    const { result } = renderHook(() => useAgentChatStream({ apiService }));
    await act(async () => {
      await result.current.sendMessage('Hello');
    });

    // Seed the cache only after the send settles: sendMessage's own
    // markThreadRunning call would otherwise evict it before the assertion.
    useAgentChatStore.setState({
      conversationCacheByThread: seedCacheEntry
        ? {
            'thread-a': {
              cachedAt: Date.now(),
              error: null,
              latestProposedPlan: null,
              hasMoreMessages: false,
              messages: [],
              messagesCursor: null,
              pendingInputRequest: null,
              workEvents: [],
            },
          }
        : {},
    });

    const listener = vi.fn();
    const unsubscribe = useAgentChatStore.subscribe(listener);
    act(() => {
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({ threadId: 'thread-a', runId: 'run-1', token: 'Hi' });
      }
    });
    unsubscribe();
    return listener.mock.calls.length;
  }

  it('skips the cache-eviction store notification when no conversation is cached for the thread', async () => {
    const withoutCacheEntry = await markThreadRunningNotificationCount(false);

    resetAgentStreamRuntime();
    socketHandlers.clear();

    const withCacheEntry = await markThreadRunningNotificationCount(true);

    // Evicting an existing cache entry is a real state change and must still
    // notify; skipping the eviction when nothing is cached must not.
    expect(withCacheEntry).toBe(withoutCacheEntry + 1);
  });

  it('ignores a handoff acknowledgement after another thread took the stream', async () => {
    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-a',
      runsByThread: withRun(state, 'thread-a', {
        runId: 'run-ask',
        status: 'awaiting_input',
      }),
    }));

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService: createApiService({
          chatStream: vi.fn(async () => ({
            brandId: null,
            contextVersion: 1,
            executionId: 'run-b',
            queuedAt: '2026-09-23T15:11:00.000Z',
            threadId: 'thread-b',
          })),
        }),
      }),
    );

    let handoff: ReturnType<typeof result.current.beginRunHandoff> | null =
      null;
    act(() => {
      handoff = result.current.beginRunHandoff('thread-a');
    });

    // The user moves to thread B and sends before A's answer is acknowledged.
    act(() => {
      useAgentChatStore.setState({ activeThreadId: 'thread-b' });
    });
    await act(async () => {
      await result.current.sendMessage('Plan next week');
    });
    expect(
      findAgentStreamEntry('thread-b')?.activeStreamThreadRef.current,
    ).toBe('thread-b');
    const liveSubscriptionCount =
      findAgentStreamEntry('thread-b')?.unsubscribersRef.current.length ?? 0;

    act(() => {
      if (handoff) {
        result.current.adoptRun(handoff, 'run-answer', null);
        result.current.cancelRunHandoff(handoff);
      }
    });

    expect(
      findAgentStreamEntry('thread-b')?.activeStreamThreadRef.current,
    ).toBe('thread-b');
    expect(findAgentStreamEntry('thread-b')?.activeStreamRunIdRef.current).toBe(
      'run-b',
    );
    expect(
      findAgentStreamEntry('thread-b')?.unsubscribersRef.current,
    ).toHaveLength(liveSubscriptionCount);
    expect(selectActiveRun(useAgentChatStore.getState()).runId).toBe('run-b');
  });

  it.each(['thread-a', 'thread-b'])(
    'preserves a newer send on %s when an older send is rejected',
    async (nextThreadId) => {
      let rejectFirst: (error: Error) => void = () => undefined;
      useAgentChatStore.setState({ activeThreadId: 'thread-a' });
      const apiService = createApiService({
        chatStream: vi
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise((_, reject) => {
                rejectFirst = reject;
              }),
          )
          .mockResolvedValueOnce({
            brandId: null,
            contextVersion: 1,
            executionId: 'run-b',
            queuedAt: '2026-09-23T15:11:00.000Z',
            threadId: nextThreadId,
          }),
      });

      const layout = renderHook(() => useAgentChatStream({ apiService }));
      const page = renderHook(() => useAgentChatStream({ apiService }));

      let firstSend: Promise<void> = Promise.resolve();
      act(() => {
        firstSend = layout.result.current.sendMessage('First');
      });
      act(() => {
        useAgentChatStore.setState({ activeThreadId: nextThreadId });
      });
      await act(async () => {
        await page.result.current.sendMessage('Second');
      });
      act(() => {
        useAgentChatStore.getState().updateThread(nextThreadId, {
          attentionState: 'needs-input',
          runStatus: 'waiting_input',
        });
      });
      const threadBeforeRejection = useAgentChatStore
        .getState()
        .threads.find((thread) => thread.id === nextThreadId);
      expect(threadBeforeRejection?.attentionState).toBe('needs-input');
      expect(threadBeforeRejection?.runStatus).toBe('waiting_input');
      await act(async () => {
        rejectFirst(new Error('provider unavailable'));
        await firstSend;
      });

      const state = useAgentChatStore.getState();
      expect(
        findAgentStreamEntry(nextThreadId)?.activeStreamRunIdRef.current,
      ).toBe('run-b');
      expect(
        findAgentStreamEntry(nextThreadId)?.pendingCompletionRef.current?.runId,
      ).toBe('run-b');
      expect(
        findAgentStreamEntry(nextThreadId)?.unsubscribersRef.current.length,
      ).toBeGreaterThan(0);
      expect(selectActiveRun(state).runId).toBe('run-b');
      expect(selectActiveRun(state).status).toBe('running');
      expect(state.error).toBeNull();
      expect(
        state.threads.find((thread) => thread.id === nextThreadId),
      ).toEqual(threadBeforeRejection);
    },
  );

  it('keeps forceNewThread ownership while its acknowledgement is pending', async () => {
    useAgentChatStore.setState({ activeThreadId: 'thread-old' });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const apiService = createApiService({
      chatStream: vi.fn(async () => {
        await gate;
        return {
          brandId: null,
          contextVersion: 1,
          executionId: 'run-new',
          queuedAt: '2026-09-24T07:00:00.000Z',
          threadId: 'thread-new',
        };
      }),
    });
    const layout = renderHook(() => useAgentChatStream({ apiService }));
    renderHook(() => useAgentChatStream({ apiService }));

    let send = Promise.resolve();
    act(() => {
      send = layout.result.current.sendMessage('New topic', {
        forceNewThread: true,
      });
    });
    expect(findAgentStreamEntry(null)?.ownerGeneration).toBe(1);
    expect(findAgentStreamEntry(null)?.phase).toBe('awaiting_run_id');
    expect(
      findAgentStreamEntry(null)?.activeStreamThreadRef.current,
    ).toBeNull();
    expect(socketHandlers.get('agent:token')).toHaveLength(1);
    await act(async () => {
      release();
      await send;
    });
    expect(
      findAgentStreamEntry('thread-new')?.activeStreamThreadRef.current,
    ).toBe('thread-new');
    expect(
      findAgentStreamEntry('thread-new')?.activeStreamRunIdRef.current,
    ).toBe('run-new');
    expect(useAgentChatStore.getState().activeThreadId).toBe('thread-new');
    expect(socketHandlers.get('agent:token')).toHaveLength(1);
  });
  it('keeps one stream owner when the hook is mounted twice (layout + page)', async () => {
    // The persistent agent layout and the per-route chat container each mount
    // this hook. Sending from one instance used to make the other "adopt" the
    // in-flight run, so both handled `agent:token` and `agent:done` and the
    // first reply rendered twice.
    const startedAt = '2026-08-16T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        brandId: null,
        contextVersion: 1,
        executionId: 'run-shared',
        queuedAt: startedAt,
        threadId: 'thread-shared',
      }),
    });

    const layoutInstance = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );
    const pageInstance = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await pageInstance.result.current.sendMessage('First prompt');
    });

    layoutInstance.rerender();
    pageInstance.rerender();

    await act(async () => {
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({ threadId: 'thread-shared', token: 'Hello' });
      }
    });

    await waitFor(() =>
      expect(useAgentChatStore.getState().stream.streamingContent).toBe(
        'Hello',
      ),
    );

    await act(async () => {
      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          creditsRemaining: 10,
          fullContent: 'Hello',
          metadata: {},
          runId: 'run-shared',
          startedAt,
          threadId: 'thread-shared',
          toolCalls: [],
        });
      }
    });

    const assistantMessages = useAgentChatStore
      .getState()
      .messages.filter((message) => message.role === 'assistant');

    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.content).toBe('Hello');
    expect(useAgentChatStore.getState().stream.isStreaming).toBe(false);
  });

  it('keeps the shared subscriptions alive while another instance is still mounted', async () => {
    // Route-segment swap on the first send: the page container unmounts and a
    // new one mounts while the layout instance stays up. Tearing the shared
    // listeners down with the departing instance would strand the run.
    const startedAt = '2026-08-16T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        brandId: null,
        contextVersion: 1,
        executionId: 'run-swap',
        queuedAt: startedAt,
        threadId: 'thread-swap',
      }),
    });

    renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );
    const firstPage = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await firstPage.result.current.sendMessage('First prompt');
    });

    firstPage.unmount();

    const secondPage = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );
    secondPage.rerender();

    await act(async () => {
      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          creditsRemaining: 10,
          fullContent: 'Recovered after swap',
          metadata: {},
          runId: 'run-swap',
          startedAt,
          threadId: 'thread-swap',
          toolCalls: [],
        });
      }
    });

    const assistantMessages = useAgentChatStore
      .getState()
      .messages.filter((message) => message.role === 'assistant');

    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0]?.content).toBe('Recovered after swap');
    expect(useAgentChatStore.getState().stream.isStreaming).toBe(false);
  });

  it('sends selected canonical artifact references with a streaming turn', async () => {
    const chatStream = vi.fn().mockResolvedValue({
      brandId: 'brand-1',
      contextVersion: 1,
      executionId: 'run-reference',
      queuedAt: '2026-07-13T00:00:00.000Z',
      threadId: 'thread-reference',
    });
    const apiService = createApiService({ chatStream });
    const reference = {
      brandId: 'brand-1',
      kind: 'post' as const,
      organizationId: 'org-1',
      recordId: 'post-1',
      serializer: 'post' as const,
    };
    const { result } = renderHook(() => useAgentChatStream({ apiService }));

    await act(async () => {
      await result.current.sendMessage('Review this post', {
        artifactReferences: [reference],
      });
    });

    expect(chatStream).toHaveBeenCalledWith(
      expect.objectContaining({ artifactReferences: [reference] }),
      expect.any(AbortSignal),
    );
  });

  it('durably accepts the turn when the socket is not ready', async () => {
    socketReady = false;
    socketConnected = false;

    const queuedAt = '2026-08-26T09:00:00.000Z';
    const apiService = createApiService({
      chat: vi.fn(),
      chatStream: vi.fn().mockResolvedValue({
        brandId: null,
        clientRequestId: 'request-offline-socket',
        contextId: 'context-offline-socket',
        contextVersion: 1,
        queuedAt,
        executionId: 'run-offline-socket',
        status: 'queued',
        threadId: 'thread-fallback',
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Show me the analytics');
    });

    const state = useAgentChatStore.getState();

    expect(apiService.chat).not.toHaveBeenCalled();
    expect(apiService.chatStream).toHaveBeenCalledTimes(1);
    expect(apiService.chatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Show me the analytics',
        model: undefined,
      }),
      expect.any(AbortSignal),
    );
    expect(state.activeThreadId).toBe('thread-fallback');
    expect(selectActiveRun(state).runId).toBe('run-offline-socket');
    expect(state.stream.isStreaming).toBe(true);
    expect(state.threads[0]).toEqual(
      expect.objectContaining({
        brandId: null,
        contextVersion: 1,
        id: 'thread-fallback',
      }),
    );
  });

  it('leaves the model unset for streaming sends so the server resolves the runtime default', async () => {
    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        executionId: 'run-kimi-default',
        queuedAt: startedAt,
        threadId: 'thread-kimi-default',
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Start with Kimi');
    });

    expect(apiService.chatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Start with Kimi',
        model: undefined,
      }),
      expect.any(AbortSignal),
    );
  });

  it('strips UI-only page context before streaming chat payloads', async () => {
    useAgentChatStore.setState({
      pageContext: {
        placeholder: 'Ask me anything...',
        route: '/default/~/agent',
        selectedText: 'selected copy',
        suggestedActions: [
          {
            icon: createCircularIcon() as never,
            label: 'Generate',
            prompt: 'Generate a post',
          },
        ],
      },
    });

    const startedAt = '2026-03-09T10:00:00.000Z';
    const chatStream = vi.fn().mockResolvedValue({
      executionId: 'run-plain-context',
      queuedAt: startedAt,
      threadId: 'thread-plain-context',
    });
    const apiService = createApiService({
      chatStream,
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Use current page context');
    });

    expect(chatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        pageContext: {
          route: '/default/~/agent',
          selectedText: 'selected copy',
          timezone: expect.any(String),
        },
      }),
      expect.any(AbortSignal),
    );

    const [payload] = chatStream.mock.calls[0] ?? [];

    expect(payload?.pageContext).not.toHaveProperty('placeholder');
    expect(payload?.pageContext).not.toHaveProperty('suggestedActions');
    expect(() => JSON.stringify(payload)).not.toThrow();
  });

  it('sends composer media settings as structured workflow input', async () => {
    const chatStream = vi.fn().mockResolvedValue({
      executionId: 'run-image-settings',
      queuedAt: '2026-03-09T10:00:00.000Z',
      threadId: 'thread-image-settings',
    });
    const apiService = createApiService({ chatStream });
    const { result } = renderHook(() => useAgentChatStream({ apiService }));

    await act(async () => {
      await result.current.sendMessage('Create a portrait campaign visual', {
        generationMode: AgentGenerationMode.IMAGE,
        generationSettings: {
          aspectRatio: '4:5',
          model: 'replicate/image-model',
          outputs: 2,
        },
      });
    });

    expect(chatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        generationMode: 'image',
        generationSettings: {
          aspectRatio: '4:5',
          model: 'replicate/image-model',
          outputs: 2,
        },
      }),
      expect.any(AbortSignal),
    );

    const [payload] = chatStream.mock.calls[0] ?? [];
    expect(payload?.pageContext?.draftInstructions).toBeUndefined();
  });

  it('preserves an explicit model override for streaming sends', async () => {
    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        executionId: 'run-model-override',
        queuedAt: startedAt,
        threadId: 'thread-model-override',
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
        model: 'openai/gpt-5.4',
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Start with explicit model');
    });

    expect(apiService.chatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Start with explicit model',
        model: 'openai/gpt-5.4',
      }),
      expect.any(AbortSignal),
    );
  });

  it('recovers the final assistant message from thread history when the done event is missed', async () => {
    vi.useFakeTimers();

    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        executionId: 'run-2',
        queuedAt: startedAt,
        threadId: 'thread-recover',
      }),
      getMessages: vi.fn().mockResolvedValue([
        {
          content: 'Show me the analytics',
          createdAt: startedAt,
          id: 'server-user-1',
          role: 'user',
          threadId: 'thread-recover',
        },
        {
          content: 'Recovered analytics summary',
          createdAt: '2026-03-09T10:00:10.000Z',
          id: 'server-assistant-1',
          role: 'assistant',
          threadId: 'thread-recover',
        },
      ]),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Show me the analytics');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    const state = useAgentChatStore.getState();

    expect(apiService.getMessages).toHaveBeenCalledWith('thread-recover', {
      limit: 100,
    });
    expect(state.messages.at(-1)?.content).toBe('Recovered analytics summary');
    expect(selectActiveRun(state).status).toBe('completed');
    expect(state.stream.isStreaming).toBe(false);
    expect(state.error).toBeNull();
  });

  it('keeps long-running quiet streams alive before failing recovery', async () => {
    vi.useFakeTimers();

    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        executionId: 'run-3',
        queuedAt: startedAt,
        threadId: 'thread-slow',
      }),
      getMessages: vi
        .fn()
        .mockResolvedValueOnce([
          {
            content: 'How did my content perform this week?',
            createdAt: startedAt,
            id: 'server-user-1',
            role: 'user',
            threadId: 'thread-slow',
          },
        ])
        .mockResolvedValueOnce([
          {
            content: 'How did my content perform this week?',
            createdAt: startedAt,
            id: 'server-user-1',
            role: 'user',
            threadId: 'thread-slow',
          },
          {
            content: 'Recovered after a longer run',
            createdAt: '2026-03-09T10:00:55.000Z',
            id: 'server-assistant-2',
            role: 'assistant',
            threadId: 'thread-slow',
          },
        ]),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('How did my content perform this week?');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    let state = useAgentChatStore.getState();

    expect(selectActiveRun(state).status).toBe('running');
    expect(state.error).toBeNull();
    expect(state.stream.isStreaming).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    state = useAgentChatStore.getState();

    expect(apiService.getMessages).toHaveBeenCalledTimes(2);
    expect(state.messages.at(-1)?.content).toBe('Recovered after a longer run');
    expect(selectActiveRun(state).status).toBe('completed');
    expect(state.error).toBeNull();
  });

  it('keeps a run alive in the background after switching to another thread', async () => {
    const startedAt = '2026-03-09T10:00:00.000Z';
    const apiService = createApiService({
      chatStream: vi.fn().mockResolvedValue({
        executionId: 'run-background',
        queuedAt: startedAt,
        threadId: 'thread-a',
      }),
    });

    const { result } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    await act(async () => {
      await result.current.sendMessage('Start background thread');
    });

    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-b',
      stream: {
        ...state.stream,
        streamingContent: '',
      },
      threads: [
        {
          contextVersion: 1,
          createdAt: startedAt,
          id: 'thread-a',
          status: AgentThreadStatus.ACTIVE,
          title: 'Background thread',
          updatedAt: startedAt,
        },
        {
          contextVersion: 1,
          createdAt: startedAt,
          id: 'thread-b',
          status: AgentThreadStatus.ACTIVE,
          title: 'Visible thread',
          updatedAt: startedAt,
        },
      ],
    }));

    await act(async () => {
      for (const handler of socketHandlers.get('agent:token') ?? []) {
        handler({
          threadId: 'thread-a',
          token: 'Hidden token',
        });
      }

      for (const handler of socketHandlers.get('agent:done') ?? []) {
        handler({
          creditsRemaining: 90,
          fullContent: 'Background completion',
          metadata: {},
          runId: 'run-background',
          startedAt,
          threadId: 'thread-a',
          toolCalls: [],
        });
      }
    });

    const state = useAgentChatStore.getState();
    const backgroundThread = state.threads.find(
      (thread) => thread.id === 'thread-a',
    );

    expect(state.activeThreadId).toBe('thread-b');
    expect(state.stream.streamingContent).toBe('');
    expect(backgroundThread?.lastAssistantPreview).toBe(
      'Background completion',
    );
    expect(backgroundThread?.attentionState).toBe('updated');
    expect(backgroundThread?.runStatus).toBe('completed');
  });

  it('does not rehydrate or refresh threads on the initial socket connect', async () => {
    // Every mount of useSocketManager reports 'connecting' before the shared
    // manager answers 'connected'. Treating that as a reconnect re-fetched the
    // snapshot and refreshed the sidebar on every route change.
    socketConnectionState = 'connecting';
    socketConnected = false;

    useAgentChatStore.setState({
      activeThreadId: 'thread-initial',
      messages: [],
    });

    const getThreads = vi.fn().mockResolvedValue([]);
    const apiService = createApiService({
      getMessages: vi.fn().mockResolvedValue([]),
      getThreadSnapshot: vi.fn().mockResolvedValue(null),
      getThreads,
    });
    const refreshListener = vi.fn();
    window.addEventListener('agent:threads:refresh', refreshListener);

    const { rerender } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    socketConnectionState = 'connected';
    socketConnected = true;
    rerender();

    await act(async () => {
      await Promise.resolve();
    });

    expect(apiService.getThreadSnapshot).not.toHaveBeenCalled();
    expect(getThreads).not.toHaveBeenCalled();
    expect(refreshListener).not.toHaveBeenCalled();
    window.removeEventListener('agent:threads:refresh', refreshListener);
  });

  it('rehydrates the visible thread from snapshot after reconnect', async () => {
    socketConnectionState = 'reconnecting';
    socketConnected = false;

    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-reconnect',
      messages: [],
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-03-09T10:00:00.000Z',
          id: 'thread-reconnect',
          runStatus: 'running',
          status: AgentThreadStatus.ACTIVE,
          title: 'Reconnect thread',
          updatedAt: '2026-03-09T10:00:00.000Z',
        },
      ],
      workEvents: [],
      runsByThread: withRun(state, 'thread-reconnect', {
        runId: 'run-reconnect',
        status: 'running',
      }),
    }));

    const apiService = createApiService({
      getMessages: vi.fn().mockResolvedValue([
        {
          content: 'Reconnect prompt',
          createdAt: '2026-03-09T10:00:00.000Z',
          id: 'user-1',
          role: 'user',
          threadId: 'thread-reconnect',
        },
        {
          content: 'Recovered after reconnect',
          createdAt: '2026-03-09T10:00:08.000Z',
          id: 'assistant-1',
          role: 'assistant',
          threadId: 'thread-reconnect',
        },
      ]),
      getThreadSnapshot: vi.fn().mockResolvedValue({
        activeRun: null,
        lastAssistantMessage: {
          content: 'Recovered after reconnect',
          createdAt: '2026-03-09T10:00:08.000Z',
          messageId: 'assistant-1',
        },
        lastSequence: 2,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: 'thread-reconnect',
        threadStatus: 'active',
        timeline: [],
        title: 'Reconnect thread',
      }),
    });

    const { rerender } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    socketConnectionState = 'connected';
    socketConnected = true;

    rerender();

    await waitFor(() => {
      expect(apiService.getThreadSnapshot).toHaveBeenCalledWith(
        'thread-reconnect',
      );
    });

    const state = useAgentChatStore.getState();
    const thread = state.threads.find((item) => item.id === 'thread-reconnect');

    expect(state.messages.at(-1)?.content).toBe('Recovered after reconnect');
    expect(selectActiveRun(state).status).toBe('idle');
    expect(thread?.lastAssistantPreview).toBe('Recovered after reconnect');
    expect(thread?.runStatus).toBe('idle');
    expect(thread?.attentionState).toBeNull();
  });

  it('rehydrates after reconnect when stream has no pendingUiActions field', async () => {
    socketConnectionState = 'reconnecting';
    socketConnected = false;

    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-legacy-stream',
      messages: [],
      stream: {
        activeToolCalls: [],
        isStreaming: false,
        pendingUiActions: [],
        streamingContent: '',
        streamingReasoning: '',
      },
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-03-09T10:00:00.000Z',
          id: 'thread-legacy-stream',
          runStatus: 'running',
          status: AgentThreadStatus.ACTIVE,
          title: 'Legacy stream',
          updatedAt: '2026-03-09T10:00:00.000Z',
        },
      ],
      workEvents: [],
      runsByThread: withRun(state, 'thread-legacy-stream', {
        runId: 'run-legacy-stream',
        status: 'running',
      }),
    }));
    // Older persisted stream state predates the field.
    Reflect.deleteProperty(
      useAgentChatStore.getState().stream,
      'pendingUiActions',
    );

    const apiService = createApiService({
      getMessages: vi.fn().mockResolvedValue([
        {
          content: 'Recovered legacy stream',
          createdAt: '2026-03-09T10:00:08.000Z',
          id: 'assistant-legacy',
          role: 'assistant',
          threadId: 'thread-legacy-stream',
        },
      ]),
      getThreadSnapshot: vi.fn().mockResolvedValue({
        activeRun: null,
        lastAssistantMessage: {
          content: 'Recovered legacy stream',
          createdAt: '2026-03-09T10:00:08.000Z',
          messageId: 'assistant-legacy',
        },
        lastSequence: 1,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: 'thread-legacy-stream',
        threadStatus: 'active',
        timeline: [],
        title: 'Legacy stream',
      }),
    });

    const { rerender } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    socketConnectionState = 'connected';
    socketConnected = true;
    rerender();

    await waitFor(() => {
      expect(apiService.getThreadSnapshot).toHaveBeenCalledWith(
        'thread-legacy-stream',
      );
    });
  });

  it('does not restore a snapshot over a live local stream on reconnect', async () => {
    socketConnectionState = 'reconnecting';
    socketConnected = false;

    const startedAt = '2026-08-17T10:00:00.000Z';
    const liveMessages = [
      {
        content: 'Generate a cover',
        createdAt: startedAt,
        id: 'user-live',
        role: 'user' as const,
        threadId: 'thread-live',
      },
    ];
    const liveWorkEvents = [
      {
        createdAt: startedAt,
        event: AgentWorkEventType.TOOL_STARTED,
        id: 'work-live',
        label: 'Generating image',
        runId: 'run-live',
        status: AgentWorkEventStatus.RUNNING,
        threadId: 'thread-live',
      },
    ];
    const liveGenerationCard = {
      generationType: 'image' as const,
      id: 'generation-live',
      title: 'Generate image',
      type: 'generation_action_card' as const,
    };

    useAgentChatStore.setState((state) => ({
      activeThreadId: 'thread-live',
      messages: liveMessages,
      stream: {
        activeToolCalls: [],
        isStreaming: true,
        pendingUiActions: [liveGenerationCard],
        streamingContent: 'Working on the cover',
        streamingReasoning: '',
      },
      threads: [
        {
          contextVersion: 1,
          createdAt: startedAt,
          id: 'thread-live',
          runStatus: 'running',
          status: AgentThreadStatus.ACTIVE,
          title: 'Live generate',
          updatedAt: startedAt,
        },
      ],
      workEvents: liveWorkEvents,
      runsByThread: withRun(state, 'thread-live', {
        runId: 'run-live',
        status: 'running',
      }),
    }));

    const apiService = createApiService({
      getMessages: vi.fn().mockResolvedValue([]),
      getThreadSnapshot: vi.fn().mockResolvedValue({
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 0,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: 'thread-live',
        threadStatus: 'active',
        timeline: [],
        title: 'Stale snapshot',
      }),
    });

    const { rerender } = renderHook(() =>
      useAgentChatStream({
        apiService,
      }),
    );

    socketConnectionState = 'connected';
    socketConnected = true;
    rerender();

    await act(async () => {
      await Promise.resolve();
    });

    expect(apiService.getThreadSnapshot).not.toHaveBeenCalled();
    expect(apiService.getMessages).toHaveBeenCalledTimes(1);

    const state = useAgentChatStore.getState();

    expect(state.messages).toEqual(liveMessages);
    expect(state.workEvents).toEqual(liveWorkEvents);
    expect(state.stream.isStreaming).toBe(true);
    expect(state.stream.streamingContent).toBe('Working on the cover');
    expect(state.stream.pendingUiActions).toEqual([liveGenerationCard]);
    expect(selectActiveRun(state).runId).toBe('run-live');
    expect(selectActiveRun(state).status).toBe('running');
  });

  it('reloads the thread list once when the socket reconnects, without a window event (#5636)', async () => {
    socketConnectionState = 'reconnecting';
    socketConnected = false;

    useAgentChatStore.setState({
      activeThreadId: 'thread-reconnect',
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-03-09T10:00:00.000Z',
          id: 'thread-reconnect',
          status: AgentThreadStatus.ACTIVE,
          title: 'Reconnect thread',
          updatedAt: '2026-03-09T10:00:00.000Z',
        },
      ],
    });

    const getThreads = vi.fn().mockResolvedValue([
      {
        contextVersion: 1,
        createdAt: '2026-03-09T10:00:00.000Z',
        id: 'thread-reconnect',
        status: AgentThreadStatus.ACTIVE,
        title: 'Reconnect thread',
        updatedAt: '2026-03-09T10:00:00.000Z',
      },
    ]);
    const refreshListener = vi.fn();
    window.addEventListener('agent:threads:refresh', refreshListener);

    const apiService = createApiService({
      getThreadSnapshot: vi.fn().mockResolvedValue({
        activeRun: null,
        lastAssistantMessage: null,
        lastSequence: 0,
        latestProposedPlan: null,
        latestUiBlocks: null,
        memorySummaryRefs: [],
        pendingApprovals: [],
        pendingInputRequests: [],
        profileSnapshot: null,
        sessionBinding: null,
        source: 'agent',
        threadId: 'thread-reconnect',
        threadStatus: 'active',
        timeline: [],
        title: 'Reconnect thread',
      }),
      getThreads,
    });

    const { rerender } = renderHook(() => {
      const list = useAgentThreadList({
        apiService,
        isActive: true,
      });
      const stream = useAgentChatStream({
        apiService,
      });
      return { list, stream };
    });

    await waitFor(() => {
      expect(getThreads).toHaveBeenCalledTimes(1);
    });

    socketConnectionState = 'connected';
    socketConnected = true;
    rerender();

    await act(async () => {
      await Promise.resolve();
    });

    // Events are not replayed, so the reconnect is what corrects the rows.
    await waitFor(() => expect(getThreads).toHaveBeenCalledTimes(2));
    expect(refreshListener).not.toHaveBeenCalled();
    window.removeEventListener('agent:threads:refresh', refreshListener);
  });
});
