import { captureAgentRunRestore } from '@genfeedai/agent/hooks/agent-chat-stream.restore-guard';
import {
  captureAgentStreamHydration,
  disposeAgentStreamEntry,
  findAgentStreamEntry,
} from '@genfeedai/agent/hooks/agent-chat-stream.runtime';
import type {
  AgentThread,
  AgentThreadSnapshot,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import {
  buildThreadSummaryFromSnapshot,
  type MappedSnapshotRunStatus,
  mapSnapshotPendingInputRequest,
  mapSnapshotRunStatus,
  mapSnapshotWorkEvents,
  readSnapshotRunError,
} from '@genfeedai/agent/utils/agent-thread-snapshot.util';
import { isDesktopCliTurnRunningHere } from '@genfeedai/agent/utils/desktop-cli-agent-turn.util';
import { resolveReloadedAgentError } from '@genfeedai/agent/utils/format-agent-error.util';

export type RestoreThreadFromSnapshotDeps = {
  apiService: AgentApiService;
  clearCompletionWatchdog: () => void;
  clearPendingCompletionIfThread: (threadId: string) => void;
  clearPendingInputRequest: () => void;
  markStreamLive: () => void;
  resetStreamState: () => void;
  setActiveRun: (
    runId: string | null,
    meta?: {
      startedAt?: string | null;
      status?: MappedSnapshotRunStatus;
    },
  ) => void;
  setError: (error: string | null) => void;
  setLatestProposedPlan: (
    plan:
      | import('@genfeedai/agent/models/agent-chat.model').AgentProposedPlan
      | null,
  ) => void;
  setMessages: (
    messages: import('@genfeedai/agent/models/agent-chat.model').AgentChatMessage[],
  ) => void;
  setPendingInputRequest: (
    request:
      | import('@genfeedai/agent/models/agent-chat.model').AgentInputRequest
      | null,
  ) => void;
  setRunStartedAt: (startedAt: string | null) => void;
  setWorkEvents: (
    events: import('@genfeedai/agent/models/agent-chat.model').AgentWorkEvent[],
  ) => void;
  updateThreadSummary: (threadId: string, patch: Partial<AgentThread>) => void;
};

/**
 * Follows a run the snapshot says is running, from what it wrote so far. A turn
 * this window runs itself is already shown from its own events.
 */
export function followSnapshotRun(
  threadId: string,
  snapshot: AgentThreadSnapshot,
  markStreamLive: () => void,
): void {
  if (isDesktopCliTurnRunningHere(threadId)) return;
  // The record of a run that ended here would bring its result back.
  const ended = findAgentStreamEntry(threadId);
  if (ended && ended.terminalAt !== null) disposeAgentStreamEntry(ended);
  markStreamLive();
  const text = snapshot.activeRun?.liveText;
  if (!text) return;
  useAgentChatStore.getState().syncStreamText({ offset: 0, text });
  findAgentStreamEntry(threadId)
    ?.presentation.getState()
    .syncStreamText({ offset: 0, text });
}

/** Rehydrate visible thread state after reconnect or explicit restore. */
export async function restoreThreadFromSnapshot(
  threadId: string,
  deps: RestoreThreadFromSnapshotDeps,
): Promise<void> {
  const canRestore = captureAgentRunRestore(threadId);
  const canHydrate = captureAgentStreamHydration(threadId);
  const [snapshot, messages] = await Promise.all([
    deps.apiService.getThreadSnapshot(threadId),
    deps.apiService.getMessages(threadId, { limit: 100 }),
  ]);

  if (!canHydrate(snapshot) || !canRestore(snapshot.activeRun?.runId ?? null)) {
    return;
  }

  const state = useAgentChatStore.getState();
  const existingThread = state.threads.find((thread) => thread.id === threadId);
  const isVisible = state.activeThreadId === threadId;

  deps.updateThreadSummary(threadId, {
    ...buildThreadSummaryFromSnapshot(snapshot, {
      existingThread,
      isVisible,
    }),
  });

  if (!snapshot.activeRun) {
    deps.clearPendingCompletionIfThread(threadId);
  }

  if (!isVisible) {
    return;
  }
  // The event position advances only with the conversation it describes.
  state.applyThreadSnapshotState(threadId, snapshot);

  const pendingInputRequest = mapSnapshotPendingInputRequest(snapshot);

  deps.setMessages(messages);
  deps.setLatestProposedPlan(snapshot.latestProposedPlan ?? null);
  deps.setPendingInputRequest(pendingInputRequest);
  deps.setWorkEvents(mapSnapshotWorkEvents(snapshot));
  const activeRunStatus = mapSnapshotRunStatus(snapshot.activeRun?.status);
  deps.setActiveRun(snapshot.activeRun?.runId ?? null, {
    startedAt: snapshot.activeRun?.startedAt ?? null,
    status: activeRunStatus,
  });
  deps.setRunStartedAt(snapshot.activeRun?.startedAt ?? null);
  if (snapshot.activeRun && activeRunStatus === 'running') {
    followSnapshotRun(threadId, snapshot, deps.markStreamLive);
  }

  if (!snapshot.activeRun && !pendingInputRequest) {
    deps.resetStreamState();
    deps.clearPendingInputRequest();
  }

  deps.setError(
    resolveReloadedAgentError(
      useAgentChatStore.getState().error,
      readSnapshotRunError(snapshot),
    ),
  );
}
