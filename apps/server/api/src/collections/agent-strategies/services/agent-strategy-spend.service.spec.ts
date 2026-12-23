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
          rows
            .slice(1)
            .map(({ strategyId }) => ({ config: {}, id: strategyId })),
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
    await expect(service.readCreditState('org', 'agent-0')).resolves.toBe(
      'held',
    );
  });

  it('starts an agent nothing limits as it asked, without waiting for others', async () => {
    const service = serviceWith({
      spent: [{ day: 9_000, month: 9_000, week: 9_000 }],
    });

    await expect(start(service)).resolves.toEqual({ creditBudget: undefined });
    await expect(service.readCreditState('org', 'agent-0')).resolves.toBe(
      'free',
    );
    expect(withStrategySpendLock).not.toHaveBeenCalled();
  });

  const DAILY = { config: { dailyCreditBudget: 40 } };
  const WEEKLY = { config: { dailyCreditBudget: 40, weeklyCreditBudget: 60 } };
  const MONTHLY = {
    config: { dailyCreditBudget: 40, weeklyCreditBudget: 200 },
    monthlyCreditBudget: 90,
  };
  const BRAND = { brandDailyCreditCap: 50, config: { dailyCreditBudget: 40 } };
  const idle = { day: 0, month: 0, week: 0 };

  it.each([
    ['free', 'something is left of the day', DAILY, [{ ...idle, held: 30 }]],
    ['held', 'a run holds the rest of the day', DAILY, [{ ...idle, held: 40 }]],
    ['used_up', 'the day is spent', DAILY, [{ ...idle, day: 40, held: 5 }]],
    [
      'held',
      'a run holds the rest of the week',
      WEEKLY,
      [{ day: 0, held: 10, month: 50, week: 50 }],
    ],
    ['used_up', 'the week is spent', WEEKLY, [{ day: 0, month: 60, week: 60 }]],
    [
      'held',
      'a run holds the rest of the month',
      MONTHLY,
      [{ day: 0, held: 10, month: 80, week: 0 }],
    ],
    ['used_up', 'the month is spent', MONTHLY, [{ ...idle, month: 90 }]],
    [
      'held',
      "another agent's run holds the rest of the brand's day",
      BRAND,
      [idle, { day: 20, held: 30, month: 20, week: 20 }],
    ],
    [
      'used_up',
      "another agent spent the brand's day",
      BRAND,
      [idle, { day: 50, month: 50, week: 50 }],
    ],
    [
      'used_up',
      'the day is only held but the week is spent',
      WEEKLY,
      [{ day: 0, held: 40, month: 60, week: 60 }],
    ],
  ] satisfies Array<[string, string, Setup, Setup['spent']]>)(
    'is %s when %s (#14337)',
    async (state, _why, setup, spent) => {
      await expect(
        serviceWith({ ...setup, spent }).readCreditState('org', 'agent-0'),
      ).resolves.toBe(state);
    },
  );
});
