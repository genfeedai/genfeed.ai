import { describe, expect, it } from 'vitest';
import {
  CREDIT_BALANCE_COMPACT_THRESHOLD,
  formatCreditBalance,
  formatCreditBalanceExact,
  formatCreditCost,
  formatCreditCostEstimate,
  formatCreditsUsed,
  getUsageCostNotice,
  isCompactCreditBalance,
} from './credit-display.constant';

describe('formatCreditBalance', () => {
  it('rounds down to whole credits with thousands separators', () => {
    expect(formatCreditBalance(4900.97)).toBe('4,900');
    expect(formatCreditBalance(0.99)).toBe('0');
    expect(formatCreditBalance(99_999.99)).toBe('99,999');
  });

  it('shows a negative balance as the debt, rounded away from zero', () => {
    expect(formatCreditBalance(-50)).toBe('-50');
    expect(formatCreditBalance(-0.5)).toBe('-1');
    expect(formatCreditBalanceExact(-1_234.5)).toBe('-1,235');
  });

  it('never rounds a fractional balance up', () => {
    expect(formatCreditBalance(12.999999)).toBe('12');
  });

  it('ignores float noise from repeated fractional charges', () => {
    expect(formatCreditBalance(9 - 1e-12)).toBe('9');
    expect(formatCreditBalance(8.999999999999998)).toBe('9');
    expect(formatCreditBalanceExact(99.57000000000001)).toBe('99');
  });

  it('treats null, undefined, and non-finite as zero', () => {
    expect(formatCreditBalance(null)).toBe('0');
    expect(formatCreditBalance(undefined)).toBe('0');
    expect(formatCreditBalance(Number.NaN)).toBe('0');
  });

  it('switches to the compact form at the 100k threshold', () => {
    expect(CREDIT_BALANCE_COMPACT_THRESHOLD).toBe(100_000);
    expect(formatCreditBalance(100_000)).toBe('100k');
    expect(formatCreditBalance(124_999.9)).toBe('124k');
    expect(formatCreditBalance(999_999)).toBe('999k');
  });

  it('keeps one decimal, rounded down, from a million up', () => {
    expect(formatCreditBalance(1_000_000)).toBe('1M');
    expect(formatCreditBalance(1_299_999)).toBe('1.2M');
    expect(formatCreditBalance(12_345_678)).toBe('12.3M');
    expect(formatCreditBalance(2_050_000_000)).toBe('2B');
  });

  it('reports when a balance is abbreviated so callers add the exact title', () => {
    expect(isCompactCreditBalance(99_999.9)).toBe(false);
    expect(isCompactCreditBalance(100_000)).toBe(true);
    expect(formatCreditBalanceExact(1_299_999.7)).toBe('1,299,999');
  });
});

describe('formatCreditsUsed', () => {
  it('rounds spend up so total minus balance equals used', () => {
    expect(formatCreditsUsed(1816.04)).toBe('1,817');
    expect(formatCreditsUsed(1434.8)).toBe('1,435');
    expect(
      Number(formatCreditBalanceExact(2526).replace(',', '')) -
        Number(formatCreditBalanceExact(709.96)),
    ).toBe(Number(formatCreditsUsed(2526 - 709.96).replace(',', '')));
  });

  it('ignores float noise and treats missing values as zero', () => {
    expect(formatCreditsUsed(9.000000000000002)).toBe('9');
    expect(formatCreditsUsed(null)).toBe('0');
  });
});

describe('formatCreditCost', () => {
  it('shows Free for zero', () => {
    expect(formatCreditCost(0)).toBe('Free');
    expect(formatCreditCost(0, { unit: 'credits' })).toBe('Free');
  });

  it('shows <0.1 below a tenth of a credit', () => {
    expect(formatCreditCost(0.0014)).toBe('<0.1');
    expect(formatCreditCost(0.049)).toBe('<0.1');
    expect(formatCreditCost(0.04, { unit: 'credits' })).toBe('<0.1 credits');
  });

  it('keeps at most one decimal with separators', () => {
    expect(formatCreditCost(0.1)).toBe('0.1');
    expect(formatCreditCost(0.14)).toBe('0.1');
    expect(formatCreditCost(1.25)).toBe('1.3');
    expect(formatCreditCost(50)).toBe('50');
    expect(formatCreditCost(1234.56)).toBe('1,234.6');
  });

  it('keeps the sign of refund rows', () => {
    expect(formatCreditCost(-2.34)).toBe('-2.3');
  });

  it('prefixes estimates with ≈ but never Free', () => {
    expect(formatCreditCostEstimate(0.18, { unit: 'credits' })).toBe(
      '≈ 0.2 credits',
    );
    expect(formatCreditCostEstimate(0)).toBe('Free');
  });
});

describe('getUsageCostNotice', () => {
  it('says nothing about an ordinary job', () => {
    expect(getUsageCostNotice(19, 100)).toBeNull();
    expect(getUsageCostNotice(0, 0)).toBeNull();
  });

  it('gives the share a large job takes of what is left', () => {
    expect(getUsageCostNotice(20, 100)).toEqual({ kind: 'large', percent: 20 });
    expect(getUsageCostNotice(100, 100)).toEqual({
      kind: 'large',
      percent: 100,
    });
  });

  it('says when a job needs more than is left', () => {
    expect(getUsageCostNotice(101, 100)).toEqual({ kind: 'notEnough' });
    expect(getUsageCostNotice(1, 0)).toEqual({ kind: 'notEnough' });
    expect(getUsageCostNotice(1, -5)).toEqual({ kind: 'notEnough' });
  });

  it('never warns on an unknown cost or balance', () => {
    expect(getUsageCostNotice(null, 100)).toBeNull();
    expect(getUsageCostNotice(50, null)).toBeNull();
    expect(getUsageCostNotice(Number.NaN, 100)).toBeNull();
    expect(getUsageCostNotice(50, undefined)).toBeNull();
  });
});
