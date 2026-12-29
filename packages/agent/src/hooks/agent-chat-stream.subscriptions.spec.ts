import type { BufferedThreadEvent } from '@genfeedai/agent/hooks/agent-chat-stream.types';
import {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  LIBRARY_ASSETS_REFRESH_EVENT,
  PUBLISHING_CONTENT_REFRESH_EVENT,
} from '@genfeedai/contracts/constants';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StreamSubscriptionDeps } from './agent-chat-stream.subscriptions';
import { attachAgentStreamSubscriptions } from './agent-chat-stream.subscriptions';

type Handler = (payload: unknown) => void;

function makeDeps(overrides: Partial<StreamSubscriptionDeps> = {}): {
  deps: StreamSubscriptionDeps;
  emit: (event: string, payload: unknown) => void;
  handlers: Map<string, Handler[]>;
} {
  const handlers = new Map<string, Handler[]>();

  const deps: StreamSubscriptionDeps = {
    acceptThreadEventSequence: vi.fn(() => true),
    activeStreamRunIdRef: { current: null },
    activeStreamThreadRef: { current: 'thread-1' },
    addActiveToolCall: vi.fn(),
    addPendingUiActions: vi.fn(),
    applySourceActionUpdate: vi.fn(() => true),
    settleUiActionRun: vi.fn(),
    addWorkEvent: vi.fn(),
    appendStreamToken: vi.fn(),
    bufferedEventsRef: { current: [] as BufferedThreadEvent[] },
    isUiActionSourceOwner: vi.fn(() => true),
    cleanupSubscriptions: vi.fn(),
    clearCompletionWatchdog: vi.fn(),
    clearPendingInputRequest: vi.fn(),
    resolvePendingInputRequest: vi.fn(() => true),
    finalizeStream: vi.fn(),
    isAwaitingRunId: () => false,
    isThreadVisible: vi.fn(() => true),
    markThreadRunning: vi.fn(),
    pendingCompletionRef: { current: null },
    reloadLiveText: vi.fn(),
    resetStreamState: vi.fn(),
    setActiveRun: vi.fn(),
    setActiveRunStatus: vi.fn(),
    setCreditsRemaining: vi.fn(),
    setError: vi.fn(),
    setPendingInputRequest: vi.fn(),
    setRunStartedAt: vi.fn(),
    setStreamingReasoning: vi.fn(),
    syncStreamText: vi.fn(() => true),
    subscribe: <T>(event: string, handler: (payload: T) => void) => {
      const wrapped = handler as Handler;
      handlers.set(event, [...(handlers.get(event) ?? []), wrapped]);
      return () => {
        handlers.set(
          event,
          (handlers.get(event) ?? []).filter((item) => item !== wrapped),
        );
      };
    },
    touchCompletionWatchdog: vi.fn(),
    transitionPhase: vi.fn(),
    updateActiveToolCall: vi.fn(),
    updateThreadSummary: vi.fn(),
    ...overrides,
  };

  return {
    deps,
    emit: (event, payload) => {
      for (const handler of handlers.get(event) ?? []) {
        handler(payload);
      }
    },
    handlers,
  };
}

describe('attachAgentStreamSubscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers listeners and returns matching unsubscribers', () => {
    const { deps, handlers } = makeDeps();

    const unsubscribers = attachAgentStreamSubscriptions(deps);

    expect(unsubscribers.length).toBeGreaterThanOrEqual(10);
    expect([...handlers.keys()]).toEqual(
      expect.arrayContaining([
        'agent:stream_start',
        'agent:token',
        'agent:done',
        'agent:error',
        'agent:input_request',
        'agent:input_resolved',
      ]),
    );

    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
    for (const registered of handlers.values()) {
      expect(registered).toHaveLength(0);
    }
  });

  it('reloads Publishing when a run completed a post tool, ui-action runs included', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);
    const onRefresh = vi.fn();
    window.addEventListener(PUBLISHING_CONTENT_REFRESH_EVENT, onRefresh);

    const done = {
      creditsRemaining: 40,
      creditsUsed: 0,
      fullContent: 'Scheduled.',
      metadata: {},
      threadId: 'thread-1',
      toolCalls: [
        {
          creditsUsed: 0,
          durationMs: 40,
          status: 'completed',
          toolName: 'schedule_post',
        },
      ],
      userId: 'user-1',
    };
    emit('agent:done', { ...done, runId: 'exec-turn', sequence: 4 });
    emit('agent:done', {
      ...done,
      runId: 'exec-card',
      sequence: 5,
      uiAction: { action: 'confirm_publish', sourceId: 'card-1' },
    });
    // The same run's done arriving twice reloads once.
    emit('agent:done', { ...done, runId: 'exec-card', sequence: 5 });

    window.removeEventListener(PUBLISHING_CONTENT_REFRESH_EVENT, onRefresh);
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it('reloads the Library when star_asset completes, even if the run then fails', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);
    const onRefresh = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, onRefresh);

    const toolComplete = {
      creditsUsed: 0,
      durationMs: 30,
      runId: 'run-1',
      status: 'completed',
      threadId: 'thread-1',
      timestamp: '2026-11-23T10:00:00.000Z',
      toolCallId: 'call-1',
      userId: 'user-1',
    };
    emit('agent:tool_complete', { ...toolComplete, toolName: 'get_assets' });
    expect(onRefresh).not.toHaveBeenCalled();

    emit('agent:tool_complete', { ...toolComplete, toolName: 'star_asset' });
    expect(onRefresh).toHaveBeenCalledTimes(1);

    // The model turn after the tool fails: no done, only an error.
    emit('agent:error', {
      error: 'Http Exception',
      runId: 'run-1',
      threadId: 'thread-1',
      timestamp: '2026-11-23T10:00:01.000Z',
      userId: 'user-1',
    });
    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, onRefresh);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('does not reload the Library for a star_asset that failed, and not twice when done follows', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);
    const onRefresh = vi.fn();
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, onRefresh);

    const toolComplete = {
      creditsUsed: 0,
      durationMs: 30,
      runId: 'run-2',
      threadId: 'thread-1',
      timestamp: '2026-11-23T10:00:00.000Z',
      toolName: 'star_asset',
      userId: 'user-1',
    };
    emit('agent:tool_complete', {
      ...toolComplete,
      status: 'failed',
      toolCallId: 'call-1',
    });
    expect(onRefresh).not.toHaveBeenCalled();

    emit('agent:tool_complete', {
      ...toolComplete,
      status: 'completed',
      toolCallId: 'call-2',
    });
    emit('agent:done', {
      creditsRemaining: 40,
      creditsUsed: 0,
      fullContent: 'Starred.',
      metadata: {},
      runId: 'run-2',
      sequence: 2,
      threadId: 'thread-1',
      timestamp: '2026-11-23T10:00:02.000Z',
      toolCalls: [
        {
          creditsUsed: 0,
          durationMs: 30,
          status: 'completed',
          toolName: 'star_asset',
        },
      ],
      userId: 'user-1',
    });

    window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, onRefresh);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('settles a ui-action run from its done: source card in place, thread scope moved', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);
    const resolved = {
      data: { decision: 'approved' },
      id: 'proposal-1',
      title: 'Generate image',
      type: 'generation_action_card',
    };

    emit('agent:done', {
      brandId: 'brand-created-1',
      contextVersion: 2,
      creditsRemaining: 40,
      creditsUsed: 2,
      fullContent: 'Brand created.',
      metadata: { uiActions: [resolved] },
      runId: 'exec-1',
      sequence: 9,
      threadId: 'thread-1',
      toolCalls: [],
      uiAction: { action: 'confirm_generate_media', sourceId: 'proposal-1' },
      userId: 'user-1',
    });

    expect(deps.acceptThreadEventSequence).toHaveBeenCalledWith('thread-1', 9);
    expect(deps.settleUiActionRun).toHaveBeenCalledWith('thread-1', 'exec-1', {
      sequence: 9,
      status: 'completed',
    });
    expect(deps.applySourceActionUpdate).toHaveBeenCalledWith(
      'proposal-1',
      resolved,
    );
    expect(deps.finalizeStream).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ uiActions: [] }),
      }),
    );
    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({
        brandId: 'brand-created-1',
        contextVersion: 2,
      }),
    );
  });

  it('keeps the resolved source card in the reply when the source is not loaded', () => {
    const { deps, emit } = makeDeps({
      applySourceActionUpdate: vi.fn(() => false),
    });
    attachAgentStreamSubscriptions(deps);
    const resolved = {
      data: { decision: 'approved' },
      id: 'composer-source-1',
      title: 'Generate image',
      type: 'generation_action_card',
    };

    emit('agent:done', {
      creditsRemaining: 40,
      creditsUsed: 2,
      fullContent: 'Image generated.',
      metadata: { uiActions: [resolved] },
      runId: 'exec-1',
      sequence: 9,
      threadId: 'thread-1',
      toolCalls: [],
      uiAction: {
        action: 'confirm_generate_media',
        sourceId: 'composer-source-1',
      },
      userId: 'user-1',
    });

    expect(deps.finalizeStream).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ uiActions: [resolved] }),
      }),
    );
  });

  it('fails a run whose result reports a structured failure, keeping its reply', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:done', {
      creditsRemaining: 40,
      creditsUsed: 0,
      error: 'Provider unavailable',
      fullContent: 'Approved action failed: Provider unavailable',
      metadata: {},
      runId: 'exec-1',
      runStatus: 'failed',
      sequence: 9,
      threadId: 'thread-1',
      toolCalls: [],
      uiAction: { action: 'confirm_mutation', sourceId: 'card-1' },
      userId: 'user-1',
    });

    expect(deps.settleUiActionRun).toHaveBeenCalledWith('thread-1', 'exec-1', {
      error: 'Provider unavailable',
      sequence: 9,
      status: 'failed',
    });
    expect(deps.finalizeStream).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Approved action failed: Provider unavailable',
      }),
    );
    expect(deps.setActiveRun).toHaveBeenCalledWith('exec-1', {
      startedAt: null,
      status: 'failed',
    });
    expect(deps.setError).toHaveBeenCalledWith('Provider unavailable');
    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ runStatus: 'failed' }),
    );
  });

  it('drops a settlement the thread already reflects by sequence', () => {
    const { deps, emit } = makeDeps({
      acceptThreadEventSequence: vi.fn(() => false),
    });
    attachAgentStreamSubscriptions(deps);

    emit('agent:done', {
      creditsRemaining: 40,
      creditsUsed: 0,
      fullContent: 'Stale reply.',
      metadata: { proposedPlan: { id: 'plan-old' } },
      runId: 'exec-1',
      sequence: 3,
      threadId: 'thread-1',
      toolCalls: [],
      userId: 'user-1',
    });

    expect(deps.finalizeStream).not.toHaveBeenCalled();
    expect(deps.setActiveRun).not.toHaveBeenCalled();
    expect(deps.cleanupSubscriptions).toHaveBeenCalled();
    expect(deps.settleUiActionRun).toHaveBeenCalledWith('thread-1', 'exec-1', {
      sequence: 3,
      status: 'completed',
    });
  });

  it('records a stale run’s outcome without touching a source it no longer owns', () => {
    const { deps, emit } = makeDeps({
      isUiActionSourceOwner: vi.fn(() => false),
    });
    attachAgentStreamSubscriptions(deps);

    emit('agent:done', {
      creditsRemaining: 40,
      creditsUsed: 0,
      fullContent: 'Older result.',
      metadata: {
        runId: 'exec-1',
        uiActions: [
          { id: 'source-1', title: 'Older', type: 'mutation_approval_card' },
        ],
      },
      runId: 'exec-1',
      sequence: 3,
      threadId: 'thread-1',
      toolCalls: [],
      uiAction: { action: 'confirm_mutation', sourceId: 'source-1' },
      userId: 'user-1',
    });

    expect(deps.settleUiActionRun).toHaveBeenCalledWith('thread-1', 'exec-1', {
      sequence: 3,
      status: 'completed',
    });
    expect(deps.isUiActionSourceOwner).toHaveBeenCalledWith('thread-1', {
      runId: 'exec-1',
      sequence: 3,
      sourceId: 'source-1',
    });
    expect(deps.applySourceActionUpdate).not.toHaveBeenCalled();
    expect(deps.finalizeStream).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'Older result.',
        metadata: expect.objectContaining({ uiActions: [] }),
      }),
    );
  });

  it('buffers events while no stream thread is active', () => {
    const { deps, emit } = makeDeps({
      activeStreamThreadRef: { current: null },
    });
    attachAgentStreamSubscriptions(deps);

    emit('agent:token', { threadId: 'thread-1', token: 'hi' });

    expect(deps.appendStreamToken).not.toHaveBeenCalled();
    expect(deps.bufferedEventsRef.current).toHaveLength(1);
    expect(deps.bufferedEventsRef.current[0]?.threadId).toBe('thread-1');
  });

  it('buffers events while the send waits for its run id', () => {
    const { deps, emit } = makeDeps({
      isAwaitingRunId: () => true,
    });
    attachAgentStreamSubscriptions(deps);

    emit('agent:token', { runId: 'run-2', threadId: 'thread-1', token: 'hi' });

    expect(deps.appendStreamToken).not.toHaveBeenCalled();
    expect(deps.bufferedEventsRef.current).toEqual([
      expect.objectContaining({ runId: 'run-2', threadId: 'thread-1' }),
    ]);
  });

  it('drops events from a run other than the tracked one', () => {
    const { deps, emit } = makeDeps({
      activeStreamRunIdRef: { current: 'run-2' },
    });
    attachAgentStreamSubscriptions(deps);

    emit('agent:stream_start', {
      runId: 'run-1',
      startedAt: '2026-09-23T15:06:00.000Z',
      threadId: 'thread-1',
    });
    emit('agent:token', { runId: 'run-1', threadId: 'thread-1', token: 'x' });
    emit('agent:done', {
      creditsRemaining: 1,
      fullContent: 'stale reply',
      runId: 'run-1',
      threadId: 'thread-1',
      toolCalls: [],
    });

    expect(deps.markThreadRunning).not.toHaveBeenCalled();
    expect(deps.setActiveRun).not.toHaveBeenCalled();
    expect(deps.appendStreamToken).not.toHaveBeenCalled();
    expect(deps.finalizeStream).not.toHaveBeenCalled();
    expect(deps.cleanupSubscriptions).not.toHaveBeenCalled();

    emit('agent:token', { runId: 'run-2', threadId: 'thread-1', token: 'y' });

    expect(deps.appendStreamToken).toHaveBeenCalledWith('y');
  });

  it('drops events for other threads', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:token', { threadId: 'thread-9', token: 'hi' });

    expect(deps.appendStreamToken).not.toHaveBeenCalled();
    expect(deps.bufferedEventsRef.current).toHaveLength(0);
  });

  it('stream_start marks the thread running and sets the active run when visible', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:stream_start', {
      runId: 'run-1',
      startedAt: '2026-03-26T10:00:00.000Z',
      threadId: 'thread-1',
    });

    expect(deps.markThreadRunning).toHaveBeenCalledWith('thread-1', {
      lastActivityAt: '2026-03-26T10:00:00.000Z',
    });
    expect(deps.setActiveRun).toHaveBeenCalledWith('run-1', {
      startedAt: '2026-03-26T10:00:00.000Z',
      status: 'running',
    });
    expect(deps.setRunStartedAt).toHaveBeenCalledWith(
      '2026-03-26T10:00:00.000Z',
    );
  });

  it('stream_start skips run state for hidden threads', () => {
    const { deps, emit } = makeDeps({ isThreadVisible: vi.fn(() => false) });
    attachAgentStreamSubscriptions(deps);

    emit('agent:stream_start', {
      runId: 'run-1',
      startedAt: '2026-03-26T10:00:00.000Z',
      threadId: 'thread-1',
    });

    expect(deps.setActiveRun).not.toHaveBeenCalled();
    expect(deps.setRunStartedAt).not.toHaveBeenCalled();
  });

  it('token and reasoning events stream into the visible thread', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:token', { threadId: 'thread-1', token: 'Hello' });
    emit('agent:reasoning', { content: 'Thinking', threadId: 'thread-1' });

    expect(deps.appendStreamToken).toHaveBeenCalledWith('Hello');
    expect(deps.setStreamingReasoning).toHaveBeenCalledWith('Thinking');
  });

  it('tool_start adds an active tool call', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:tool_start', {
      label: 'Generate image',
      parameters: { prompt: 'cat' },
      phase: 'render',
      progress: 5,
      startedAt: '2026-03-26T10:00:00.000Z',
      threadId: 'thread-1',
      toolCallId: 'call-1',
      toolName: 'generate',
    });

    expect(deps.addActiveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'call-1',
        name: 'generate',
        status: 'running',
      }),
    );
  });

  it('tool_complete updates the call and forwards ui actions', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:tool_complete', {
      status: 'completed',
      threadId: 'thread-1',
      toolCallId: 'call-1',
      uiActions: [{ id: 'ui-1', type: 'completion_summary_card' }],
    });

    expect(deps.updateActiveToolCall).toHaveBeenCalledWith(
      'call-1',
      expect.objectContaining({ status: 'completed' }),
    );
    expect(deps.addPendingUiActions).toHaveBeenCalledWith([
      { id: 'ui-1', type: 'completion_summary_card' },
    ]);
  });

  it('done finalizes the stream and cleans up', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:done', {
      creditsRemaining: 88,
      fullContent: 'All set.',
      metadata: {
        uiActions: [
          {
            id: 'gen-1',
            images: ['https://cdn.test/portrait.png'],
            title: 'Portraits',
            type: 'content_preview_card',
          },
        ],
      },
      runId: 'run-1',
      startedAt: '2026-03-26T10:00:00.000Z',
      threadId: 'thread-1',
      toolCalls: [],
    });

    expect(deps.clearCompletionWatchdog).toHaveBeenCalled();
    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({
        attentionState: null,
        lastAssistantPreview: 'All set.',
        lastGeneratedAssetUrl: 'https://cdn.test/portrait.png',
        runStatus: 'completed',
      }),
    );
    expect(deps.finalizeStream).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'All set.', role: 'assistant' }),
    );
    expect(deps.setError).toHaveBeenCalledWith(null);
    expect(deps.setCreditsRemaining).toHaveBeenCalledWith(88);
    expect(deps.clearPendingInputRequest).toHaveBeenCalled();
    expect(deps.cleanupSubscriptions).toHaveBeenCalled();
  });

  it('done marks hidden threads updated without touching stream state', () => {
    const { deps, emit } = makeDeps({ isThreadVisible: vi.fn(() => false) });
    attachAgentStreamSubscriptions(deps);

    emit('agent:done', {
      creditsRemaining: 88,
      fullContent: 'Hidden result',
      metadata: {},
      threadId: 'thread-1',
      toolCalls: [],
    });

    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ attentionState: 'updated' }),
    );
    expect(deps.finalizeStream).not.toHaveBeenCalled();
  });

  it('error events fail the run and reset stream state', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:error', { error: 'Provider exploded', threadId: 'thread-1' });

    expect(deps.setError).toHaveBeenCalledWith('Provider exploded');
    expect(deps.setActiveRunStatus).toHaveBeenCalledWith('failed');
    expect(deps.resetStreamState).toHaveBeenCalled();
    expect(deps.cleanupSubscriptions).toHaveBeenCalled();
  });

  it('cancellation errors map to the cancelled status', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:error', {
      error: 'Agent run cancelled',
      threadId: 'thread-1',
    });

    expect(deps.setActiveRunStatus).toHaveBeenCalledWith('cancelled');
    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ runStatus: 'cancelled' }),
    );
  });

  it('a stopped run clears the error instead of reporting a failure', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:error', {
      error: 'Agent run cancelled',
      threadId: 'thread-1',
    });

    expect(deps.setError).toHaveBeenCalledWith(null);
    expect(deps.setError).not.toHaveBeenCalledWith('Agent run cancelled');
  });

  it('work events collapse onto a stable id', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:work_event', {
      event: AgentWorkEventType.TOOL_STARTED,
      label: 'generate',
      status: AgentWorkEventStatus.RUNNING,
      threadId: 'thread-1',
      timestamp: '2026-03-26T10:00:00.000Z',
      toolCallId: 'call-1',
      toolName: 'generate',
    });
    emit('agent:work_event', {
      event: AgentWorkEventType.STARTED,
      label: 'Working',
      status: AgentWorkEventStatus.RUNNING,
      threadId: 'thread-1',
      timestamp: '2026-03-26T10:00:01.000Z',
    });

    expect(deps.addWorkEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'call-1' }),
    );
    expect(deps.addWorkEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        id: `${AgentWorkEventType.STARTED}-2026-03-26T10:00:01.000Z`,
      }),
    );
  });

  it('input requests set the pending request and a pending work event', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:input_request', {
      allowFreeText: false,
      isMultiSelect: true,
      maxSelections: 2,
      inputRequestId: 'req-1',
      options: [],
      prompt: 'Pick a direction',
      threadId: 'thread-1',
      timestamp: '2026-03-26T10:00:00.000Z',
      title: 'Choose',
    });

    expect(deps.updateThreadSummary).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({
        attentionState: 'needs-input',
        runStatus: 'waiting_input',
      }),
    );
    expect(deps.setActiveRunStatus).toHaveBeenCalledWith('awaiting_input');
    expect(deps.setPendingInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        inputRequestId: 'req-1',
        title: 'Choose',
        allowFreeText: false,
        isMultiSelect: true,
        maxSelections: 2,
      }),
    );
    expect(deps.addWorkEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: AgentWorkEventType.INPUT_REQUESTED,
        id: 'input-request-req-1',
        status: AgentWorkEventStatus.PENDING,
      }),
    );
  });

  it('input_resolved clears the request and records submission', () => {
    const { deps, emit } = makeDeps();
    attachAgentStreamSubscriptions(deps);

    emit('agent:input_resolved', {
      answer: 'Option A',
      inputRequestId: 'req-1',
      threadId: 'thread-1',
      timestamp: '2026-03-26T10:00:05.000Z',
    });

    expect(deps.resolvePendingInputRequest).toHaveBeenCalledWith(
      'thread-1',
      'req-1',
      '2026-03-26T10:00:05.000Z',
    );
    expect(deps.markThreadRunning).not.toHaveBeenCalled();
    expect(deps.clearPendingInputRequest).not.toHaveBeenCalled();
    expect(deps.addWorkEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: AgentWorkEventType.INPUT_SUBMITTED,
        id: 'input-resolved-req-1',
        status: AgentWorkEventStatus.COMPLETED,
      }),
    );
  });
});

it('does not announce or mutate status for a stale input resolution', () => {
  const { deps, emit } = makeDeps({
    resolvePendingInputRequest: vi.fn(() => false),
  });
  attachAgentStreamSubscriptions(deps);
  emit('agent:input_resolved', {
    answer: 'Old answer',
    inputRequestId: 'old-ask',
    threadId: 'thread-1',
    timestamp: '2026-09-08T12:00:00Z',
  });
  expect(deps.resolvePendingInputRequest).toHaveBeenCalled();
  expect(deps.addWorkEvent).not.toHaveBeenCalled();
  expect(deps.markThreadRunning).not.toHaveBeenCalled();
  expect(deps.clearPendingInputRequest).not.toHaveBeenCalled();
  expect(deps.setActiveRunStatus).not.toHaveBeenCalled();
});

it('forwards batched questions and dismissible flag from live input_request events', () => {
  const { deps, emit } = makeDeps();
  attachAgentStreamSubscriptions(deps);

  emit('agent:input_request', {
    allowFreeText: true,
    dismissible: true,
    inputRequestId: 'batch-1',
    options: [{ id: '9:16', label: '9:16' }],
    prompt: 'Which aspect ratio?',
    questions: [
      {
        header: 'Aspect ratio',
        id: 'aspect',
        options: [{ id: '9:16', label: '9:16' }],
        prompt: 'Which aspect ratio?',
      },
      {
        header: 'Duration',
        id: 'duration',
        options: [{ id: '6s', label: '6s' }],
        prompt: 'How long?',
      },
    ],
    runId: 'run-1',
    threadId: 'thread-1',
    timestamp: '2026-12-08T10:00:00Z',
    title: 'Video setup',
    userId: 'user-1',
  });

  expect(deps.setPendingInputRequest).toHaveBeenCalledWith(
    expect.objectContaining({
      dismissible: true,
      inputRequestId: 'batch-1',
      questions: [
        expect.objectContaining({ id: 'aspect' }),
        expect.objectContaining({ id: 'duration' }),
      ],
    }),
  );
});
