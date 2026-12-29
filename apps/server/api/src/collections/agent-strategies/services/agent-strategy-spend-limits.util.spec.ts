import {
  AgentCreditLimitError,
  findCreditRefusal,
  resolveStrategyCreditLimits,
} from '@api/collections/agent-strategies/services/agent-strategy-spend-limits.util';
import { describe, expect, it } from 'vitest';

const NOTHING_SET = {
  dailyCreditBudget: undefined,
  monthlyCreditBudget: undefined,
  now: new Date('2026-12-10T00:00:00.000Z'),
  organizationAgentDailyCap: undefined,
  weeklyCreditBudget: undefined,
};

describe('agent credit limits', () => {
  it.each([
    [{}, { daily: null, monthly: null, weekly: null }],
    // Nobody chose this 0: it is stored for an agent without a daily budget.
    [
      { dailyCreditBudget: 0, weeklyCreditBudget: 0 },
      { daily: null, monthly: null, weekly: null },
    ],
    [
      { monthlyCreditBudget: 300, weeklyCreditBudget: 50 },
      { daily: null, monthly: 300, weekly: 50 },
    ],
    [{ monthlyCreditBudget: 0 }, { daily: null, monthly: 0, weekly: null }],
    [{ dailyCreditBudget: 10 }, { daily: 10, monthly: 310, weekly: 70 }],
    [
      { dailyCreditBudget: 10, monthlyCreditBudget: 0, weeklyCreditBudget: 0 },
      { daily: 10, monthly: 0, weekly: 0 },
    ],
    [
      { dailyCreditBudget: 10, organizationAgentDailyCap: 4 },
      { daily: 4, monthly: 310, weekly: 70 },
    ],
    [
      { organizationAgentDailyCap: 4 },
      { daily: 4, monthly: null, weekly: null },
    ],
  ])('reads %o as %o', (set, limits) => {
    expect(resolveStrategyCreditLimits({ ...NOTHING_SET, ...set })).toEqual(
      limits,
    );
  });

  const usage = (
    kind: 'daily' | 'weekly' | 'monthly' | 'brand',
    spentCredits: number,
    committedCredits = spentCredits,
  ) => ({ committedCredits, kind, limit: 100, spentCredits });

  it('reports the limit that takes longest to reset', () => {
    expect(
      findCreditRefusal([
        usage('daily', 100),
        usage('monthly', 100),
        usage('weekly', 100),
      ]),
    ).toEqual({ isHeldByActiveRuns: false, kind: 'monthly' });
  });

  it('reports a used-up limit before one that runs in progress only hold', () => {
    expect(
      findCreditRefusal([usage('daily', 100), usage('monthly', 10, 100)]),
    ).toEqual({ isHeldByActiveRuns: false, kind: 'daily' });
    expect(findCreditRefusal([usage('monthly', 10, 100)])).toEqual({
      isHeldByActiveRuns: true,
      kind: 'monthly',
    });
    expect(findCreditRefusal([usage('daily', 10, 99)])).toBeNull();
  });

  it('says which limit was reached and whether waiting for a run helps', () => {
    const message = (isHeldByActiveRuns: boolean) =>
      new AgentCreditLimitError('strategy', {
        isHeldByActiveRuns,
        kind: 'brand',
      }).message;
    expect(message(false)).toBe(
      "The brand's daily credit limit is used up. Its agents resume the next day.",
    );
    expect(message(true)).toBe(
      "The brand's daily credit limit is held by runs still in progress.",
    );
  });
});
