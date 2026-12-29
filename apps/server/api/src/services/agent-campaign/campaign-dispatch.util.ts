import { AgentCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import type { OrchestrationDispatchPlan } from '@api/services/agent-campaign/content-engine.service';
import { traced } from '@libs/tracing/traced';

/**
 * Starts one campaign run. An agent a credit limit leaves nothing is recorded as
 * skipped with the reason: the campaign carries on, and the agent is picked up
 * again by a later cycle.
 */
export const startCampaignDispatch = traced(
  'startCampaignDispatch',
  async (
    plan: Omit<OrchestrationDispatchPlan, 'executionId' | 'skippedReason'>,
    start: () => Promise<{ executionId: string }>,
  ): Promise<OrchestrationDispatchPlan> => {
    try {
      const { executionId } = await start();
      return { ...plan, executionId };
    } catch (error: unknown) {
      if (!(error instanceof AgentCreditLimitError)) throw error;
      return { ...plan, skippedReason: error.message };
    }
  },
);

export function splitCampaignDispatches(plans: OrchestrationDispatchPlan[]): {
  started: OrchestrationDispatchPlan[];
  refused: OrchestrationDispatchPlan[];
} {
  return {
    started: plans.filter((plan) => !plan.skippedReason),
    refused: plans.filter((plan) => plan.skippedReason),
  };
}

export function describeRefusedDispatches(
  refused: ReadonlyArray<
    Pick<OrchestrationDispatchPlan, 'skippedReason' | 'strategyId'>
  >,
): string {
  return `Skipped ${refused.length} agent(s) with no credits left. ${refused
    .map((plan) => `${plan.strategyId}: ${plan.skippedReason}`)
    .join(' ')}`;
}
