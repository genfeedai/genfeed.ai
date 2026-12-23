import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { ProactiveDispatchOwnership } from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import type { AgentAutopilotScheduleService } from '@api/collections/workflows/services/agent-autopilot-schedule.service';
import type {
  AgentStrategyConfig,
  AgentStrategySnapshot,
} from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { DEFAULT_AGENT_MIN_CREDIT_THRESHOLD } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

type ProactiveBudgetDependencies = {
  creditsUtilsService: CreditsUtilsService;
  schedule: AgentAutopilotScheduleService;
  spend: AgentStrategySpendService;
};

/**
 * The most a proactive run may spend now, or null when the run is skipped or
 * the agent is paused, with its next run already scheduled.
 */
export const resolveProactiveDispatchBudget = traced(
  'resolveProactiveDispatchBudget',
  async (
    dependencies: ProactiveBudgetDependencies,
    strategy: AgentStrategySnapshot,
    config: AgentStrategyConfig,
    ownership?: ProactiveDispatchOwnership,
  ): Promise<number | null> => {
    const { creditsUtilsService, schedule, spend } = dependencies;
    const organizationId = strategy.organizationId;
    const strategyId = strategy.id;
    const skipUntilNextRun = async (): Promise<null> => {
      await schedule.scheduleNextRun(
        strategyId,
        organizationId,
        config.runFrequency,
        undefined,
        ownership,
      );
      return null;
    };

    // A scheduled run needs a daily budget of its own; other limits only lower it.
    if ((config.dailyCreditBudget ?? 0) <= 0) return skipUntilNextRun();
    const remainingCredits = await spend.readRemainingCredits(
      organizationId,
      strategyId,
    );
    ownership?.assertOwned();
    if (remainingCredits === null || remainingCredits <= 0)
      return skipUntilNextRun();

    const orgBalance =
      await creditsUtilsService.getOrganizationCreditsBalance(organizationId);

    ownership?.assertOwned();
    const minCreditThreshold =
      config.minCreditThreshold ?? DEFAULT_AGENT_MIN_CREDIT_THRESHOLD;
    if (orgBalance < minCreditThreshold) {
      await schedule.pauseForLowCredits(
        strategy,
        config.runFrequency,
        ownership,
      );
      return null;
    }
    if (config.pauseReason) {
      await schedule.resumeAfterLowCredits(
        strategyId,
        organizationId,
        ownership,
      );
    }

    const remainingBudget = Math.min(remainingCredits, orgBalance);
    if (!Number.isFinite(remainingBudget) || remainingBudget <= 0)
      return skipUntilNextRun();
    return remainingBudget;
  },
);
