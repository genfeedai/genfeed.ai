import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { ProactiveDispatchOwnership } from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import type { AgentAutopilotScheduleService } from '@api/collections/workflows/services/agent-autopilot-schedule.service';
import type {
  AgentStrategyConfig,
  AgentStrategySnapshot,
} from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  DEFAULT_AGENT_MIN_CREDIT_THRESHOLD,
  resolveWeeklyCreditBudget,
} from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

type ProactiveBudgetDependencies = {
  creditsUtilsService: CreditsUtilsService;
  organizationSettingsService: OrganizationSettingsService;
  prisma: PrismaService;
  schedule: AgentAutopilotScheduleService;
  spend: AgentStrategySpendService;
};

async function getBrandCreditsUsedToday(
  prisma: PrismaService,
  organizationId: string,
  brandId: string,
): Promise<number> {
  // sql-risk-audit: ignore unbounded-read -- the agents a person set up for one brand; a cut-off list would understate the brand's spend.
  const strategies = await prisma.agentStrategy.findMany({
    select: { config: true },
    where: scopedWhere(organizationId, { brandId }),
  });

  return strategies.reduce((sum, strategy) => {
    const config = (strategy.config ?? {}) as AgentStrategyConfig;
    return (
      sum + Math.max(config.creditsUsedToday ?? 0, config.dailyCreditsUsed ?? 0)
    );
  }, 0);
}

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
    const {
      creditsUtilsService,
      organizationSettingsService,
      prisma,
      schedule,
      spend,
    } = dependencies;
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

    const organizationSettings =
      await organizationSettingsService.findOneSelect(
        { organizationId },
        { agentPolicy: true },
      );
    ownership?.assertOwned();
    const orgAgentDailyCap =
      organizationSettings?.agentPolicy?.creditGovernance
        ?.agentDailyCreditCap ?? null;
    const brandDailyCap =
      organizationSettings?.agentPolicy?.creditGovernance
        ?.brandDailyCreditCap ?? null;

    const dailyCreditBudget = config.dailyCreditBudget ?? 0;
    const weeklyCreditBudget = resolveWeeklyCreditBudget(
      dailyCreditBudget,
      config.weeklyCreditBudget,
    );
    const effectiveDailyBudget =
      orgAgentDailyCap !== null
        ? Math.min(dailyCreditBudget, orgAgentDailyCap)
        : dailyCreditBudget;

    const { committedCredits } = await spend.readDailySpend(
      organizationId,
      strategyId,
      config.timezone,
    );
    ownership?.assertOwned();
    if (committedCredits >= effectiveDailyBudget) return skipUntilNextRun();

    const creditsUsedThisWeek = config.creditsUsedThisWeek ?? 0;
    if (creditsUsedThisWeek >= weeklyCreditBudget) return skipUntilNextRun();

    let brandRemainingBudget = Number.POSITIVE_INFINITY;
    if (brandDailyCap !== null && strategy.brandId) {
      const brandCreditsUsedToday = await getBrandCreditsUsedToday(
        prisma,
        organizationId,
        strategy.brandId,
      );

      ownership?.assertOwned();
      brandRemainingBudget = brandDailyCap - brandCreditsUsedToday;
      if (brandCreditsUsedToday >= brandDailyCap) return skipUntilNextRun();
    }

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

    const remainingBudget = Math.min(
      effectiveDailyBudget - committedCredits,
      weeklyCreditBudget - creditsUsedThisWeek,
      brandRemainingBudget,
      orgBalance,
    );
    if (!Number.isFinite(remainingBudget) || remainingBudget <= 0)
      return skipUntilNextRun();
    return remainingBudget;
  },
);
