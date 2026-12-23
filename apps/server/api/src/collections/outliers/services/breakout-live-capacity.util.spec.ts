import { readBreakoutLiveCapacity } from '@api/collections/outliers/services/breakout-live-capacity.util';
import {
  readBreakoutCreditUsage,
  readBreakoutMonthlyUsage,
} from '@api/collections/outliers/services/breakout-monthly-usage.util';
import { Platform, TargetExecutionState } from '@genfeedai/contracts';
import type { BreakoutLiveCapacityInput } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

vi.mock(
  '@api/collections/outliers/services/breakout-monthly-usage.util',
  () => ({
    readBreakoutMonthlyUsage: vi.fn(),
    readBreakoutCreditUsage: vi.fn(),
  }),
);

const input: BreakoutLiveCapacityInput = {
  organizationId: 'org-a',
  brandId: 'brand-a',
  credentialId: 'credential-a',
  platform: Platform.TWITTER,
  strategyId: 'strategy-a',
  nowMs: Date.parse('2026-10-15T12:00:00.000Z'),
};
function fixture() {
  const strategy = {
    config: {
      dailyCreditBudget: 100,
      weeklyCreditBudget: 300,
      creditsUsedThisWeek: 10,
      monthToDateCreditsUsed: 20,
      postsPerWeek: 7,
      publishingCeilingPerWeek: 10,
      readyDraftReserve: 3,
      timezone: 'Europe/Malta',
    },
    policies: {
      budgetPolicy: {
        monthlyCreditBudget: 500,
        perPlatformCaps: [] as Array<{ key: string; creditBudget: number }>,
        perFormatCaps: [] as Array<{ key: string; creditBudget: number }>,
      },
    },
    platforms: [Platform.TWITTER],
  };
  const wallet = { balance: 100, heldAmount: 40, version: 4 };
  const findStrategy = vi.fn(async () => strategy);
  const findWallet = vi.fn(async (): Promise<typeof wallet | null> => wallet);
  const findPosts = vi.fn(async () => [
    {
      id: 'post-a',
      groupId: 'group-a',
      publishedAt: new Date(input.nowMs),
      scheduledDate: null as Date | null,
      targetExecutionState: TargetExecutionState.PUBLISHED,
    },
  ]);
  const links = vi.fn(async () => []);
  const findOutputs = vi.fn(async () => [
    { generationKey: 'generation-1' },
    { generationKey: 'generation-2' },
  ]);
  // Today's settled spend and the runs still in progress, as the ledger and
  // run history hold them.
  const day = {
    spent: [
      {
        id: 'charge-a',
        amount: 5,
        category: 'deduct',
        workflowExecutionId: null,
      },
    ],
    activeRuns: [] as Array<{ id: string; result: unknown }>,
  };
  const tx = {
    creditTransaction: {
      findMany: vi.fn(async (query: { where: { metadata?: unknown } }) =>
        query.where.metadata ? day.spent : [],
      ),
    },
    creditReservation: { findMany: vi.fn(async () => []) },
    workflowExecution: { findMany: vi.fn(async () => day.activeRuns) },
    agentStrategy: { findFirst: findStrategy },
    credential: { findFirst: vi.fn(async () => ({ id: input.credentialId })) },
    brand: { findFirst: vi.fn(async () => ({ id: input.brandId })) },
    organization: {
      findFirst: vi.fn(async () => ({ billingAccountId: 'billing-a' })),
    },
    billingAccount: {
      findFirst: vi.fn(async () => ({ id: 'billing-a', isDeleted: false })),
    },
    billingAccountOrganization: { findMany: links },
    creditBalance: { findFirst: findWallet },
    post: { findMany: findPosts },
    breakoutResponseOutput: {
      findMany: findOutputs,
    },
  } as unknown as Prisma.TransactionClient;
  return {
    tx,
    day,
    strategy,
    wallet,
    findWallet,
    findPosts,
    findStrategy,
    findOutputs,
    links,
  };
}
describe('read-only live breakout capacity evidence', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readBreakoutCreditUsage).mockImplementation(
      async (_tx, snapshot) => ({
        status: 'available',
        periodStart: new Date(snapshot.periodStartMs).toISOString(),
        periodEnd: new Date(snapshot.periodEndMs).toISOString(),
        spentCredits: snapshot.storedUsed,
        heldCredits: 0,
        usedCredits: snapshot.storedUsed,
        ownCredits: 0,
        dimensionUsage: null,
      }),
    );
    vi.mocked(readBreakoutMonthlyUsage).mockImplementation(
      async (_tx, snapshot) => ({
        status: 'available',
        periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-11-01T00:00:00.000Z',
        spentCredits: snapshot.storedMonthlyUsed,
        heldCredits: 0,
        usedCredits: snapshot.storedMonthlyUsed,
        ownCredits: 0,
        dimensionUsage: null,
      }),
    );
  });
  it("subtracts daily spend over the strategy's own day and weekly spend over the UTC week, plus active holds", async () => {
    const h = fixture();
    vi.mocked(readBreakoutCreditUsage).mockImplementation(
      async (_tx, snapshot) => ({
        status: 'available',
        periodStart: new Date(snapshot.periodStartMs).toISOString(),
        periodEnd: new Date(snapshot.periodEndMs).toISOString(),
        spentCredits: snapshot.storedUsed,
        heldCredits: 50,
        usedCredits: snapshot.storedUsed + 50,
        ownCredits: 0,
        dimensionUsage: null,
      }),
    );
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      budget: { remainingDailyCredits: 45, remainingWeeklyCredits: 240 },
    });
    expect(readBreakoutCreditUsage).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        periodStartMs: Date.parse('2026-10-14T22:00:00Z'),
        periodEndMs: Date.parse('2026-10-15T22:00:00Z'),
        storedUsed: 5,
      }),
    );
    expect(readBreakoutCreditUsage).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        periodStartMs: Date.parse('2026-10-12T00:00:00Z'),
        periodEndMs: Date.parse('2026-10-19T00:00:00Z'),
        storedUsed: 10,
      }),
    );
  });
  it('leaves a response only what the rest of the agent has neither spent nor reserved today', async () => {
    const h = fixture();
    h.day.spent = [
      {
        id: 'campaign-charge',
        amount: 30,
        category: 'deduct',
        workflowExecutionId: null,
      },
    ];
    h.day.activeRuns = [
      {
        id: 'run-a',
        result: { inputValues: { request: { creditBudget: 40 } } },
      },
    ];

    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      budget: { remainingDailyCredits: 30 },
    });
  });
  it('subtracts actual monthly spend plus active holds from configured platform/format sub-budgets', async () => {
    const h = fixture();
    h.strategy.policies.budgetPolicy.perPlatformCaps = [
      { key: Platform.TWITTER, creditBudget: 50 },
    ];
    h.strategy.policies.budgetPolicy.perFormatCaps = [
      { key: 'text', creditBudget: 25 },
    ];
    vi.mocked(readBreakoutMonthlyUsage).mockResolvedValue({
      status: 'available',
      periodStart: '2026-10-01T00:00:00Z',
      periodEnd: '2026-11-01T00:00:00Z',
      spentCredits: 20,
      heldCredits: 5,
      usedCredits: 25,
      ownCredits: 0,
      dimensionUsage: {
        platforms: { [Platform.TWITTER]: 25 },
        formats: { text: 25 },
      },
    });
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      capUsageBasis: 'monthly_ledger_and_reservations',
      budget: {
        remainingMonthlyCredits: 475,
        remainingPlatformCredits: 25,
        remainingFormatCredits: { text: 0 },
      },
    });
  });
  it('derives unset weekly and monthly limits from the daily budget', async () => {
    const h = fixture();
    Reflect.deleteProperty(h.strategy.config, 'weeklyCreditBudget');
    Reflect.deleteProperty(
      h.strategy.policies.budgetPolicy,
      'monthlyCreditBudget',
    );
    const result = await readBreakoutLiveCapacity(h.tx, input);
    const base = await readBreakoutLiveCapacity(fixture().tx, input);
    if (result.status !== 'available' || base.status !== 'available')
      throw new Error('expected available capacity');
    // 700 a week instead of 300, and 3,100 for October instead of 500.
    expect(result.budget.remainingWeeklyCredits).toBe(
      Number(base.budget.remainingWeeklyCredits) + 400,
    );
    expect(result.budget.remainingMonthlyCredits).toBe(
      Number(base.budget.remainingMonthlyCredits) + 2600,
    );
  });
  describe('pacing across a funded plan', () => {
    // 2026-10-15 of a 31-day month with a 500 monthly budget: expected spend 241.94.
    const spend = (used: number, own: number) =>
      vi.mocked(readBreakoutMonthlyUsage).mockResolvedValue({
        status: 'available',
        periodStart: '2026-10-01T00:00:00.000Z',
        periodEnd: '2026-11-01T00:00:00.000Z',
        spentCredits: used,
        heldCredits: 0,
        usedCredits: used,
        ownCredits: own,
        dimensionUsage: null,
      });

    it('stops new spend once the month is ahead of its pace', async () => {
      const h = fixture();
      spend(300, 0);
      expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
        budget: { remainingMonthlyCredits: 200, remainingPacingCredits: 0 },
      });
    });

    it('does not refuse the follow-up steps of a plan whose own holds pushed the month past its pace', async () => {
      const h = fixture();
      spend(300, 100);
      expect(
        await readBreakoutLiveCapacity(h.tx, {
          ...input,
          responseId: 'response-a',
        }),
      ).toMatchObject({
        budget: { remainingMonthlyCredits: 200, remainingPacingCredits: 200 },
      });
      expect(readBreakoutMonthlyUsage).toHaveBeenCalledWith(
        h.tx,
        expect.objectContaining({
          ownGenerationKeys: ['generation-1', 'generation-2'],
        }),
      );
    });

    it('still paces a plan whose outside spend is over the pace', async () => {
      const h = fixture();
      spend(400, 100);
      expect(
        await readBreakoutLiveCapacity(h.tx, {
          ...input,
          responseId: 'response-a',
        }),
      ).toMatchObject({ budget: { remainingPacingCredits: 0 } });
    });

    it('reads no plan keys without a response', async () => {
      const h = fixture();
      spend(300, 0);
      await readBreakoutLiveCapacity(h.tx, input);
      expect(h.findOutputs).not.toHaveBeenCalled();
    });
  });

  it('holds unreadable historical ledger allocation without inventing zero spend', async () => {
    const h = fixture();
    vi.mocked(readBreakoutMonthlyUsage).mockResolvedValue({
      status: 'held',
      reason: 'ledger_usage_unavailable',
    });
    expect(await readBreakoutLiveCapacity(h.tx, input)).toEqual({
      status: 'held',
      reason: 'ledger_usage_unavailable',
    });
  });
  it('resolves the real billing scope and subtracts current held funds', async () => {
    const h = fixture();
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      status: 'available',
      walletVersion: 4,
      remainingPublicationSlots: 9,
      budget: {
        availableOrganizationCredits: 60,
        remainingDailyCredits: 95,
        remainingWeeklyCredits: 290,
        remainingMonthlyCredits: 480,
        remainingPacingCredits: 480,
      },
    });
    expect(h.findWallet).toHaveBeenCalledWith({
      where: { billingAccountId: 'billing-a', isDeleted: false },
      orderBy: { createdAt: 'asc' },
      select: { balance: true, heldAmount: true, version: true },
    });
    expect(h.findStrategy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: input.strategyId,
          organizationId: input.organizationId,
          brandId: input.brandId,
          isDeleted: false,
          isActive: true,
        },
      }),
    );
  });
  it('counts a content group once across scheduled and published targets', async () => {
    const h = fixture();
    h.findPosts.mockResolvedValue([
      {
        id: 'post-a',
        groupId: 'group-a',
        publishedAt: new Date(input.nowMs),
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      },
      {
        id: 'post-b',
        groupId: 'group-a',
        publishedAt: new Date(input.nowMs),
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      },
    ]);
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      remainingPublicationSlots: 9,
    });
    expect(h.findPosts).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: input.organizationId,
          brandId: input.brandId,
          agentStrategyId: input.strategyId,
          isDeleted: false,
          parentId: null,
        }),
        take: 1001,
      }),
    );
  });
  it('holds a saturated cadence read instead of guessing unused posting slots', async () => {
    const h = fixture();
    h.findPosts.mockResolvedValue(
      Array.from({ length: 1001 }, (_, index) => ({
        id: `post-${index}`,
        groupId: 'group-a',
        publishedAt: new Date(input.nowMs),
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      })),
    );
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      cadenceTruncated: true,
      remainingPublicationSlots: null,
    });
  });
  it('excludes the canonical current logical group while retaining ungrouped publications', async () => {
    const h = fixture();
    h.findPosts.mockResolvedValue([]);
    expect(
      await readBreakoutLiveCapacity(h.tx, input, {
        postId: 'current-a',
        groupId: 'current-group',
      }),
    ).toMatchObject({ remainingPublicationSlots: 10 });
    expect(h.findPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            { id: { not: 'current-a' } },
            { OR: [{ groupId: null }, { groupId: { not: 'current-group' } }] },
          ],
        }),
      }),
    );
    await readBreakoutLiveCapacity(h.tx, input, {
      postId: 'ungrouped-a',
      groupId: null,
    });
    expect(h.findPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [{ id: { not: 'ungrouped-a' } }],
        }),
      }),
    );
  });
  it('does not add a slot back to clamped zero after the ceiling is lowered below other publications', async () => {
    const h = fixture();
    h.strategy.config.publishingCeilingPerWeek = 1;
    h.strategy.config.postsPerWeek = 1;
    h.findPosts.mockResolvedValue([
      {
        id: 'other-a',
        groupId: 'other-group-a',
        publishedAt: new Date(input.nowMs),
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      },
      {
        id: 'other-b',
        groupId: 'other-group-b',
        publishedAt: new Date(input.nowMs),
        scheduledDate: null,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      },
    ]);
    expect(
      await readBreakoutLiveCapacity(h.tx, input, {
        postId: 'current-a',
        groupId: 'current-group',
      }),
    ).toMatchObject({ remainingPublicationSlots: 0 });
  });
  it('does not invent a period or zero spend for configured dimensional caps', async () => {
    const h = fixture();
    h.strategy.policies.budgetPolicy.perPlatformCaps = [
      { key: Platform.TWITTER, creditBudget: 50 },
    ];
    h.strategy.policies.budgetPolicy.perFormatCaps = [
      { key: 'text', creditBudget: 20 },
    ];
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      capUsageBasis: 'configured_cap_usage_unavailable',
      budget: {
        remainingPlatformCredits: null,
        remainingFormatCredits: { text: null },
      },
    });
  });
  it('preserves ordinary budget pacing rather than borrowing a trend reserve', async () => {
    const h = fixture();
    h.strategy.config.monthToDateCreditsUsed = 400;
    expect(await readBreakoutLiveCapacity(h.tx, input)).toMatchObject({
      budget: { remainingMonthlyCredits: 100, remainingPacingCredits: 0 },
    });
  });
  it('holds invalid caps and missing wallets without creating a balance', async () => {
    const h = fixture();
    h.strategy.policies.budgetPolicy.perFormatCaps = [
      { key: 'unknown-format', creditBudget: 20 },
    ];
    expect(await readBreakoutLiveCapacity(h.tx, input)).toEqual({
      status: 'held',
      reason: 'policy_unreadable',
    });
    expect(h.findWallet).not.toHaveBeenCalled();
    h.strategy.policies.budgetPolicy.perFormatCaps = [];
    h.findWallet.mockResolvedValue(null);
    expect(await readBreakoutLiveCapacity(h.tx, input)).toEqual({
      status: 'held',
      reason: 'wallet_unavailable',
    });
  });
  it('never widens the source account to another strategy platform', async () => {
    const h = fixture();
    h.strategy.platforms = [];
    expect(await readBreakoutLiveCapacity(h.tx, input)).toEqual({
      status: 'held',
      reason: 'account_unavailable',
    });
    expect(h.findWallet).not.toHaveBeenCalled();
  });
});
