'use client';

import {
  type AgentApiService,
  type AgentHandoffActions,
  type AgentMessageAuthors,
  useAgentChatStore,
} from '@genfeedai/agent';
import { AgentThreadAccessLevel } from '@genfeedai/contracts';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { reloadOpenThreadMessages } from './reload-open-thread-messages.util';
import { useAgentThreadMembers } from './use-agent-thread-members';

/**
 * What the open conversation needs when more than one member is in it: who
 * wrote each turn, how to answer a hand-off, and why a viewer cannot write.
 * The roster is read only when the thread on screen involves someone else.
 */
export function useAgentThreadCollaboration(
  apiService: AgentApiService,
  threadId: string | undefined,
): {
  authors: AgentMessageAuthors;
  handoff: AgentHandoffActions;
  viewOnlyNotice: string | null;
} {
  const translate = useTranslations('common.agentThreads.share');
  const thread = useAgentChatStore((state) =>
    threadId
      ? state.threads.find((candidate) => candidate.id === threadId)
      : undefined,
  );
  const hasOtherMembers = useAgentChatStore((state) => {
    const authorIds = new Set<string>();
    for (const message of state.messages) {
      if (message.metadata?.agentTransfer) {
        return true;
      }
      if (message.role === 'user' && message.userId) {
        authorIds.add(message.userId);
      }
    }
    return authorIds.size > 1;
  });
  const isSharedWithViewer =
    thread?.accessLevel !== undefined &&
    thread.accessLevel !== AgentThreadAccessLevel.OWNER;
  const isShared = isSharedWithViewer || Boolean(thread?.shareScope);
  const { membersById } = useAgentThreadMembers(isShared || hasOtherMembers);

  const authors = useMemo<AgentMessageAuthors>(
    () => ({
      authorOf: (userId) => membersById.get(userId),
      isShared,
    }),
    [isShared, membersById],
  );
  const handoff = useMemo<AgentHandoffActions>(
    () => ({
      accept: async (transferId) => {
        const transfer = await apiService.acceptAgentTransfer(transferId);
        if (threadId) {
          // The accepted request starts a turn, so the transcript has moved on.
          void reloadOpenThreadMessages(apiService, threadId);
        }
        return transfer;
      },
      decline: (transferId) => apiService.declineAgentTransfer(transferId),
      nameOf: (userId) => membersById.get(userId)?.name,
    }),
    [apiService, membersById, threadId],
  );

  const ownerName = thread?.userId
    ? membersById.get(thread.userId)?.name
    : undefined;
  const viewOnlyNotice =
    thread?.accessLevel === AgentThreadAccessLevel.VIEW
      ? ownerName
        ? translate('viewOnlyNamed', { owner: ownerName })
        : translate('viewOnly')
      : null;

  return { authors, handoff, viewOnlyNotice };
}
