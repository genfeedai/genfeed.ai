import {
  AgentDailyCreditLimitError,
  readStrategyDailySpend,
  resolveStrategyDailyLimit,
  type StrategyCreditState,
  type StrategyDailySpend,
  type StrategySpendAdmissionRequest,
  syncStrategyDailySpend,
} from '@api/collections/agent-strategies/services/agent-strategy-daily-spend.util';
import { withStrategySpendLock } from '@api/collections/agent-strategies/services/agent-strategy-spend-lock.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The one daily-limit check every run of a strategy goes through. */
@Traced()
@Injectable()
export class AgentStrategySpendService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ConfigService)
    private readonly databaseConfig: { get(key: string): string | undefined },
  ) {}

  readDailySpend(
    organizationId: string,
    strategyId: string,
    timezone?: string,
  ): Promise<StrategyDailySpend> {
    return readStrategyDailySpend(this.prisma, {
      organizationId,
      strategyId,
      timezone,
    });
  }

  /** Whether a run started now would be given anything, and if not, why. */
  async readCreditState(
    organizationId: string,
    strategyId: string,
  ): Promise<StrategyCreditState> {
    const { limit, timezone } = await this.readLimit(
      organizationId,
      strategyId,
    );
    if (limit === null) return 'free';
    const spend = await this.readDailySpend(
      organizationId,
      strategyId,
      timezone,
    );
    if (spend.spentCredits >= limit) return 'used_up';
    return spend.committedCredits < limit ? 'free' : 'held';
  }

  /**
   * Starts a run with its budget held to what is left of the day. The next run
   * of this strategy is admitted only once this one is queued, so it sees this
   * budget as taken.
   *
   * @throws AgentDailyCreditLimitError when nothing is left.
   */
  async startWithinDailyLimit<T>(
    request: StrategySpendAdmissionRequest<T>,
  ): Promise<T> {
    const { organizationId, strategyId, requestedCredits, start } = request;
    const { limit } = await this.readLimit(organizationId, strategyId);
    if (limit === null) return start(requestedCredits);

    return withStrategySpendLock(
      this.databaseConfig,
      organizationId,
      strategyId,
      async () => {
        const spend = await this.prisma.$transaction((transaction) =>
          syncStrategyDailySpend(transaction, { organizationId, strategyId }),
        );
        const remaining = limit - (spend?.committedCredits ?? 0);
        if (remaining <= 0) throw new AgentDailyCreditLimitError(strategyId);
        return start(Math.min(requestedCredits ?? remaining, remaining));
      },
    );
  }

  private async readLimit(
    organizationId: string,
    strategyId: string,
  ): Promise<{ limit: number | null; timezone?: string }> {
    const [strategy, settings] = await Promise.all([
      this.prisma.agentStrategy.findFirst({
        where: scopedWhere(organizationId, { id: strategyId }),
        select: { config: true },
      }),
      this.prisma.organizationSetting.findFirst({
        where: { organizationId },
        select: { agentPolicy: true },
      }),
    ]);
    const config = record(strategy?.config);
    const governance = record(record(settings?.agentPolicy).creditGovernance);
    return {
      limit: resolveStrategyDailyLimit(
        config.dailyCreditBudget,
        governance.agentDailyCreditCap,
      ),
      ...(typeof config.timezone === 'string'
        ? { timezone: config.timezone }
        : {}),
    };
  }
}
