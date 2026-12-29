import { isCurrentAgentStreamEntry } from '@genfeedai/agent/hooks/agent-chat-stream.runtime';
import type { AgentStreamEntry } from '@genfeedai/agent/hooks/agent-chat-stream.types';
import type {
  AgentThread,
  AgentThreadSnapshot,
} from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { buildThreadSummaryFromSnapshot } from '@genfeedai/agent/utils/agent-thread-snapshot.util';

export type AgentStreamRunningThreadPatch = Partial<
  Pick<
    AgentThread,
    'attentionState' | 'lastActivityAt' | 'pendingInputCount' | 'runStatus'
  >
>;

/**
 * Patches the sidebar summary of a thread the stream owns. A run that ends
 * on a thread the user is not looking at marks it updated, and the cached
 * conversation is dropped so the next open reloads it.
 */
export function updateAgentStreamThreadSummary(
  entry: AgentStreamEntry,
  threadId: string,
  patch: Partial<AgentThread>,
): void {
  const existingThread = useAgentChatStore
    .getState()
    .threads.find((thread) => thread.id === threadId);

  if (!isCurrentAgentStreamEntry(entry) || !existingThread) {
    return;
  }

  const actualVisible =
    useAgentChatStore.getState().activeThreadId === threadId;
  useAgentChatStore.getState().updateThread(threadId, {
    ...patch,
    ...(patch.runStatus === 'completed' ||
    patch.runStatus === 'failed' ||
    patch.runStatus === 'cancelled'
      ? { attentionState: actualVisible ? null : 'updated' }
      : {}),
  });
  useAgentChatStore.setState((state) => {
    if (!(threadId in state.conversationCacheByThread)) {
      return state;
    }
    const cache = { ...state.conversationCacheByThread };
    delete cache[threadId];
    return { conversationCacheByThread: cache };
  });
}

/** Keeps what the snapshot leaves out, such as the time of the last reply. */
export function applySnapshotToThreadSummary(
  entry: AgentStreamEntry,
  threadId: string,
  snapshot: AgentThreadSnapshot,
): void {
  const { activeThreadId, threads } = useAgentChatStore.getState();
  updateAgentStreamThreadSummary(
    entry,
    threadId,
    buildThreadSummaryFromSnapshot(snapshot, {
      existingThread: threads.find((thread) => thread.id === threadId),
      isVisible: activeThreadId === threadId,
    }),
  );
}

export function markAgentStreamThreadRunning(
  entry: AgentStreamEntry,
  threadId: string,
  patch?: AgentStreamRunningThreadPatch,
): void {
  updateAgentStreamThreadSummary(entry, threadId, {
    attentionState: 'running',
    lastActivityAt: patch?.lastActivityAt ?? new Date().toISOString(),
    pendingInputCount: patch?.pendingInputCount ?? 0,
    runStatus: patch?.runStatus ?? 'running',
  });
}
