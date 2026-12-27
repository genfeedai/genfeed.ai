import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { selectActiveRun } from '@genfeedai/agent/stores/agent-chat.store.run';
import {
  type DesktopCliAgentTurnHandleRef,
  runDesktopCliAgentTurn,
} from '@genfeedai/agent/utils/desktop-cli-agent-turn.util';
import { writeDesktopWorkspaceFolder } from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type {
  DesktopCliAgentEvent,
  IDesktopCliAgentTurnEvent,
  IDesktopCliAgentTurnRequest,
  IGenfeedDesktopBridge,
} from '@genfeedai/contracts/desktop';
import { beforeEach, describe, expect, it, vi } from 'vitest';

function createBridge(options: { threadId?: string } = {}) {
  let listener: ((event: IDesktopCliAgentTurnEvent) => void) | null = null;
  const requests: IDesktopCliAgentTurnRequest[] = [];
  const cancelTurn = vi.fn().mockResolvedValue(undefined);
  const bridge = {
    agentRuntime: {
      cancelTurn,
      onEvent: vi.fn((callback: (event: IDesktopCliAgentTurnEvent) => void) => {
        listener = callback;
        return () => {
          listener = null;
        };
      }),
      startTurn: vi.fn(async (request: IDesktopCliAgentTurnRequest) => {
        requests.push(request);
        return {
          threadId: options.threadId ?? request.threadId ?? 'thread-new',
          turnId: request.turnId,
        };
      }),
    },
  } as unknown as IGenfeedDesktopBridge;

  const emit = (event: DesktopCliAgentEvent, threadId = 'thread-1') => {
    const turnId = requests.at(-1)?.turnId ?? '';
    listener?.({ event, threadId, turnId });
  };

  return { bridge, cancelTurn, emit, requests };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));
const flushAnimationFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setImmediate(resolve);
    }
  });

describe('runDesktopCliAgentTurn', () => {
  const updateThread = vi.fn();
  const apiService = { updateThread };
  let activeTurnRef: DesktopCliAgentTurnHandleRef;

  beforeEach(() => {
    updateThread.mockReset().mockResolvedValue({});
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    activeTurnRef = { current: null };
  });

  it('sends the model the thread was set to, and none when it was not', async () => {
    const baseThread = {
      brandId: 'brand-1',
      contextVersion: 1,
      createdAt: '2026-09-25T00:00:00.000Z',
      runtimeKey: 'local/claude-cli',
      status: AgentThreadStatus.ACTIVE,
      updatedAt: '2026-09-25T00:00:00.000Z',
    };
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      threads: [
        { ...baseThread, id: 'thread-1', requestedModel: 'opus' },
        { ...baseThread, id: 'thread-2', requestedModel: '' },
      ],
    });
    const first = createBridge();
    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: first.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    useAgentChatStore.setState({ activeThreadId: 'thread-2' });
    const second = createBridge();
    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: second.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(first.requests[0]?.model).toBe('opus');
    expect(second.requests[0]).not.toHaveProperty('model');
  });

  it('creates the conversation with the picks made before it existed', async () => {
    const image = { choiceId: 'hd', modelKey: '' } as const;
    useAgentChatStore.setState({ draftModelChoices: { image } });
    const first = createBridge();
    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: first.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(first.requests[0]?.modelChoices).toEqual({ image });
    const { draftModelChoices, threads } = useAgentChatStore.getState();
    expect(threads[0]).toMatchObject({
      id: 'thread-new',
      modelChoices: { image },
    });
    expect(draftModelChoices).toEqual({});
  });

  it('saves a pick changed while the conversation was being created', async () => {
    const image = { choiceId: 'hd', modelKey: '' } as const;
    const video = { choiceId: 'draft', modelKey: '' } as const;
    useAgentChatStore.setState({ draftModelChoices: { image } });
    const first = createBridge();
    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: first.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    useAgentChatStore.getState().setDraftModelChoices({ image, video });
    await flush();

    expect(first.requests[0]?.modelChoices).toEqual({ image });
    expect(updateThread).toHaveBeenCalledWith('thread-new', {
      modelChoices: { image, video },
    });
    expect(useAgentChatStore.getState().threads[0]?.modelChoices).toEqual({
      image,
      video,
    });
  });

  it('keeps draft picks out of a conversation that already exists', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      draftModelChoices: { image: { choiceId: 'hd', modelKey: '' } },
    });
    const first = createBridge();
    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: first.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(first.requests[0]).not.toHaveProperty('modelChoices');
  });

  it('sends the visible page, without the page controls', async () => {
    useAgentChatStore.setState({
      activeThreadId: null,
      pageContext: {
        creativeApp: { app: 'playground', projects: [] },
        pageControls: [
          {
            actions: ['setValue'],
            kind: 'select',
            label: 'Ratio',
            ref: 'r1',
            state: {},
          },
        ],
        route: '/acme/brand/playground',
        selectedText: 'A quiet harbour at dawn',
        suggestedActions: [],
      } as never,
    });
    const { bridge, requests } = createBridge();

    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Make it cinematic',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(requests[0]?.pageContext).toEqual({
      creativeApp: { app: 'playground', projects: [] },
      route: '/acme/brand/playground',
      selectedText: 'A quiet harbour at dawn',
      timezone: expect.any(String),
    });
  });

  it('sends no page context when the page has none', async () => {
    useAgentChatStore.setState({ activeThreadId: null, pageContext: null });
    const { bridge, requests } = createBridge();

    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(requests[0]).not.toHaveProperty('pageContext');
  });

  it('sends the chosen folder only when workspace access is declared', async () => {
    useAgentChatStore.setState({ activeThreadId: null });
    writeDesktopWorkspaceFolder('/Users/me/Genfeed/Koro');
    try {
      const allowed = createBridge();
      void runDesktopCliAgentTurn({
        activeTurnRef,
        apiService,
        bridge: allowed.bridge,
        supportsWorkspaceFolder: true,
        content: 'Cut the intro',
        runtimeKey: 'local/claude-cli',
      });
      await flush();

      const denied = createBridge();
      void runDesktopCliAgentTurn({
        apiService,
        activeTurnRef: { current: null },
        bridge: denied.bridge,
        supportsWorkspaceFolder: false,
        content: 'Cut the intro',
        runtimeKey: 'local/claude-cli',
      });
      await flush();

      expect(allowed.requests[0]?.workspaceFolder).toBe(
        '/Users/me/Genfeed/Koro',
      );
      expect(denied.requests[0]).not.toHaveProperty('workspaceFolder');
    } finally {
      writeDesktopWorkspaceFolder(null);
    }
  });

  it('sends no folder when none was chosen', async () => {
    useAgentChatStore.setState({ activeThreadId: null });
    const { bridge, requests } = createBridge();

    void runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(requests[0]).not.toHaveProperty('workspaceFolder');
  });

  it('streams a local CLI turn into the transcript with tool calls', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      threads: [
        {
          brandId: 'brand-1',
          contextVersion: 1,
          createdAt: '2026-09-25T00:00:00.000Z',
          id: 'thread-1',
          runtimeKey: 'local/claude-cli',
          status: AgentThreadStatus.ACTIVE,
          updatedAt: '2026-09-25T00:00:00.000Z',
        },
      ],
    });
    const { bridge, emit, requests } = createBridge();

    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Write a post',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(requests[0]).toMatchObject({
      brandId: 'brand-1',
      prompt: 'Write a post',
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-1',
    });
    expect(selectActiveRun(useAgentChatStore.getState()).isGenerating).toBe(
      true,
    );
    expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
      'running',
    );
    expect(activeTurnRef.current?.turnId).toBe(requests[0]?.turnId);

    emit({
      toolCall: {
        argsSummary: '{"brandId":"brand-1"}',
        id: 't1',
        name: 'get_brand_context',
        status: 'running',
      },
      type: 'tool-call-started',
    });
    // While only tools are running, surface progress via workEvents without an empty assistant bubble.
    expect(
      useAgentChatStore
        .getState()
        .messages.find((message) => message.role === 'assistant'),
    ).toBeUndefined();
    expect(useAgentChatStore.getState().workEvents).toEqual([
      expect.objectContaining({
        status: 'running',
        threadId: 'thread-1',
        toolCallId: 't1',
        toolName: 'get_brand_context',
      }),
    ]);

    emit({ text: 'Hello', type: 'text-delta' });
    emit({ text: ' world', type: 'text-delta' });
    await flushAnimationFrame();

    let assistant = useAgentChatStore
      .getState()
      .messages.find((message) => message.role === 'assistant');
    expect(assistant?.content).toBe('Hello world');
    expect(assistant?.metadata?.toolCalls?.[0]).toMatchObject({
      name: 'get_brand_context',
      status: 'running',
    });

    emit({
      isPersisted: true,
      sessionId: 'sess-1',
      text: 'Hello world!',
      toolCalls: [
        {
          argsSummary: '{"brandId":"brand-1"}',
          id: 't1',
          name: 'get_brand_context',
          resultSummary: 'Voice: bold',
          status: 'completed',
        },
      ],
      type: 'completed',
    });
    await done;

    const state = useAgentChatStore.getState();
    assistant = state.messages.find((message) => message.role === 'assistant');
    expect(state.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
    ]);
    expect(assistant?.content).toBe('Hello world!');
    expect(assistant?.metadata?.toolCalls?.[0]).toMatchObject({
      resultSummary: 'Voice: bold',
      status: 'completed',
    });
    expect(state.workEvents).toEqual([
      expect.objectContaining({
        detail: 'Voice: bold',
        status: 'completed',
        toolCallId: 't1',
        toolName: 'get_brand_context',
      }),
    ]);
    expect(selectActiveRun(state).isGenerating).toBe(false);
    expect(selectActiveRun(state).runId).toBeNull();
    expect(selectActiveRun(state).status).toBe('completed');
    expect(state.error).toBeNull();
    expect(activeTurnRef.current).toBeNull();
  });

  it('shows intercepted media before text and retains it on cancellation', async () => {
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const { bridge, emit } = createBridge();
    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Make an image',
      runtimeKey: 'local/claude-cli',
    });
    await flush();
    emit({
      type: 'mcp-outputs',
      mcpOutputs: [
        {
          kind: 'image',
          url: 'https://cdn.test/a.png',
          toolName: 'generate_image',
        },
      ],
    });
    const cards = () =>
      useAgentChatStore.getState().messages.find((m) => m.role === 'assistant')
        ?.metadata?.uiActions;
    expect(cards()).toMatchObject([{ images: ['https://cdn.test/a.png'] }]);
    emit({ type: 'error', code: 'cancelled', message: 'Stopped.' });
    await done;
    expect(cards()).toHaveLength(1);
  });

  it('puts the cards of a local turn on its reply, before and after the text arrives', async () => {
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const { bridge, emit } = createBridge();
    const card = {
      id: 'card-1',
      title: 'Image',
      type: 'ingredient_card',
    } as never;
    const secondCard = {
      id: 'card-2',
      title: 'Post',
      type: 'post_card',
    } as never;

    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Make an image',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    // A card can arrive while the CLI has said nothing yet.
    emit({ type: 'cards', uiActions: [card] });
    const assistantOf = () =>
      useAgentChatStore
        .getState()
        .messages.find((message) => message.role === 'assistant');
    expect(assistantOf()?.metadata?.uiActions).toEqual([card]);

    emit({ type: 'cards', uiActions: [card, secondCard] });
    emit({ text: 'Here you go.', type: 'text-delta' });
    await flushAnimationFrame();
    emit({
      isPersisted: true,
      sessionId: 'sess-1',
      text: 'Here you go.',
      toolCalls: [],
      type: 'completed',
    });
    await done;

    expect(assistantOf()?.content).toBe('Here you go.');
    expect(assistantOf()?.metadata?.uiActions).toEqual([card, secondCard]);
  });

  it('adds no card list to a reply that had no cards', async () => {
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const { bridge, emit } = createBridge();

    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();
    emit({
      isPersisted: true,
      sessionId: null,
      text: 'Hello',
      toolCalls: [],
      type: 'completed',
    });
    await done;

    expect(
      useAgentChatStore
        .getState()
        .messages.find((message) => message.role === 'assistant')?.metadata,
    ).not.toHaveProperty('uiActions');
  });

  it('adopts the thread Desktop created for a new conversation', async () => {
    const { bridge, emit } = createBridge({ threadId: 'thread-created' });

    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Plan my week',
      runtimeKey: 'local/codex-cli',
    });
    await flush();

    const state = useAgentChatStore.getState();
    expect(state.activeThreadId).toBe('thread-created');
    expect(
      state.threads.find((thread) => thread.id === 'thread-created'),
    ).toMatchObject({ runtimeKey: 'local/codex-cli', title: 'Plan my week' });
    expect(state.messages[0]?.threadId).toBe('thread-created');

    emit(
      {
        isPersisted: false,
        persistError: 'HTTP 500',
        sessionId: null,
        text: 'Done',
        toolCalls: [],
        type: 'completed',
      },
      'thread-created',
    );
    await done;

    expect(useAgentChatStore.getState().error).toContain(
      'could not be saved to your Genfeed thread: HTTP 500',
    );
  });

  it('surfaces CLI errors and treats cancellation quietly', async () => {
    useAgentChatStore.setState({ activeThreadId: 'thread-1' });
    const first = createBridge();
    const failing = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: first.bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });
    await flush();
    first.emit({
      code: 'not-authenticated',
      message: 'Claude Code is not signed in. Run `claude auth login`.',
      type: 'error',
    });
    await failing;

    expect(useAgentChatStore.getState().error).toContain('claude auth login');
    expect(selectActiveRun(useAgentChatStore.getState()).isGenerating).toBe(
      false,
    );

    useAgentChatStore.getState().setError(null);
    const second = createBridge();
    const controller = new AbortController();
    const cancelled = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge: second.bridge,
      content: 'Long task',
      options: { signal: controller.signal },
      runtimeKey: 'local/claude-cli',
    });
    await flush();
    controller.abort();
    expect(second.cancelTurn).toHaveBeenCalledWith(second.requests[0]?.turnId);
    second.emit({ code: 'cancelled', message: 'Stopped.', type: 'error' });
    await cancelled;

    expect(useAgentChatStore.getState().error).toBeNull();
    expect(selectActiveRun(useAgentChatStore.getState()).status).toBe(
      'cancelled',
    );
  });

  it('reports bridge failures without the Electron IPC prefix', async () => {
    const { bridge } = createBridge();
    vi.mocked(bridge.agentRuntime.startTurn).mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'desktop:agentRuntime:startTurn': Error: Sign in to Genfeed in Desktop first.",
      ),
    );

    await runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Hi',
      runtimeKey: 'local/claude-cli',
    });

    expect(formatAgentError(useAgentChatStore.getState().error)).toMatchObject({
      summary: 'Sign in to Genfeed in Desktop first.',
      title: 'Message not sent',
    });
  });

  it('gives a message that never started back, and leaves its thread as it was', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-12-26T00:00:00.000Z',
          id: 'thread-1',
          runStatus: 'completed',
          runtimeKey: 'local/antigravity-cli',
          status: AgentThreadStatus.ACTIVE,
          updatedAt: '2026-12-26T00:00:00.000Z',
        },
      ],
    });
    const { bridge } = createBridge();
    vi.mocked(bridge.agentRuntime.startTurn).mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'desktop:agentRuntime:startTurn': Error: Genfeed could not find this conversation.",
      ),
    );

    await runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'who are you?',
      runtimeKey: 'local/antigravity-cli',
    });

    const state = useAgentChatStore.getState();
    expect(formatAgentError(state.error)).toMatchObject({
      summary: 'Genfeed could not find this conversation.',
      title: 'Message not sent',
    });
    expect(state.composerSeed).toMatchObject({ content: 'who are you?' });
    expect(state.messages).toEqual([]);
    expect(state.threads[0]?.runStatus).toBe('completed');
    expect(selectActiveRun(state)).toMatchObject({ isGenerating: false });
    expect(selectActiveRun(state).status).not.toBe('failed');
  });

  it('refuses attachments instead of silently dropping them', async () => {
    const { bridge } = createBridge();

    await runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Look at this',
      options: {
        attachments: [
          {
            id: 'a1',
            name: 'image.png',
            status: 'completed',
            type: 'image/png',
            url: 'https://cdn.example/a.png',
          } as never,
        ],
      },
      runtimeKey: 'local/claude-cli',
    });

    expect(bridge.agentRuntime.startTurn).not.toHaveBeenCalled();
    expect(useAgentChatStore.getState().error).toContain('Attachments');
  });

  it('batches text-delta store updates per animation frame and flushes synchronously on error', async () => {
    const queuedFrames: FrameRequestCallback[] = [];
    const originalRaf = globalThis.requestAnimationFrame;
    const originalCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queuedFrames.push(cb);
      return queuedFrames.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;

    try {
      useAgentChatStore.setState({ activeThreadId: 'thread-1' });
      const { bridge, emit } = createBridge();

      const done = runDesktopCliAgentTurn({
        activeTurnRef,
        apiService,
        bridge,
        content: 'Stream test',
        runtimeKey: 'local/claude-cli',
      });
      await flush();

      emit({ text: 'Chunk 1 ', type: 'text-delta' });
      emit({ text: 'Chunk 2 ', type: 'text-delta' });
      emit({ text: 'Chunk 3', type: 'text-delta' });

      // Buffered until animation frame fires — only one frame scheduled.
      expect(queuedFrames).toHaveLength(1);
      expect(
        useAgentChatStore
          .getState()
          .messages.find((message) => message.role === 'assistant'),
      ).toBeUndefined();

      queuedFrames.shift()?.(16);
      expect(
        useAgentChatStore
          .getState()
          .messages.find((message) => message.role === 'assistant')?.content,
      ).toBe('Chunk 1 Chunk 2 Chunk 3');

      // Trailing text-delta before an error is flushed synchronously without waiting for rAF.
      emit({ text: ' trailing', type: 'text-delta' });
      emit({
        code: 'process-failed',
        message: 'CLI crashed',
        type: 'error',
      });
      await done;

      expect(
        useAgentChatStore
          .getState()
          .messages.find((message) => message.role === 'assistant')?.content,
      ).toBe('Chunk 1 Chunk 2 Chunk 3 trailing');
      expect(useAgentChatStore.getState().error).toBe('CLI crashed');
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      globalThis.cancelAnimationFrame = originalCancelRaf;
    }
  });

  it('tracks startup-phase events and forwards selectedSpecialistRole to startTurn', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'thread-1',
      selectedSpecialistRole: 'visual_thumbnail',
    });
    const { bridge, emit } = createBridge();

    const done = runDesktopCliAgentTurn({
      activeTurnRef,
      apiService,
      bridge,
      content: 'Design 3 thumbnail hooks',
      runtimeKey: 'local/claude-cli',
    });
    await flush();

    expect(bridge.agentRuntime.startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeKey: 'local/claude-cli',
        specialistRole: 'visual_thumbnail',
      }),
    );

    emit({ phase: 'launching', type: 'startup-phase' });
    expect(useAgentChatStore.getState().desktopStartupPhase).toBe('launching');

    emit({ phase: 'ready', type: 'startup-phase' });
    expect(useAgentChatStore.getState().desktopStartupPhase).toBe('ready');

    emit({ text: 'First concept', type: 'text-delta' });
    expect(useAgentChatStore.getState().desktopStartupPhase).toBeNull();

    emit({
      isPersisted: true,
      sessionId: 'sess-1',
      text: 'First concept',
      toolCalls: [],
      type: 'completed',
    });
    await done;
    expect(useAgentChatStore.getState().desktopStartupPhase).toBeNull();
  });
});
