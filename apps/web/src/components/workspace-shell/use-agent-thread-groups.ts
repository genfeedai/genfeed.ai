'use client';

import { groupChildThreads } from '@genfeedai/agent/components/agent-thread-list.helpers';
import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { hasPendingGeneration } from '@genfeedai/agent/utils/thread-activity.util';
import { useMemo } from 'react';

export function useAgentThreadGroups(
  threads: readonly AgentThread[],
  brandId: string | null,
  searchQuery: string,
) {
  const snoozedThreadIds = useAgentChatStore((state) => state.snoozedThreadIds);
  const busy = useAgentChatStore((state) => state.threadUiBusyById);
  const runs = useAgentChatStore((state) => state.uiActionRunsByThread);
  return useMemo(() => {
    const threadUiBusyById = { ...busy };
    for (const thread of threads) {
      if (hasPendingGeneration(runs?.[thread.id]))
        threadUiBusyById[thread.id] = true;
    }
    const groups = groupChildThreads([...threads], {
      brandId,
      searchQuery,
      snoozedThreadIds,
      threadUiBusyById,
    });
    return { groups, threadUiBusyById, snoozedThreadIds };
  }, [threads, brandId, searchQuery, snoozedThreadIds, busy, runs]);
}
