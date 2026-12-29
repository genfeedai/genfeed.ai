import { getSubscriptionCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import {
  computeCreditUsage,
  getPlanUsagePeriod,
  readCreditUsage,
} from '@api/collections/credits/services/credit-usage-summary.util';
import {
  CreditTransactionCategory,
  SubscriptionPlan,
  SubscriptionStatus,
} from '@genfeedai/contracts';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

const resetsAt = new Date('2026-04-01T09:00:00.000Z');

const plan = (planCredits: number, retainedCredits = 0) => ({
  period: 'month' as const,
  planCredits,
  resetsAt,
  expiredCredits: 0,
  retainedCredits,
});

describe('getPlanUsagePeriod', () => {
  const read = (
    subscription: {
      cancelAtPeriodEnd?: boolean;
      plan?: string;
      status?: string;
    } | null,
  ) =>
    getPlanUsagePeriod({
      cycleWindow: subscription
        ? getSubscriptionCycleWindow({
            ...subscription,
            currentPeriodEnd: resetsAt,
            currentPeriodStart: new Date('2026-03-01T09:00:00.000Z'),
          })
        : null,
      planCredits: 1900,
      subscription,
    });

  it.each([
    [SubscriptionPlan.MONTHLY, SubscriptionStatus.ACTIVE, 'month'],
    [SubscriptionPlan.MONTHLY, SubscriptionStatus.TRIALING, 'month'],
    [SubscriptionPlan.YEARLY, SubscriptionStatus.ACTIVE, 'year'],
  ])('reads a %s plan that is %s as a %s', (planName, status, period) => {
    expect(read({ plan: planName, status })).toEqual({
      period,
      planCredits: 1900,
      resetsAt,
    });
  });

  it.each([
    [SubscriptionPlan.MONTHLY, SubscriptionStatus.CANCELLED],
    [SubscriptionPlan.MONTHLY, SubscriptionStatus.PAST_DUE],
    [SubscriptionPlan.PAYG, SubscriptionStatus.ACTIVE],
    [SubscriptionPlan.LIFETIME, SubscriptionStatus.ACTIVE],
    [SubscriptionPlan.ENTERPRISE, SubscriptionStatus.ACTIVE],
  ])('has no period for a %s plan that is %s', (planName, status) => {
    expect(read({ plan: planName, status })).toBeNull();
  });

  it('has no reset date when the plan ends with its period', () => {
    expect(
      read({
        cancelAtPeriodEnd: true,
        plan: SubscriptionPlan.MONTHLY,
        status: SubscriptionStatus.ACTIVE,
      }),
    ).toEqual({ period: 'month', planCredits: 1900, resetsAt: null });
  });

  it('has no period without a subscription', () => {
    expect(read(null)).toBeNull();
  });
});

describe('computeCreditUsage', () => {
  it('reports no reset date for a plan that is ending', () => {
    expect(
      computeCreditUsage({
        plan: { ...plan(1000), resetsAt: null },
        wallet: { available: 750, earned: 0 },
      }).included,
    ).toEqual({ percentUsed: 25, period: 'month', resetsAt: null });
  });

  it('reports plan usage apart from bought and earned balances', () => {
    expect(
      computeCreditUsage({
        plan: plan(1000, 500),
        wallet: { available: 1300, earned: 50 },
      }),
    ).toEqual({
      extraUsageUsd: 5.5,
      included: {
        percentUsed: 25,
        period: 'month',
        resetsAt: '2026-04-01T09:00:00.000Z',
      },
    });
  });

  it('is fully used once only extra usage is left', () => {
    expect(
      computeCreditUsage({
        plan: plan(1000, 200),
        wallet: { available: 200, earned: 0 },
      }),
    ).toMatchObject({ extraUsageUsd: 2, included: { percentUsed: 100 } });
  });

  it('never leaves 0 to 100 or shows a negative balance', () => {
    expect(
      computeCreditUsage({
        plan: plan(1000),
        wallet: { available: 1400, earned: 0 },
      }).included?.percentUsed,
    ).toBe(0);
    expect(
      computeCreditUsage({
        plan: plan(1000),
        wallet: { available: -40, earned: 0 },
      }),
    ).toMatchObject({ extraUsageUsd: 0, included: { percentUsed: 100 } });
  });

  it('shows the whole balance as extra usage without a plan or a known allocation', () => {
    const wallet = { available: 1234.5, earned: 100 };
    const expected = { extraUsageUsd: 12.35, included: null };
    expect(computeCreditUsage({ plan: null, wallet })).toEqual(expected);
    expect(computeCreditUsage({ plan: plan(0), wallet })).toEqual(expected);
  });
});

describe('readCreditUsage', () => {
  it('counts the plan usage of every organization on a shared wallet', async () => {
    const ownReset = {
      amount: 100,
      createdAt: new Date(),
      id: 'reset_1',
      metadata: {
        planEndsAt: '2999-01-01T00:00:00.000Z',
        planShares: [
          {
            amount: 100,
            endsAt: '2999-01-15T00:00:00.000Z',
            granted: 100,
            organizationId: 'org_2',
          },
        ],
      },
      organizationId: 'org_1',
      source: SubscriptionPlan.MONTHLY,
    };
    const tx = {
      billingAccount: { findFirst: async () => ({ id: 'ba_1' }) },
      creditTransaction: {
        findMany: async ({ where }: { where: { category: string } }) =>
          where.category === CreditTransactionCategory.RESET ? [ownReset] : [],
      },
      organization: {
        findFirst: async () => ({ billingAccountId: 'ba_1', id: 'org_1' }),
      },
    };
    const prisma = asPrismaService({
      $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
        await run(tx),
    });

    const usage = await readCreditUsage({
      organizationId: 'org_1',
      planPeriod: { period: 'month', planCredits: 100, resetsAt },
      prisma,
      readWallet: async () => ({ available: 150, earned: 0 }),
    });

    // 150 of the 200 granted to both plans are left.
    expect(usage).toMatchObject({
      extraUsageUsd: 0,
      included: { percentUsed: 25 },
    });
  });

  describe('when the last reset granted one week', () => {
    const lastWeekEndsAt = '2999-02-01T00:00:00.000Z';
    const earlierWeekEndsAt = '2999-01-22T00:00:00.000Z';

    const readIncluded = async (input: {
      planResetsAt: Date | null;
      weekEndsAt: string;
    }) => {
      const weeklyReset = {
        amount: 25,
        createdAt: new Date(),
        id: 'reset_1',
        metadata: {
          usageWeek: {
            monthlyCredits: 100,
            periodEndAt: lastWeekEndsAt,
            periodMonths: 1,
            periodStartAt: '2999-01-01T00:00:00.000Z',
            stripeSubscriptionId: 'sub_1',
            weekEndsAt: input.weekEndsAt,
          },
        },
        organizationId: 'org_1',
        source: SubscriptionPlan.MONTHLY,
      };
      const tx = {
        billingAccount: { findFirst: async () => ({ id: 'ba_1' }) },
        creditTransaction: {
          findMany: async ({ where }: { where: { category: string } }) =>
            where.category === CreditTransactionCategory.RESET
              ? [weeklyReset]
              : [],
        },
        organization: {
          findFirst: async () => ({ billingAccountId: 'ba_1', id: 'org_1' }),
        },
      };
      const usage = await readCreditUsage({
        organizationId: 'org_1',
        planPeriod: {
          period: 'month',
          planCredits: 100,
          resetsAt: input.planResetsAt,
        },
        prisma: asPrismaService({
          $transaction: async (run: (client: typeof tx) => Promise<unknown>) =>
            await run(tx),
        }),
        readWallet: async () => ({ available: 25, earned: 0 }),
      });
      return usage.included;
    };

    it('shows the next week to a cancelled plan that still has one', async () => {
      expect(
        await readIncluded({
          planResetsAt: null,
          weekEndsAt: earlierWeekEndsAt,
        }),
      ).toMatchObject({ period: 'week', resetsAt: earlierWeekEndsAt });
    });

    it('promises no reset in the last week of a cancelled plan', async () => {
      expect(
        await readIncluded({ planResetsAt: null, weekEndsAt: lastWeekEndsAt }),
      ).toMatchObject({ period: 'week', resetsAt: null });
    });

    it('shows the renewal in the last week of a plan that renews', async () => {
      expect(
        await readIncluded({
          planResetsAt: new Date(lastWeekEndsAt),
          weekEndsAt: lastWeekEndsAt,
        }),
      ).toMatchObject({ period: 'week', resetsAt: lastWeekEndsAt });
    });
  });
});
