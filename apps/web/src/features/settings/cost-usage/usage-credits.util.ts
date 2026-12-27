import { formatCreditCost } from '@genfeedai/contracts/constants';

/** Usage is a measured amount: zero is `0 GEN`, never the "Free" price label. */
export function formatUsageCredits(value: number): string {
  return value === 0 ? '0 GEN' : formatCreditCost(value, { unit: 'GEN' });
}
