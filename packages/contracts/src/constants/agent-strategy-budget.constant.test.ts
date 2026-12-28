import { describe, expect, it } from 'vitest';
import {
  resolveAgentPublishingCeiling,
  resolveAgentSpendLimits,
  resolveMonthlyCreditBudget,
  resolveWeeklyCreditBudget,
} from './agent-strategy-budget.constant';

describe('agent strategy budget defaults', () => {
  it('covers every day of the week when no weekly limit is set', () => {
    expect(resolveWeeklyCreditBudget(500)).toBe(3500);
    expect(resolveWeeklyCreditBudget(undefined)).toBe(0);
  });

  it.each([
    ['2026-12-31T23:59:59.000Z', 15_500],
    ['2026-02-01T00:00:00.000Z', 14_000],
    ['2028-02-10T00:00:00.000Z', 14_500],
  ])('covers every UTC day of the month of %s', (date, expected) => {
    expect(resolveMonthlyCreditBudget(500, undefined, new Date(date))).toBe(
      expected,
    );
  });

  it.each([0, 12])('keeps an explicit limit of %d', (limit) => {
    expect(resolveWeeklyCreditBudget(500, limit)).toBe(limit);
    expect(resolveMonthlyCreditBudget(500, limit, new Date())).toBe(limit);
  });
});

describe('agent limits in force', () => {
  it.each([
    [0, undefined, undefined],
    [0, 12, 12],
    [2, undefined, 14],
    [2, 12, 14],
    [2, 20, 20],
  ])(
    'publishes for %d videos a day and a saved ceiling of %s at most %s',
    (videos, saved, expected) => {
      expect(resolveAgentPublishingCeiling(videos, saved)).toBe(expected);
    },
  );

  it.each([
    [0, 0, null, { daily: null, weekly: null }],
    [0, 0, 50, { daily: 50, weekly: null }],
    [0, 300, null, { daily: null, weekly: 300 }],
    [100, 700, null, { daily: 100, weekly: 700 }],
    [100, 0, null, { daily: 100, weekly: 0 }],
    [100, null, 40, { daily: 40, weekly: 700 }],
  ])(
    'spends for a budget of %s a day, %s a week and a cap of %s: %o',
    (dailyCreditBudget, weeklyCreditBudget, organizationAgentDailyCap, expected) => {
      expect(
        resolveAgentSpendLimits({
          dailyCreditBudget,
          organizationAgentDailyCap,
          weeklyCreditBudget,
        }),
      ).toEqual(expected);
    },
  );
});
