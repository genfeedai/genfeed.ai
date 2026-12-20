import { describe, expect, it } from 'vitest';
import { getAccountUsage } from './account-usage';

const RESET_AT = '2027-01-12T00:00:00.000Z';

function planUsage(
  balance: number | null,
  cycleUsed: number,
  planLimit = 5_900,
) {
  return getAccountUsage({
    balance,
    creditsBreakdown: {
      cycleUsed,
      planLimit,
      remainingPercent: 50,
      usageResetAt: RESET_AT,
    },
    lowCreditThreshold: 500,
  });
}

describe('getAccountUsage with a plan', () => {
  it('counts spend even when extra usage keeps the wallet above the plan', () => {
    expect(planUsage(10_171, 1_629)).toEqual({
      direction: 'used',
      hasExtraUsage: true,
      percent: 27,
      resetAt: RESET_AT,
      status: 'healthy',
    });
  });

  it('caps usage at the plan and leaves the rest as extra', () => {
    expect(planUsage(3_000, 8_000)).toMatchObject({
      hasExtraUsage: true,
      percent: 100,
    });
  });

  it('follows the wallet when it holds less than the ledger implies', () => {
    expect(planUsage(590, 0)).toMatchObject({
      hasExtraUsage: false,
      percent: 90,
    });
  });

  it('keeps a whole percent whole', () => {
    expect(planUsage(42, 0, 100)).toMatchObject({ percent: 58 });
  });

  it('says 100% only when the plan is really used up', () => {
    expect(planUsage(1, 5_899)).toMatchObject({ percent: 99, status: 'low' });
    expect(planUsage(0, 5_900)).toMatchObject({
      percent: 100,
      status: 'empty',
    });
  });

  // A hold settled after a plan renewal left the balance under it (#11770):
  // the wallet owes credits, and the share must not invent any.
  it('reads a wallet in debt as used up, with no extra usage', () => {
    expect(planUsage(-50, 0)).toMatchObject({
      hasExtraUsage: false,
      percent: 100,
      status: 'empty',
    });
  });

  it('gives no share while the balance is unknown', () => {
    expect(planUsage(null, 10)).toMatchObject({
      hasExtraUsage: false,
      percent: null,
      status: 'unknown',
    });
  });

  it('gives no reset date when the plan does not reset', () => {
    expect(
      getAccountUsage({
        balance: 10,
        creditsBreakdown: { cycleUsed: 0, planLimit: 10 },
        lowCreditThreshold: null,
      }).resetAt,
    ).toBeNull();
  });
});

describe('getAccountUsage without a plan', () => {
  function packUsage(balance: number | null, remainingPercent?: number) {
    return getAccountUsage({
      balance,
      creditsBreakdown: {
        planLimit: 0,
        remainingPercent,
        usageResetAt: RESET_AT,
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
