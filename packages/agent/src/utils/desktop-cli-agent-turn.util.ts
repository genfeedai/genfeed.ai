import type { SendStreamMessageOptions } from '@genfeedai/agent/hooks/agent-chat-stream.types';
import {
  type AgentChatMessage,
  type AgentToolCall,
  type AgentUiAction,
  type AgentWorkEvent,
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { selectActiveRun } from '@genfeedai/agent/stores/agent-chat.store.run';
import type { AgentPageContextState } from '@genfeedai/agent/utils/agent-page-context.util';
import { readDesktopWorkspaceFolder } from '@genfeedai/agent/utils/desktop-workspace-folder.util';
import {
  type DraftModelChoicesSaver,
  takeDraftModelChoices,
} from '@genfeedai/agent/utils/draft-model-choices.util';
import {
  removeUnsentMessage,
  returnToComposer,
} from '@genfeedai/agent/utils/return-unsent-message.util';
import { syncAgentThreadFromTurn } from '@genfeedai/agent/utils/sync-agent-thread-from-turn';
import {
  type AgentExternalRuntimeKey,
  buildAgentLocalRunId,
} from '@genfeedai/contracts/constants';
import type {
  DesktopCliAgentEvent,
  IDesktopCliAgentMcpOutput,
  IDesktopCliAgentPageContext,
  IDesktopCliAgentToolCall,
  IGenfeedDesktopBridge,
} from '@genfeedai/contracts/desktop';
import { getBrowserTimezone } from '@genfeedai/helpers/formatting/timezone/timezone.helper';

const ELECTRON_INVOKE_ERROR_PREFIX =
  /^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/;

/** The running local turn, tied to the run and thread it belongs to. */
export interface DesktopCliAgentTurnHandle {
  bridge: IGenfeedDesktopBridge;
  runId: string;
  /** Null until Genfeed creates the thread for a new conversation. */
  threadId: string | null;
  turnId: string;
}

export interface DesktopCliAgentTurnHandleRef {
  current: DesktopCliAgentTurnHandle | null;
}

const activeTurnsByRunId = new Map<string, DesktopCliAgentTurnHandle>();

/** How long the server may still echo a turn after this window saw it end. */
const OWN_TURN_ECHO_MS = 10_000;
const ownTurnEndedAt = new Map<string, number>();

/** This window runs a local turn in the thread and shows it by itself. */
export function isDesktopCliTurnRunningHere(threadId: string): boolean {
  return [...activeTurnsByRunId.values()].some(
    (turn) => turn.threadId === threadId,
  );
}

/** Live events of the thread are, or may still be, of this window's own turn. */
export function isEchoOfDesktopCliTurn(threadId: string): boolean {
  const endedAt = ownTurnEndedAt.get(threadId);
  if (endedAt !== undefined && Date.now() - endedAt >= OWN_TURN_ECHO_MS) {
    ownTurnEndedAt.delete(threadId);
  }
  return ownTurnEndedAt.has(threadId) || isDesktopCliTurnRunningHere(threadId);
}

/**
 * Cancels an active Desktop local turn by its chat store `runId`, even when
 * the turn was started from another component (such as `?prompt=` bootstrap
 * before navigating to `/agent/[id]`).
 */
export function cancelDesktopCliAgentTurnForRun(
  runId: string | null | undefined,
): boolean {
  if (!runId) {
    return false;
  }
  const activeTurn = activeTurnsByRunId.get(runId);
  if (!activeTurn) {
    return false;
  }
  void activeTurn.bridge.agentRuntime
    .cancelTurn(activeTurn.turnId)
    .catch(() => undefined);
  return true;
}

function createTurnId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  );
}

function readErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : 'The local agent could not start.';
  return message.replace(ELECTRON_INVOKE_ERROR_PREFIX, '');
}

/** Renders a CLI tool call with the same shape hosted turns use. */
export function toAgentToolCall(
  toolCall: IDesktopCliAgentToolCall,
): AgentToolCall {
  return {
    arguments: toolCall.argsSummary ? { summary: toolCall.argsSummary } : {},
    ...(toolCall.argsSummary ? { detail: toolCall.argsSummary } : {}),
    ...(toolCall.error ? { error: toolCall.error } : {}),
    id: toolCall.id,
    name: toolCall.name,
    ...(toolCall.resultSummary
      ? { resultSummary: toolCall.resultSummary }
      : {}),
    status: toolCall.status,
  };
}

/**
 * The part of the visible page a local CLI turn can use, for the turn
 * request. Page controls and record references stay out: they answer to
 * change cards and tools the hosted agent owns. Desktop main clamps it again.
 */
export function toDesktopCliPageContext(
  pageContext: AgentPageContextState | null | undefined,
  timezone: string = getBrowserTimezone(),
): IDesktopCliAgentPageContext | undefined {
  if (!pageContext) {
    return undefined;
  }

  const context: IDesktopCliAgentPageContext = {
    ...(pageContext.contentFormat
      ? { contentFormat: pageContext.contentFormat }
      : {}),
    ...(pageContext.creativeApp
      ? { creativeApp: pageContext.creativeApp }
      : {}),
    ...(pageContext.draftBody ? { draftBody: pageContext.draftBody } : {}),
    ...(pageContext.draftInstructions
      ? { draftInstructions: pageContext.draftInstructions }
      : {}),
    ...(pageContext.draftSummary
      ? { draftSummary: pageContext.draftSummary }
      : {}),
    ...(pageContext.draftTitle ? { draftTitle: pageContext.draftTitle } : {}),
    ...(pageContext.draftType ? { draftType: pageContext.draftType } : {}),
    ...(pageContext.route ? { route: pageContext.route } : {}),
    ...(pageContext.selectedText
      ? { selectedText: pageContext.selectedText }
      : {}),
  };

  return Object.keys(context).length > 0
    ? { ...context, ...(timezone ? { timezone } : {}) }
    : undefined;
}

/**
 * Runs one agent turn on the user's local Claude Code / Codex CLI through the
 * Genfeed Desktop bridge and projects the normalized events into the chat
 * store, so the standard message and tool-call UI renders them. Desktop main
 * saves the finished turn to the Genfeed thread (never billed in credits).
 */
function buildUiActionsFromMcpOutputs(
  turnId: string,
  mcpOutputs: readonly IDesktopCliAgentMcpOutput[] | undefined,
): AgentUiAction[] {
  if (!mcpOutputs || mcpOutputs.length === 0) {
    return [];
  }

  return mcpOutputs.map((output, index) => ({
    ...(output.assetId ? { assetId: output.assetId } : {}),
    ...(output.kind === 'audio' && output.url ? { audio: [output.url] } : {}),
    ...(output.threadSegments && output.threadSegments.length > 1
      ? { contentFormat: 'thread' as const }
      : {}),
    id: `acp-mcp-output:${turnId}:${index}`,
    ...(output.kind === 'image' && output.url ? { images: [output.url] } : {}),
    ...(output.platform ? { platform: output.platform } : {}),
    ...(output.textContent ? { textContent: output.textContent } : {}),
    title: output.title ?? output.toolName,
    ...(output.threadSegments ? { tweets: output.threadSegments } : {}),
    type: 'content_preview_card' as const,
    ...(output.kind === 'video' && output.url ? { videos: [output.url] } : {}),
  }));
}

export function runDesktopCliAgentTurn(params: {
  supportsWorkspaceFolder?: boolean;
  activeTurnRef: DesktopCliAgentTurnHandleRef;
  apiService: DraftModelChoicesSaver;
  bridge: IGenfeedDesktopBridge;
  content: string;
  options?: SendStreamMessageOptions;
  runtimeKey: AgentExternalRuntimeKey;
}): Promise<void> {
  const { activeTurnRef, apiService, bridge, content, options, runtimeKey } =
    params;
  const store = useAgentChatStore;

  if (options?.signal?.aborted) {
    return Promise.resolve();
  }

  if (options?.attachments?.length || options?.artifactReferences?.length) {
    store
      .getState()
      .setError(
        'Attachments are not sent to local CLI runtimes yet. Switch the runtime to Genfeed to include them.',
      );
    return Promise.resolve();
  }

  if (options?.forceNewThread) {
    store.getState().setActiveThread(null);
    store.getState().resetActiveConversationState();
  }

  const initialState = store.getState();
  const threadId = initialState.activeThreadId;
  const draft = takeDraftModelChoices(apiService, threadId);
  const thread = initialState.threads.find((item) => item.id === threadId);
  const brandId = options?.brandId ?? thread?.brandId ?? null;
  const requestedModel =
    thread?.requestedModel?.trim() ||
    (!threadId ? initialState.draftRequestedModel?.trim() : '') ||
    null;
  const pageContext = toDesktopCliPageContext(initialState.pageContext);
  const workspaceFolder = params.supportsWorkspaceFolder
    ? readDesktopWorkspaceFolder()
    : null;
  const turnId = createTurnId();
  const runId = buildAgentLocalRunId(turnId);
  const startedAt = new Date().toISOString();
  const userMessageId = `user-${turnId}`;
  const assistantMessageId = `desktop-cli-${turnId}`;
  let visibleThreadId: string | null = threadId;
  let text = '';
  let model: string | undefined;
  // The cards the server kept for the tools of this turn, plus any ACP MCP outputs.
  let uiActions: AgentUiAction[] = [];
  let mcpUiActions: AgentUiAction[] = [];
  const toolCalls = new Map<string, AgentToolCall>();

  initialState.addMessage({
    content,
    createdAt: startedAt,
    id: userMessageId,
    role: 'user',
    threadId: threadId ?? '',
  });
  initialState.setError(null);
  initialState.setIsGenerating(true);
  initialState.setActiveRun(runId, { startedAt, status: 'running' });
  const localTurn: DesktopCliAgentTurnHandle = {
    bridge,
    runId,
    threadId,
    turnId,
  };
  activeTurnRef.current = localTurn;
  activeTurnsByRunId.set(runId, localTurn);

  const isVisible = () => store.getState().activeThreadId === visibleThreadId;

  const recordToolWorkEvent = (
    toolCall: IDesktopCliAgentToolCall,
    overrideStatus?: AgentWorkEventStatus,
  ) => {
    if (!isVisible()) {
      return;
    }

    const status =
      overrideStatus ??
      (toolCall.status === 'running'
        ? AgentWorkEventStatus.RUNNING
        : toolCall.status === 'failed'
          ? AgentWorkEventStatus.FAILED
          : AgentWorkEventStatus.COMPLETED);
    const event =
      status === AgentWorkEventStatus.RUNNING
        ? AgentWorkEventType.TOOL_STARTED
        : status === AgentWorkEventStatus.FAILED
          ? AgentWorkEventType.FAILED
          : status === AgentWorkEventStatus.CANCELLED
            ? AgentWorkEventType.CANCELLED
            : AgentWorkEventType.TOOL_COMPLETED;
    const detail =
      toolCall.error ?? toolCall.resultSummary ?? toolCall.argsSummary;
    const workEvent: AgentWorkEvent = {
      createdAt: new Date().toISOString(),
      ...(detail ? { detail } : {}),
      event,
      id: `desktop-cli-tool:${turnId}:${toolCall.id}`,
      label: toolCall.name,
      runId,
      ...(status === AgentWorkEventStatus.RUNNING
        ? { startedAt: new Date().toISOString() }
        : {}),
      status,
      threadId: visibleThreadId ?? '',
      toolCallId: toolCall.id,
      toolName: toolCall.name,
    };

    store.getState().addWorkEvent(workEvent);
  };

  const renderAssistant = (allowToolOnly = false) => {
    const mergedUiActions = uiActions.length > 0 ? uiActions : mcpUiActions;
    if (
      !isVisible() ||
      (!text &&
        mergedUiActions.length === 0 &&
        (!allowToolOnly || toolCalls.size === 0))
    ) {
      return;
    }

    const message: AgentChatMessage = {
      content: text,
      createdAt: startedAt,
      id: assistantMessageId,
      metadata: {
        ...(model ? { model } : {}),
        toolCalls: [...toolCalls.values()],
        ...(mergedUiActions.length > 0 ? { uiActions: mergedUiActions } : {}),
      },
      role: 'assistant',
      threadId: visibleThreadId ?? '',
    };

    // Only the transcript changes; pagination state stays intact.
    store.setState((state) => {
      const index = state.messages.findIndex(
        (item) => item.id === assistantMessageId,
      );
      return {
        messages:
          index === -1
            ? [...state.messages, message]
            : state.messages.map((item, itemIndex) =>
                itemIndex === index ? message : item,
              ),
      };
    });
  };

  return new Promise<void>((resolve) => {
    let isSettled = false;
    let pendingRenderFrame: number | null = null;
    let hasPendingTextDelta = false;

    const cancelPendingRender = () => {
      if (
        pendingRenderFrame !== null &&
        typeof cancelAnimationFrame === 'function'
      ) {
        cancelAnimationFrame(pendingRenderFrame);
      }
      pendingRenderFrame = null;
      hasPendingTextDelta = false;
    };

    const flushPendingRender = () => {
      const shouldRender = hasPendingTextDelta;
      cancelPendingRender();
      if (shouldRender) {
        renderAssistant();
      }
    };

    const scheduleAssistantRender = () => {
      hasPendingTextDelta = true;
      if (pendingRenderFrame !== null) {
        return;
      }

      if (typeof requestAnimationFrame !== 'function') {
        flushPendingRender();
        return;
      }

      pendingRenderFrame = requestAnimationFrame(() => {
        pendingRenderFrame = null;
        if (!hasPendingTextDelta || isSettled) {
          hasPendingTextDelta = false;
          return;
        }
        hasPendingTextDelta = false;
        renderAssistant();
      });
    };

    const settle = (status: 'cancelled' | 'completed' | 'failed') => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cancelPendingRender();
      unsubscribe();
      options?.signal?.removeEventListener('abort', handleAbort);
      activeTurnsByRunId.delete(runId);
      if (localTurn.threadId) {
        ownTurnEndedAt.set(localTurn.threadId, Date.now());
      }
      if (activeTurnRef.current?.turnId === turnId) {
        activeTurnRef.current = null;
      }

      const state = store.getState();
      state.clearTurnAcpPermissions(turnId);
      state.setDesktopStartupPhase(null);
      if (selectActiveRun(state).runId === runId) {
        state.setActiveRun(null, { startedAt: null, status });
      }
      state.setIsGenerating(false);
      resolve();
    };

    const handleEvent = (event: DesktopCliAgentEvent) => {
      switch (event.type) {
        case 'startup-phase':
          if (isVisible()) {
            store.getState().setDesktopStartupPhase(event.phase);
          }
          return;
        case 'session':
          model = event.model ?? model;
          return;
        case 'permission-request':
          store.getState().addPendingAcpPermission({
            commandPreview: event.commandPreview,
            kind: event.kind,
            options: event.options,
            requestId: event.requestId,
            threadId: visibleThreadId,
            title: event.title,
            turnId,
          });
          return;
        case 'text-delta':
          if (store.getState().desktopStartupPhase !== null) {
            store.getState().setDesktopStartupPhase(null);
          }
          text += event.text;
          scheduleAssistantRender();
          return;
        case 'tool-call-started':
        case 'tool-call-finished':
          toolCalls.set(event.toolCall.id, toAgentToolCall(event.toolCall));
          recordToolWorkEvent(event.toolCall);
          cancelPendingRender();
          renderAssistant();
          return;
        case 'mcp-outputs':
          mcpUiActions = buildUiActionsFromMcpOutputs(turnId, event.mcpOutputs);
          cancelPendingRender();
          renderAssistant();
          return;
        case 'cards':
          uiActions = event.uiActions;
          cancelPendingRender();
          renderAssistant();
          return;
        case 'completed': {
          text = event.text || text;
          mcpUiActions = buildUiActionsFromMcpOutputs(turnId, event.mcpOutputs);
          for (const toolCall of event.toolCalls) {
            toolCalls.set(toolCall.id, toAgentToolCall(toolCall));
            recordToolWorkEvent(toolCall);
          }
          cancelPendingRender();
          renderAssistant(true);
          if (visibleThreadId) {
            store.getState().updateThread(visibleThreadId, {
              lastActivityAt: new Date().toISOString(),
              lastAssistantPreview: text.slice(0, 280),
              runtimeKey,
            });
          }
          settle('completed');
          if (!event.isPersisted) {
            store
              .getState()
              .setError(
                `The reply is shown here but could not be saved to your Genfeed thread${event.persistError ? `: ${event.persistError}` : '.'}`,
              );
          }
          return;
        }
        case 'error': {
          const terminalToolStatus =
            event.code === 'cancelled'
              ? AgentWorkEventStatus.CANCELLED
              : AgentWorkEventStatus.FAILED;
          for (const toolCall of toolCalls.values()) {
            if (toolCall.status === 'running') {
              recordToolWorkEvent(
                {
                  argsSummary: toolCall.detail ?? '',
                  ...(event.code !== 'cancelled'
                    ? { error: event.message }
                    : {}),
                  id: toolCall.id,
                  name: toolCall.name,
                  status: 'failed',
                },
                terminalToolStatus,
              );
            }
          }
          flushPendingRender();
          settle(event.code === 'cancelled' ? 'cancelled' : 'failed');
          if (event.code !== 'cancelled') {
            store.getState().setError(event.message);
          }
          return;
        }
        default:
          return;
      }
    };

    const unsubscribe = bridge.agentRuntime.onEvent((payload) => {
      if (payload.turnId === turnId) {
        handleEvent(payload.event);
      }
    });

    const handleAbort = () => {
      void bridge.agentRuntime.cancelTurn(turnId).catch(() => undefined);
    };
    options?.signal?.addEventListener('abort', handleAbort, { once: true });

    const configValues = store.getState().acpConfigValues[runtimeKey];
    const selectedSpecialistRole = store.getState().selectedSpecialistRole;

    bridge.agentRuntime
      .startTurn({
        brandId,
        ...(configValues ? { configValues } : {}),
        // The model the thread was set to for this CLI; empty lets the CLI decide.
        ...(requestedModel ? { model: requestedModel } : {}),
        ...(draft.choices ? { modelChoices: draft.choices } : {}),
        ...(pageContext ? { pageContext } : {}),
        prompt: content,
        runtimeKey,
        ...(selectedSpecialistRole
          ? { specialistRole: selectedSpecialistRole }
          : {}),
        threadId,
        turnId,
        ...(workspaceFolder ? { workspaceFolder } : {}),
      })
      .then((handle) => {
        if (threadId || isSettled) {
          return;
        }

        // A new thread was created in Genfeed for this runtime.
        const state = store.getState();
        visibleThreadId = handle.threadId;
        localTurn.threadId = handle.threadId;
        if (state.activeThreadId !== null) {
          draft.drop();
          return;
        }

        syncAgentThreadFromTurn({
          activeThreadId: null,
          brandId,
          createdAt: startedAt,
          setActiveThread: state.setActiveThread,
          threadId: handle.threadId,
          title: content.slice(0, 60),
          upsertThread: state.upsertThread,
        });
        // Leave `draftRequestedModel` intact until `useAgentRuntimeSelection`
        // persists it through the thread update API and receives server confirmation.
        store.getState().updateThread(handle.threadId, { runtimeKey });
        draft.settle(handle.threadId);
        store.setState((current) => ({
          messages: current.messages.map((message) =>
            message.id === userMessageId || message.id === assistantMessageId
              ? { ...message, threadId: handle.threadId }
              : message,
          ),
          workEvents: current.workEvents.map((event) =>
            event.runId === runId
              ? { ...event, threadId: handle.threadId }
              : event,
          ),
        }));
      })
      .catch((error: unknown) => {
        // Desktop refused the turn before it ran, so nothing was saved: the
        // message goes back into the composer instead of failing the thread.
        removeUnsentMessage({
          before: thread,
          messageId: userMessageId,
          runId,
          threadId,
        });
        settle('failed');
        returnToComposer(content, threadId, readErrorMessage(error));
      });
  });
}
