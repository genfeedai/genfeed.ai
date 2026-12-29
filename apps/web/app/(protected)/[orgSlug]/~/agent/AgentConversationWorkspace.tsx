'use client';

import { useCurrentUser } from '@contexts/user/user-context/user-context';
import {
  AgentThreadOpenProvider,
  AgentThreadResolutionProvider,
  useAgentChatStore,
} from '@genfeedai/agent';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { useAgentThreadDirectory } from '@/components/workspace-shell/agent-thread-directory.provider';
import type { AgentConversationWorkspaceProps } from '@/features/agents/props/agent-conversation-workspace.props';
import { AgentWorkspacePageShell } from './AgentWorkspacePageShell';
import { useAgentWorkspace } from './agent-workspace-context';
import { useMasterThread } from './use-master-thread';

/**
 * The agent page: the picked conversation fills it. The sidebar lists the
 * assistant and the threads, from the same directory this page reads. What the
 * thread made and its context are the Details tab of the shell's side panel.
 */
export function AgentConversationWorkspace({
  kind,
  threadId,
}: AgentConversationWorkspaceProps) {
  const { push } = useRouter();
  const { orgSlug } = useOrgUrl();
  const { currentUser } = useCurrentUser();
  const { agentApiService, isLoaded } = useAgentWorkspace();
  const threads = useAgentChatStore((state) => state.threads);
  const { hasFailed, isLoading, masterThreadId } = useMasterThread(
    agentApiService,
    isLoaded,
    orgSlug,
  );
  const { buildThreadHref, resolution } = useAgentThreadDirectory();

  const isAssistant = kind === 'assistant';
  const openThread = useCallback(
    (nextThreadId: string) => push(buildThreadHref(nextThreadId)),
    [buildThreadHref, push],
  );

  const showStartScreen =
    currentUser?.isOnboardingCompleted === true &&
    (isAssistant
      ? !threads.some((thread) => thread.id !== masterThreadId)
      : threadId === undefined);
  const isAssistantPending = isAssistant && isLoading && !hasFailed;

  return (
    <AgentThreadOpenProvider value={openThread}>
      <AgentThreadResolutionProvider value={resolution}>
        {/* A full-height page runs up behind the shell's clear top bar and
            starts its content below it. */}
        <div
          className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background md:pt-[var(--shell-page-clearance,0px)]"
          data-full-height="true"
          data-testid="agent-conversation-page"
        >
          {isAssistantPending ? null : (
            <AgentWorkspacePageShell
              showStartScreen={showStartScreen}
              threadId={isAssistant ? (masterThreadId ?? undefined) : threadId}
            />
          )}
        </div>
      </AgentThreadResolutionProvider>
    </AgentThreadOpenProvider>
  );
}
