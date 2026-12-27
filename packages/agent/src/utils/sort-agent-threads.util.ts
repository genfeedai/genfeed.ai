import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';

export function sortThreads(threads: AgentThread[]): AgentThread[] {
  return threads.toSorted((left, right) => {
    const pinnedDelta =
      Number(right.isPinned ?? false) - Number(left.isPinned ?? false);
    if (pinnedDelta !== 0) {
      return pinnedDelta;
    }

    return compareThreadDates(left, right);
  });
}

export function threadListDate(thread: AgentThread): string {
  return thread.updatedAt ?? thread.createdAt;
}

export function compareThreadDates(
  left: AgentThread,
  right: AgentThread,
): number {
  return Date.parse(threadListDate(right)) - Date.parse(threadListDate(left));
}
