import { AgentDailyCreditLimitError } from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import type { OrchestrationDispatchPlan } from '@api/services/agent-campaign/content-engine.service';
import { traced } from '@libs/tracing/traced';

/**
 * Starts one campaign run. An agent with nothing left of its day is recorded as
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
      if (!(error instanceof AgentDailyCreditLimitError)) throw error;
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

export function describeRefusedDispatches(strategyIds: string[]): string {
  return `Skipped ${strategyIds.length} agent(s) with no daily credits left; they resume the next day: ${strategyIds.join(', ')}.`;
}
