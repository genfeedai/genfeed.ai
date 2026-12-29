import type { OutputCheckPaidPart } from '@genfeedai/contracts/interfaces';

const MICROS_PER_USD = 1_000_000;

/** The price of the paid part, before anything is spent. */
export function notStarted(
  description: string,
  expectedMicros: number,
  maximumMicros: number,
): OutputCheckPaidPart {
  return {
    description,
    expectedCostUsd: Math.ceil(expectedMicros) / MICROS_PER_USD,
    maximumCostUsd: Math.ceil(maximumMicros) / MICROS_PER_USD,
    spentUsd: null,
    state: 'not_started',
  };
}

/** Only an amount that covers the highest possible cost starts a paid call. */
export function isCostAccepted(
  { maximumCostUsd }: OutputCheckPaidPart,
  acceptedCostUsd: number | undefined,
): boolean {
  return acceptedCostUsd !== undefined && acceptedCostUsd >= maximumCostUsd;
}
