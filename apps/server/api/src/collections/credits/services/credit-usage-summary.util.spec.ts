import { getSubscriptionCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import {
  computeCreditUsage,
  getPlanUsagePeriod,
} from '@api/collections/credits/services/credit-usage-summary.util';
import { SubscriptionPlan, SubscriptionStatus } from '@genfeedai/contracts';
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
