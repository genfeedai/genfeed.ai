import { describe, expect, it } from 'vitest';
import {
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
