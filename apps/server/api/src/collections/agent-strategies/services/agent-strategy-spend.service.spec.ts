import { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { withStrategySpendLock } from '@api/collections/agent-strategies/services/agent-strategy-spend-lock.util';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.mock(
  '@api/collections/agent-strategies/services/agent-strategy-spend-lock.util',
  () => ({
    withStrategySpendLock: vi.fn(
      (_config: unknown, _scope: unknown, run: () => Promise<unknown>) => run(),
    ),
  }),
);

interface Setup {
  config?: Record<string, number>;
  monthlyCreditBudget?: number;
  brandDailyCreditCap?: number;
  /** Per agent of the brand; the first is the one started. */
  spent?: Array<{ day: number; week: number; month: number; held?: number }>;
}

function serviceWith({
  config = {},
  monthlyCreditBudget,
  brandDailyCreditCap,
  spent = [{ day: 0, month: 0, week: 0 }],
}: Setup) {
  const rows = spent.map(({ day, held = 0, month, week }, index) => ({
    daySpent: day,
    monthSpent: month,
    reserved: held,
    strategyId: `agent-${index}`,
    weekSpent: week,
  }));
  return new AgentStrategySpendService(
    asPrismaService({
      $queryRaw: async () => rows,
      agentStrategy: {
        findFirst: async () => ({
          brandId: 'brand',
          config,
          policies: { budgetPolicy: { monthlyCreditBudget } },
        }),
        findMany: async () =>
          rows.map(({ strategyId }) => ({ config: {}, id: strategyId })),
      },
      organizationSetting: {
        findFirst: async () => ({
          agentPolicy: { creditGovernance: { brandDailyCreditCap } },
        }),
      },
    }),
    { get: () => undefined },
  );
}

const start = (service: AgentStrategySpendService, requestedCredits?: number) =>
  service.startWithinLimits({
    organizationId: 'org',
    requestedCredits,
    start: async (creditBudget) => ({ creditBudget }),
    strategyId: 'agent-0',
  });

describe('AgentStrategySpendService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['daily', { config: { dailyCreditBudget: 50 } }, 40],
    [
      'weekly',
      { config: { dailyCreditBudget: 50, weeklyCreditBudget: 40 } },
      20,
    ],
    [
      'monthly',
      { config: { dailyCreditBudget: 50 }, monthlyCreditBudget: 35 },
      5,
    ],
    [
      'brand',
      {
        brandDailyCreditCap: 60,
        config: { dailyCreditBudget: 50 },
        spent: [
          { day: 10, month: 30, week: 20 },
          { day: 25, month: 25, week: 25, held: 10 },
        ],
      },
      15,
    ],
  ] satisfies Array<[string, Setup, number]>)(
    'gives a run what the %s limit leaves when that is least',
    async (_limit, setup, creditBudget) => {
      const service = serviceWith({
        spent: [{ day: 10, month: 30, week: 20 }],
        ...setup,
      });

      await expect(start(service, 45)).resolves.toEqual({ creditBudget });
      await expect(
        service.readRemainingCredits('org', 'agent-0'),
      ).resolves.toBe(creditBudget);
    },
  );

  it('refuses a run, and says so beforehand, when a limit leaves nothing', async () => {
    const service = serviceWith({
      config: { weeklyCreditBudget: 40 },
      spent: [{ day: 0, held: 10, month: 30, week: 30 }],
    });
    const refusal = { isHeldByActiveRuns: true, limit: 'weekly' };

    await expect(start(service)).rejects.toMatchObject(refusal);
    await expect(service.findRefusal('org', 'agent-0')).resolves.toMatchObject(
      refusal,
    );
  });

  it('starts an agent nothing limits as it asked, without waiting for others', async () => {
    const service = serviceWith({
      spent: [{ day: 9_000, month: 9_000, week: 9_000 }],
    });

    await expect(start(service)).resolves.toEqual({ creditBudget: undefined });
    await expect(service.findRefusal('org', 'agent-0')).resolves.toBeNull();
    expect(withStrategySpendLock).not.toHaveBeenCalled();
  });
});
