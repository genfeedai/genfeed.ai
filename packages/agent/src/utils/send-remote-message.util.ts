import type { SendStreamMessageOptions } from '@genfeedai/agent/hooks/agent-chat-stream.types';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { recordOf } from '@genfeedai/agent/stores/agent-chat.store.run';
import { serializeAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import {
  type AgentRemoteMessageRefusal,
  buildAgentLocalRunId,
} from '@genfeedai/contracts/constants';
import type { IAgentRemoteMessageState } from '@genfeedai/contracts/interfaces';

const POLL_MS = 1_000;
/** Longer than the server lets a message wait, so it has the last word. */
const GIVE_UP_MS = 90_000;

export type RemoteMessageProblem = AgentRemoteMessageRefusal | 'attachments';

/**
 * Sends a message to the computer the open thread runs on (#14336). The turn
 * then shows like any other turn of that computer. When it does not start, the
 * message goes back into the composer and nothing else happens.
 */
export async function sendRemoteMessage(params: {
  apiService: Pick<AgentApiService, 'getRemoteMessage' | 'sendRemoteMessage'>;
  content: string;
  describe: (problem: RemoteMessageProblem) => string;
  /** Shows the thread as the server has it, with the running turn. */
  onStarted: () => void;
  options?: SendStreamMessageOptions;
  pollMs?: number;
  threadId: string;
}): Promise<void> {
  const { content, describe, onStarted, options, threadId } = params;
  const store = useAgentChatStore;
  const isOpen = () => store.getState().activeThreadId === threadId;
  const giveBack = (problem: RemoteMessageProblem) => {
    store.getState().seedComposer(content, threadId, true);
    if (isOpen()) {
      store
        .getState()
        .setError(
          serializeAgentError({ message: describe(problem), source: 'unsent' }),
        );
    }
  };
  if (options?.attachments?.length || options?.artifactReferences?.length) {
    giveBack('attachments');
    return;
  }

  const turnId = crypto.randomUUID();
  const runId = buildAgentLocalRunId(turnId);
  const messageId = `user-${turnId}`;
  const startedAt = new Date().toISOString();
  const state = store.getState();
  const before = state.threads.find(({ id }) => id === threadId);
  state.setError(null);
  state.addMessage({
    content,
    createdAt: startedAt,
    id: messageId,
    role: 'user',
    threadId,
  });
  state.setActiveRun(runId, { startedAt, status: 'running' });

  const result = await followMessage(params, turnId);
  if (result.status === 'started') {
    if (isOpen()) onStarted();
    return;
  }

  // Another turn may have started in the thread meanwhile.
  if (recordOf(store.getState(), threadId).runId === runId) {
    store.getState().transitionRun(threadId, { type: 'reset' });
    // A reset says nothing about the thread, so its row would stay "Working".
    if (before) {
      const { attentionState, pendingInputCount, runStatus, runtimeState } =
        before;
      store.getState().updateThread(threadId, {
        attentionState,
        pendingInputCount,
        runStatus,
        runtimeState,
      });
    }
  }
  if (isOpen()) {
    store.setState(({ messages }) => ({
      messages: messages.filter(({ id }) => id !== messageId),
    }));
  }
  // Stopped by the member: they no longer want it sent.
  if (result.refusal !== 'stopped') giveBack(result.refusal);
}

async function followMessage(
  {
    apiService,
    content,
    pollMs = POLL_MS,
    threadId,
  }: Parameters<typeof sendRemoteMessage>[0],
  turnId: string,
): Promise<
  | Extract<IAgentRemoteMessageState, { status: 'refused' }>
  | { status: 'started' }
> {
  const giveUpAt = Date.now() + GIVE_UP_MS;
  let isSent = false;
  let state: IAgentRemoteMessageState | null = null;
  while (Date.now() < giveUpAt) {
    try {
      // The same turn id again after a lost answer sends nothing twice.
      state = isSent
        ? await apiService.getRemoteMessage(threadId, turnId)
        : await apiService.sendRemoteMessage(threadId, {
            message: content,
            turnId,
          });
      isSent = true;
    } catch (error) {
      if (isRefusedRequest(error)) break;
      state = null;
    }
    if (state?.status === 'started') return { status: 'started' };
    if (state?.status === 'refused') return state;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return { refusal: 'failed', status: 'refused' };
}

/** The server understood the request and said no, so asking again is useless. */
function isRefusedRequest(error: unknown): boolean {
  const status =
    error && typeof error === 'object' && 'status' in error
      ? Number(error.status)
      : 0;
  return status >= 400 && status < 500 && status !== 429;
}
