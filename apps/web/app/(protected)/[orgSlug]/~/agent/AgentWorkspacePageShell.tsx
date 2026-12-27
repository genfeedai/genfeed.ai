import {
  AgentFullPage,
  AgentHandoffProvider,
  AgentMessageAuthorProvider,
  useAgentChatStore,
  useConversationComposerShell,
} from '@genfeedai/agent';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { KnowledgeSelection } from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import type { BrandKnowledgeSelection } from '@props/content/knowledge-library.props';
import { TasksService } from '@services/management/tasks.service';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useState } from 'react';
import NoAssignedBrandState from '@/components/states/NoAssignedBrandState';
import { useAgentThreadCollaboration } from '@/components/workspace-shell/use-agent-thread-collaboration';
import type { AgentWorkspacePageShellProps } from '@/features/agents/props/agent-workspace-page-shell.props';
import { AgentStartScreen } from '@/features/agents/start-screen/AgentStartScreen';
import KnowledgeReferenceSection from '@/features/library/knowledge/components/KnowledgeReferenceSection';
import { useAgentBrandCreate } from '@/hooks/agent/use-agent-brand-create';
import { useHasNoAssignedBrand } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';
import { useAgentWorkspace } from './agent-workspace-context';

const EMPTY_KNOWLEDGE_SELECTION: KnowledgeSelection = {};

function renderNoAssignedBrand() {
  return <NoAssignedBrandState />;
}

function renderAgentStartScreen({ send }: { send: (prompt: string) => void }) {
  return <AgentStartScreen onSend={send} />;
}

export function AgentWorkspacePageShell({
  showStartScreen = false,
  threadId,
}: AgentWorkspacePageShellProps) {
  const translateStart = useTranslations('common.agentWorkspace.start');
  const hasNoAssignedBrand = useHasNoAssignedBrand();
  const { push } = useRouter();
  const { orgHref } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const { getToken } = useAuthIdentity();
  const { agentApiService, isLoaded, handleOAuthConnect } = useAgentWorkspace();
  const handleBrandCreate = useAgentBrandCreate();
  const { authors, handoff, viewOnlyNotice } = useAgentThreadCollaboration(
    agentApiService,
    threadId,
  );
  // Knowledge is picked for the brand the next turn runs under: the composer's
  // brand when it sets one (new threads adopt it), otherwise the open thread's.
  const composerShell = useConversationComposerShell();
  const activeThreadBrandId = useAgentChatStore(
    (state) =>
      state.threads.find((thread) => thread.id === state.activeThreadId)
        ?.brandId ?? undefined,
  );
  const knowledgeBrandId = composerShell?.brandId ?? activeThreadBrandId;
  const [brandKnowledgeSelection, setBrandKnowledgeSelection] =
    useState<BrandKnowledgeSelection>({
      brandId: undefined,
      value: EMPTY_KNOWLEDGE_SELECTION,
    });
  // A selection made under another brand is never sent: switching brand
  // empties it instead of widening the next turn to foreign sources.
  const knowledgeSelection =
    brandKnowledgeSelection.brandId === knowledgeBrandId
      ? brandKnowledgeSelection.value
      : EMPTY_KNOWLEDGE_SELECTION;
  const handleKnowledgeSelectionChange = useCallback(
    (value: KnowledgeSelection) => {
      setBrandKnowledgeSelection({ brandId: knowledgeBrandId, value });
    },
    [knowledgeBrandId],
  );
  const handleCreateFollowUpTasks = useCallback(
    async (taskId: string) => {
      const token = await resolveAuthToken(getToken);
      if (!token) {
        throw new Error('Authentication token unavailable.');
      }

      const service = TasksService.getInstance(token);
      const createdTasks = await service.createChildTasks(taskId);

      return {
        createdCount: createdTasks.length,
      };
    },
    [getToken],
  );

  // These callbacks are drilled down to `AgentChatMessage` (`React.memo`-wrapped,
  // see #2517) for every message row. An inline arrow would be a fresh
  // reference on every render of this shell, defeating that memoization for
  // the entire conversation history, so stabilize them with `useCallback`.
  const handleNavigateToBilling = useCallback(() => {
    push(settingsHref(APP_ROUTES.SETTINGS.CREDITS));
  }, [push, settingsHref]);

  // #4670 Open in Studio: the card already built the full, org-scoped Studio
  // generate URL (including the handoff id) via its own useOrgUrl() — this
  // just navigates, same as the billing callbacks above.
  const handleOpenInStudio = useCallback(
    (studioUrl: string) => {
      push(studioUrl);
    },
    [push],
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
      <AgentHandoffProvider value={handoff}>
        <AgentMessageAuthorProvider value={authors}>
          <AgentFullPage
            apiService={agentApiService}
            authReady={isLoaded}
            {...(showStartScreen
              ? {
                  emptyStateTitle: translateStart('title'),
                  renderStartScreen: hasNoAssignedBrand
                    ? renderNoAssignedBrand
                    : renderAgentStartScreen,
                }
              : {})}
            knowledgeSection={
              <KnowledgeReferenceSection
                brandId={knowledgeBrandId}
                key={knowledgeBrandId ?? 'no-brand'}
                onChange={handleKnowledgeSelectionChange}
                value={knowledgeSelection}
              />
            }
            knowledgeSelection={knowledgeSelection}
            newChatHref={orgHref(APP_ROUTES.AGENT.NEW)}
            onCreateFollowUpTasks={handleCreateFollowUpTasks}
            showThreadSidebar={false}
            threadId={threadId}
            onNavigateToBilling={handleNavigateToBilling}
            onOAuthConnect={handleOAuthConnect}
            onBrandCreate={handleBrandCreate}
            onOpenInStudio={handleOpenInStudio}
            viewOnlyNotice={viewOnlyNotice}
          />
        </AgentMessageAuthorProvider>
      </AgentHandoffProvider>
    </div>
  );
}
