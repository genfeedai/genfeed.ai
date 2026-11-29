import { computeCycleCredits } from '@api/collections/credits/services/credit-cycle-metrics.util';
import { REFERRAL_REWARD_REVERSAL_REFERENCE_TYPE } from '@genfeedai/contracts/constants';

describe('computeCycleCredits', () => {
  it('counts only spend since the latest reset, net of refunds', () => {
    expect(
      computeCycleCredits(100, [
        { amount: 50, balanceAfter: 50, category: 'deduct' },
        { amount: 5900, balanceAfter: 5900, category: 'reset' },
        { amount: 4000, balanceAfter: 9900, category: 'add' },
        { amount: 1500, balanceAfter: 8400, category: 'deduct' },
        { amount: 300, balanceAfter: 8700, category: 'refund' },
        { amount: 20, balanceAfter: 8700, category: 'byok-usage' },
      ]),
    ).toEqual({ cycleTotal: 9_900, cycleUsed: 1_200 });
  });

  it('does not count a referral reward reversal as usage', () => {
    expect(
      computeCycleCredits(0, [
        { amount: 100, balanceAfter: 900, category: 'deduct' },
        {
          amount: 500,
          balanceAfter: 400,
          category: 'deduct',
          referenceType: REFERRAL_REWARD_REVERSAL_REFERENCE_TYPE,
        },
      ]).cycleUsed,
    ).toBe(100);
  });

  it('counts credits sent to another organization as used this cycle', () => {
    expect(
      computeCycleCredits(0, [
        { amount: 100, balanceAfter: 100, category: 'reset' },
        { amount: 10, balanceAfter: 90, category: 'deduct' },
        { amount: 25, balanceAfter: 65, category: 'transfer-out' },
        { amount: 15, balanceAfter: 80, category: 'transfer-in' },
      ]),
    ).toEqual({ cycleTotal: 115, cycleUsed: 35 });
  });

  it('falls back to the balance before the cycle when there was no reset', () => {
    expect(
      computeCycleCredits(700, [
        { amount: 100, balanceAfter: 600, category: 'deduct' },
      ]),
    ).toEqual({ cycleTotal: 700, cycleUsed: 100 });
  });

  it('never reports negative usage when refunds outweigh spend', () => {
    expect(
      computeCycleCredits(0, [
        { amount: 40, balanceAfter: 40, category: 'refund' },
      ]).cycleUsed,
    ).toBe(0);
  });

  it('keeps total minus used equal to the balance the wallet holds', () => {
    const base = 5_900;
    const ledger = [
      { amount: base, balanceAfter: base, category: 'reset' },
      { amount: 2_000, balanceAfter: 3_900, category: 'deduct' },
      { amount: 22, balanceAfter: 3_922, category: 'refund' },
      { amount: 100, balanceAfter: 3_822, category: 'transfer-out' },
      { amount: 300, balanceAfter: 3_522, category: 'expire' },
      {
        amount: 50,
        balanceAfter: 3_472,
        category: 'deduct',
        referenceType: REFERRAL_REWARD_REVERSAL_REFERENCE_TYPE,
      },
    ];
    const { cycleTotal, cycleUsed } = computeCycleCredits(0, ledger);

    expect(cycleTotal - cycleUsed).toBe(ledger[ledger.length - 1].balanceAfter);
  });

  it('counts a refund of a spend from before the cycle as credits received', () => {
    const { cycleTotal, cycleUsed } = computeCycleCredits(0, [
      { amount: 1_000, balanceAfter: 1_000, category: 'reset' },
      { amount: 40, balanceAfter: 1_040, category: 'refund' },
    ]);

    expect(cycleUsed).toBe(0);
    expect(cycleTotal).toBe(1_040);
  });
});
