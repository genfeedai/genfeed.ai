import { isCurrentAgentStreamEntry } from '@genfeedai/agent/hooks/agent-chat-stream.runtime';
import type {
  AgentStreamEntry,
  UseAgentChatStreamOptions,
} from '@genfeedai/agent/hooks/agent-chat-stream.types';

/** Reads a running turn's text again after a part of it was missed. */
export function createTextReload(
  entry: AgentStreamEntry,
  apiService: UseAgentChatStreamOptions['apiService'],
  syncStreamText: (part: { offset: number; text: string }) => boolean,
): () => void {
  let isReloading = false;
  return () => {
    const threadId = entry.activeStreamThreadRef.current;
    const runId = entry.activeStreamRunIdRef.current;
    if (!threadId || isReloading) return;
    isReloading = true;
    void apiService
      .getThreadSnapshot(threadId)
      .then(({ activeRun }) => {
        if (
          isCurrentAgentStreamEntry(entry) &&
          entry.terminalAt === null &&
          activeRun?.runId === runId &&
          activeRun?.liveText
        )
          syncStreamText({ offset: 0, text: activeRun.liveText });
      })
      // The next part that does not fit asks again.
      .catch(() => undefined)
      .finally(() => {
        isReloading = false;
      });
  };
}
