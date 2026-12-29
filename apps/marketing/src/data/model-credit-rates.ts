import type { PublicModelCreditRate } from '@genfeedai/contracts/interfaces';
import { creditsForUnits } from '@genfeedai/pricing';

const UNIT_LABELS: Record<string, string> = {
  frame: 'frame',
  megapixel: 'MP',
  output: 'output',
  request: 'run',
  second: 's',
};

/** A character costs a tiny part of a credit, so its price is per 1,000. */
const CHARACTERS_QUOTED = 1_000;

const creditFormat = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
});

export interface CreditRateLine {
  /** The price as a number, for comparing lines of the same unit. */
  amount: number;
  /** "8 credits", or "10.5 credits" for a price per second. */
  credits: string;
  key: string;
  /** "1080p", "audio: true · resolution: 1080p", or "Standard". */
  setting: string;
  /** "output", "s", "1,000 characters". */
  unit: string;
}

function settingLabel(when: PublicModelCreditRate['when']): string {
  const entries = Object.entries(when).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return 'Standard';
  if (entries.length === 1 && entries[0][0] === 'resolution') {
    return String(entries[0][1]);
  }
  return entries
    .map(([key, value]) => `${key.replaceAll('_', ' ')}: ${String(value)}`)
    .join(' · ');
}

/** One output is a whole job, so it is rounded up the way it is charged. */
function quotedAmount({ creditsPerUnit, unit }: PublicModelCreditRate): number {
  if (unit === 'character') return creditsPerUnit * CHARACTERS_QUOTED;
  return unit === 'output' || unit === 'request'
    ? creditsForUnits(creditsPerUnit, 1)
    : creditsPerUnit;
}

/** What a customer pays per setting, ready to print. */
export function creditRateLines(
  rates: readonly PublicModelCreditRate[],
): CreditRateLine[] {
  return rates.map((rate) => {
    const amount = quotedAmount(rate);
    const setting = settingLabel(rate.when);
    return {
      amount,
      credits: `${creditFormat.format(amount)} credits`,
      key: `${rate.unit}|${setting}`,
      setting,
      unit:
        rate.unit === 'character'
          ? `${creditFormat.format(CHARACTERS_QUOTED)} characters`
          : (UNIT_LABELS[rate.unit] ?? rate.unit),
    };
  });
}

/**
 * The lowest and highest price in the model's first unit. Prices in different
 * units (per output, per second) never compare.
 */
export function creditRateRange(
  lines: readonly CreditRateLine[],
): { highest: CreditRateLine; lowest: CreditRateLine } | null {
  const comparable = lines.filter((line) => line.unit === lines[0].unit);
  if (comparable.length === 0) return null;
  return {
    highest: comparable.reduce((top, line) =>
      line.amount > top.amount ? line : top,
    ),
    lowest: comparable.reduce((low, line) =>
      line.amount < low.amount ? line : low,
    ),
  };
}
