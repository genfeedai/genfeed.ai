import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { PLAN_REVIEW_ACTIONS } from '@genfeedai/agent/utils/proposed-plan.util';
import { resolveLatestProposedPlan } from '@genfeedai/agent/utils/resolve-latest-proposed-plan.util';
import { getAgentUiActionStateKey } from '@genfeedai/contracts/interfaces';

type SettleUiActionRun = ReturnType<
  typeof useAgentChatStore.getState
>['settleUiActionRun'];

/**
 * Settles a run started by a card action. A plan review that fails can fail
 * after the server already recorded the decision (the plan is approved, then
 * the run executing it errors), and no reply carries the plan back. The
 * plan's state is read from the thread so it is not offered for review
 * again.
 */
export function createUiActionRunSettler(
  apiService: Pick<AgentApiService, 'getThreadSnapshot'>,
): SettleUiActionRun {
  return (threadId, runId, outcome) => {
    const store = useAgentChatStore.getState();
    const run = store.uiActionRunsByThread[threadId]?.[runId];
    store.settleUiActionRun(threadId, runId, outcome);
    if (
      run?.status !== 'pending' ||
      !PLAN_REVIEW_ACTIONS.has(run.action) ||
      outcome.status === 'completed'
    ) {
      return;
    }
    // A duplicate review that fails behind one that succeeded leaves the
    // card on the success: the decision is already known.
    const card =
      useAgentChatStore.getState().uiActionStatesByThread[threadId]?.[
        getAgentUiActionStateKey(run.action, run.sourceId)
      ];
    if (card?.status === 'completed') {
      return;
    }
    void apiService
      .getThreadSnapshot(threadId)
      .then((snapshot) => {
        const current = useAgentChatStore.getState();
        if (current.activeThreadId !== threadId) {
          return;
        }
        current.setLatestProposedPlan(
          resolveLatestProposedPlan(
            current.latestProposedPlan,
            snapshot.latestProposedPlan ?? undefined,
          ),
        );
      })
      .catch(() => {
        // The plan keeps its last known state; the next restore reads it.
      });
  };
}
