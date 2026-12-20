import type { UsagePeriod } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { getAccountUsage } from './account-usage';

const RESET_AT = '2027-01-12T00:00:00.000Z';

describe('getAccountUsage with a plan', () => {
  function planUsage(
    percentUsed: number,
    {
      balance = 5_000,
      extraUsageUsd = 0,
      period = 'month',
      resetsAt = RESET_AT,
    }: {
      balance?: number | null;
      extraUsageUsd?: number;
      period?: UsagePeriod;
      resetsAt?: string | null;
    } = {},
  ) {
    return getAccountUsage({
      balance,
      creditsBreakdown: {
        remainingPercent: 50,
        usage: {
          extraUsageUsd,
          included: { percentUsed, period, resetsAt },
        },
      },
      lowCreditThreshold: 500,
    });
  }

  it('shows the share of the plan used, its reset date and extra usage', () => {
    expect(planUsage(27.61, { extraUsageUsd: 59 })).toEqual({
      direction: 'used',
      hasExtraUsage: true,
      percent: 27,
      period: 'month',
      resetAt: RESET_AT,
      status: 'healthy',
    });
  });

  it('says 100% only when the plan is really used up', () => {
    expect(planUsage(99.98, { balance: 1 })).toMatchObject({
      hasExtraUsage: false,
      percent: 99,
      status: 'low',
    });
    expect(planUsage(100, { balance: 0 })).toMatchObject({
      percent: 100,
      status: 'empty',
    });
  });

  it('gives no warning while the balance is unknown', () => {
    expect(planUsage(40, { balance: null })).toMatchObject({
      percent: 40,
      status: 'unknown',
    });
  });

  it('gives no reset date when the plan is ending', () => {
    expect(planUsage(40, { resetsAt: null })).toMatchObject({
      percent: 40,
      resetAt: null,
    });
  });
});

describe('getAccountUsage with a weekly limit', () => {
  function weekUsage(percentUsed: number, balance: number, extraUsageUsd = 0) {
    return getAccountUsage({
      balance,
      creditsBreakdown: {
        remainingPercent: 50,
        usage: {
          extraUsageUsd,
          included: { percentUsed, period: 'week', resetsAt: RESET_AT },
        },
      },
      lowCreditThreshold: 500,
    }).status;
  }

  it('warns from 80% of the week, whatever the wallet threshold says', () => {
    expect(weekUsage(40, 300)).toBe('healthy');
    expect(weekUsage(79.9, 100)).toBe('healthy');
    expect(weekUsage(80, 900)).toBe('low');
    expect(weekUsage(100, 0)).toBe('empty');
  });

  it('follows the wallet once extra usage carries on after the limit', () => {
    expect(weekUsage(100, 5_000, 50)).toBe('healthy');
    expect(weekUsage(100, 300, 3)).toBe('low');
  });
});

describe('getAccountUsage without a plan', () => {
  function packUsage(balance: number | null, remainingPercent?: number) {
    return getAccountUsage({
      balance,
      creditsBreakdown: {
        remainingPercent,
        usage: { extraUsageUsd: 6.2, included: null },
      },
      lowCreditThreshold: 100,
    });
  }

  it('shows what is left and never a reset date', () => {
    expect(packUsage(620, 61.2)).toEqual({
      direction: 'left',
      hasExtraUsage: false,
      percent: 62,
      resetAt: null,
      status: 'healthy',
    });
  });

  it('says 0% only when nothing is left', () => {
    expect(packUsage(1, 0.01)).toMatchObject({ percent: 1, status: 'low' });
    expect(packUsage(0, 0)).toMatchObject({ percent: 0, status: 'empty' });
    expect(packUsage(-50, 0)).toMatchObject({ percent: 0, status: 'empty' });
  });

  it('gives no share when there is nothing to compare with', () => {
    expect(packUsage(620)).toMatchObject({ percent: null, status: 'healthy' });
    expect(
      getAccountUsage({
        balance: 620,
        creditsBreakdown: null,
        lowCreditThreshold: null,
      }),
    ).toMatchObject({ percent: null, status: 'healthy' });
  });
});
