import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { recordOf } from '@genfeedai/agent/stores/agent-chat.store.run';
import { serializeAgentError } from '@genfeedai/agent/utils/format-agent-error.util';

/** Puts a message that started nothing back into the composer and says why. */
export function returnToComposer(
  content: string,
  threadId: string | null,
  reason: string,
): void {
  const store = useAgentChatStore.getState();
  store.seedComposer(content, threadId, true);
  if (store.activeThreadId === threadId) {
    store.setError(serializeAgentError({ message: reason, source: 'unsent' }));
  }
}

/**
 * Takes a shown message back out of the thread when its run never started, so
 * the thread reads as it did before: nothing ran, so nothing failed.
 */
export function removeUnsentMessage({
  before,
  messageId,
  runId,
  threadId,
}: {
  /** The thread's row before the message was shown. */
  before: AgentThread | undefined;
  messageId: string;
  runId: string;
  threadId: string | null;
}): void {
  const store = useAgentChatStore;
  // Another turn may have started in the thread meanwhile.
  if (recordOf(store.getState(), threadId).runId === runId) {
    store.getState().transitionRun(threadId, { type: 'reset' });
    // A reset says nothing about the thread, so its row would stay "Working".
    if (before && threadId) {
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
  if (store.getState().activeThreadId === threadId) {
    store.setState(({ messages }) => ({
      messages: messages.filter(({ id }) => id !== messageId),
    }));
  }
}
