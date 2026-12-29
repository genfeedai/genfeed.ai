import { ActivitySource } from '@genfeedai/contracts';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computeRetainedGrants,
  nonPlanGrant,
  type RetainedCreditGrant,
  readRetainedGrants,
  totalRetained,
} from './credit-reset-retention.util';

const now = new Date('2026-11-28T12:00:00Z');
const later = '2027-06-01T00:00:00.000Z';
const sooner = '2026-12-31T00:00:00.000Z';
const past = '2026-11-01T00:00:00.000Z';

const topUp = (amount: number, expiresAt?: string) => ({
  amount,
  metadata: expiresAt ? { expiresAt } : {},
  source: ActivitySource.PAY_AS_YOU_GO,
});

describe('nonPlanGrant', () => {
  it('treats the plan sources as plan credits and every other grant as kept', () => {
    for (const source of ['monthly', 'yearly', ActivitySource.SUBSCRIPTION]) {
      expect(nonPlanGrant({ amount: 10, source })).toBeNull();
    }
    for (const source of [
      ActivitySource.PAY_AS_YOU_GO,
      ActivitySource.REFERRAL,
      ActivitySource.SUPERADMIN,
      'streak-milestone-7',
    ]) {
      expect(nonPlanGrant({ amount: 10, source })).toEqual({ amount: 10 });
    }
  });

  it('ignores an entry that adds nothing', () => {
    expect(nonPlanGrant(topUp(0))).toBeNull();
  });
});

describe('computeRetainedGrants', () => {
  it('keeps a top-up that is still unspent', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(5000, later)],
      now,
      priorRetained: [],
      unearnedBalance: 6000,
    });
    expect(kept).toEqual([{ amount: 5000, expiresAt: later }]);
  });

  it('counts spends against the plan first', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(500, later)],
      now,
      priorRetained: [],
      unearnedBalance: 1200,
    });
    expect(totalRetained(kept)).toBe(500);
  });

  it('takes a shortfall from the grants that expire first', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(100, sooner), topUp(100, later), topUp(100)],
      now,
      priorRetained: [],
      unearnedBalance: 150,
    });
    expect(kept).toEqual([{ amount: 50, expiresAt: later }, { amount: 100 }]);
  });

  it('drops an expired grant, and one a previous reset carried', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(400, past)],
      now,
      priorRetained: [{ amount: 300, expiresAt: past }, { amount: 70 }],
      unearnedBalance: 10_000,
    });
    expect(kept).toEqual([{ amount: 70 }]);
  });

  it('drops withdrawn credits from the grant they came from only', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(400, later), topUp(50)],
      now,
      priorRetained: [{ amount: 300, expiresAt: sooner }],
      unearnedBalance: 10_000,
      withdrawnSinceReset: [topUp(250, later), topUp(300, sooner)],
    });
    expect(kept).toEqual([{ amount: 150, expiresAt: later }, { amount: 50 }]);
  });

  it('carries a previous reset forward', () => {
    const kept = computeRetainedGrants({
      grantsSinceReset: [topUp(30)],
      now,
      priorRetained: [{ amount: 70, expiresAt: later }],
      unearnedBalance: 1000,
    });
    expect(totalRetained(kept)).toBe(100);
  });

  it('keeps nothing from an empty wallet', () => {
    expect(
      computeRetainedGrants({
        grantsSinceReset: [topUp(100)],
        now,
        priorRetained: [],
        unearnedBalance: 0,
      }),
    ).toEqual([]);
  });

  it('never keeps more than was granted or more than the wallet holds', () => {
    const grant = fc.record({
      amount: fc.integer({ max: 10_000, min: 1 }),
      expiresAt: fc.option(
        fc.constantFrom(past, sooner, later).map((value) => value),
        { nil: undefined },
      ),
    });
    fc.assert(
      fc.property(
        fc.array(grant, { maxLength: 8 }),
        fc.array(grant, { maxLength: 8 }),
        fc.integer({ max: 50_000, min: 0 }),
        (prior, since, unearnedBalance) => {
          const kept = computeRetainedGrants({
            grantsSinceReset: since.map((entry) => ({
              amount: entry.amount,
              metadata: entry.expiresAt ? { expiresAt: entry.expiresAt } : {},
              source: ActivitySource.PAY_AS_YOU_GO,
            })),
            now,
            priorRetained: prior,
            unearnedBalance,
          });
          const unexpired = (entry: RetainedCreditGrant) =>
            !entry.expiresAt || entry.expiresAt > now.toISOString();
          const pool = [...prior, ...since]
            .filter(unexpired)
            .reduce((sum, entry) => sum + entry.amount, 0);
          expect(totalRetained(kept)).toBe(Math.min(pool, unearnedBalance));
          expect(kept.every((entry) => entry.amount > 0)).toBe(true);
        },
      ),
    );
  });
});

describe('readRetainedGrants', () => {
  it('reads what a reset stored and ignores anything else', () => {
    expect(
      readRetainedGrants({
        retainedGrants: [
          { amount: 5, expiresAt: later },
          { amount: -1 },
          'nope',
          { amount: 9 },
        ],
      }),
    ).toEqual([{ amount: 5, expiresAt: later }, { amount: 9 }]);
    expect(readRetainedGrants(null)).toEqual([]);
    expect(readRetainedGrants({ retainedGrants: 'x' })).toEqual([]);
  });
});
