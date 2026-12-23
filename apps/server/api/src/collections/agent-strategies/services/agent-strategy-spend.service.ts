import {
  readStrategiesSpend,
  readStrategySpend,
  type StrategySpend,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import {
  AgentCreditLimitError,
  type CreditLimitUsage,
  findCreditRefusal,
  pairLimitsWithSpend,
  resolveRemainingCredits,
  resolveStrategyCreditLimits,
  type StrategyCreditLimits,
} from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { withStrategySpendLock } from '@api/collections/agent-strategies/services/agent-strategy-spend-lock.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

interface StrategySpendAdmissionRequest<T> {
  organizationId: string;
  strategyId: string;
  /** The budget the run would carry if the limits left room for it. */
  requestedCredits?: number;
  /** Starts the run; the budget it receives is what it must be held to. */
  start: (creditBudget: number | undefined) => Promise<T>;
}

interface StrategyLimitSettings {
  limits: StrategyCreditLimits;
  timezone?: string;
  /** The brand's daily cap, when both exist. */
  brand: { id: string; dailyCap: number } | null;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readTimezone(config: unknown): { timezone?: string } {
  const { timezone } = record(config);
  return typeof timezone === 'string' ? { timezone } : {};
}

function isUnlimited({ limits, brand }: StrategyLimitSettings): boolean {
  return (
    brand === null && Object.values(limits).every((limit) => limit === null)
  );
}

/** The one credit-limit check every run of a strategy goes through. */
@Traced()
@Injectable()
export class AgentStrategySpendService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ConfigService)
    private readonly databaseConfig: { get(key: string): string | undefined },
  ) {}

  readSpend(
    organizationId: string,
    strategy: { id: string; timezone?: string },
    excludeRunId?: string,
  ): Promise<StrategySpend> {
    return readStrategySpend(this.prisma, strategy, {
      excludeRunId,
      organizationId,
    });
  }

  /** What a run started now could be given; null when nothing limits it. */
  async readRemainingCredits(
    organizationId: string,
    strategyId: string,
  ): Promise<number | null> {
    return resolveRemainingCredits(
      await this.readUsages(
        organizationId,
        strategyId,
        await this.readSettings(organizationId, strategyId),
      ),
    );
  }

  /** Why a run started now would be refused, or null when it would not be. */
  async findRefusal(
    organizationId: string,
    strategyId: string,
  ): Promise<AgentCreditLimitError | null> {
    const refusal = findCreditRefusal(
      await this.readUsages(
        organizationId,
        strategyId,
        await this.readSettings(organizationId, strategyId),
      ),
    );
    return refusal && new AgentCreditLimitError(strategyId, refusal);
  }

  /**
   * Starts a run with its budget held to the smallest remainder of its
   * strategy's daily, weekly and monthly limits and its brand's daily limit.
   * The next run under the same limits is admitted only once this one is
   * queued, so it sees this budget as taken.
   *
   * @throws AgentCreditLimitError when nothing is left.
   */
  async startWithinLimits<T>(
    request: StrategySpendAdmissionRequest<T>,
  ): Promise<T> {
    const { organizationId, strategyId, requestedCredits, start } = request;
    const settings = await this.readSettings(organizationId, strategyId);
    if (isUnlimited(settings)) return start(requestedCredits);

    return withStrategySpendLock(
      this.databaseConfig,
      { brandId: settings.brand?.id, organizationId, strategyId },
      async () => {
        const usages = await this.readUsages(
          organizationId,
          strategyId,
          settings,
        );
        const refusal = findCreditRefusal(usages);
        if (refusal) throw new AgentCreditLimitError(strategyId, refusal);
        const remaining = resolveRemainingCredits(usages);
        return start(
          remaining === null
            ? requestedCredits
            : Math.min(requestedCredits ?? remaining, remaining),
        );
      },
    );
  }

  private async readUsages(
    organizationId: string,
    strategyId: string,
    settings: StrategyLimitSettings,
  ): Promise<CreditLimitUsage[]> {
    if (isUnlimited(settings)) return [];
    const spend = await this.readSpend(organizationId, {
      id: strategyId,
      timezone: settings.timezone,
    });
    return [
      ...pairLimitsWithSpend(settings.limits, spend),
      ...(await this.readBrandUsage(organizationId, settings)),
    ];
  }

  /** The brand's day is the sum of each of its agents' own day. */
  private async readBrandUsage(
    organizationId: string,
    { brand }: StrategyLimitSettings,
  ): Promise<CreditLimitUsage[]> {
    if (!brand) return [];
    // sql-risk-audit: ignore unbounded-read -- the agents a person set up for one brand; a cut-off list would understate the brand's spend.
    const strategies = await this.prisma.agentStrategy.findMany({
      select: { config: true, id: true },
      where: scopedWhere(organizationId, { brandId: brand.id }),
    });
    const spends = await readStrategiesSpend(
      this.prisma,
      strategies.map(({ config, id }) => ({ id, ...readTimezone(config) })),
      { organizationId },
    );
    const days = [...spends.values()].map(({ day }) => day);
    return [
      {
        kind: 'brand',
        limit: brand.dailyCap,
        spentCredits: days.reduce((sum, day) => sum + day.spentCredits, 0),
        committedCredits: days.reduce(
          (sum, day) => sum + day.committedCredits,
          0,
        ),
      },
    ];
  }

  private async readSettings(
    organizationId: string,
    strategyId: string,
  ): Promise<StrategyLimitSettings> {
    const [strategy, settings] = await Promise.all([
      this.prisma.agentStrategy.findFirst({
        where: scopedWhere(organizationId, { id: strategyId }),
        select: { brandId: true, config: true, policies: true },
      }),
      this.prisma.organizationSetting.findFirst({
        where: { organizationId },
        select: { agentPolicy: true },
      }),
    ]);
    const config = record(strategy?.config);
    const budgetPolicy = record(record(strategy?.policies).budgetPolicy);
    const governance = record(record(settings?.agentPolicy).creditGovernance);
    const brandCap = governance.brandDailyCreditCap;
    return {
      brand:
        strategy?.brandId && typeof brandCap === 'number'
          ? { dailyCap: brandCap, id: strategy.brandId }
          : null,
      limits: resolveStrategyCreditLimits({
        dailyCreditBudget: config.dailyCreditBudget,
        monthlyCreditBudget: budgetPolicy.monthlyCreditBudget,
        organizationAgentDailyCap: governance.agentDailyCreditCap,
        weeklyCreditBudget: config.weeklyCreditBudget,
      }),
      ...readTimezone(config),
    };
  }
}
