import type { OutlierLibraryTier } from '@genfeedai/contracts/interfaces';
import {
  formatCompactNumber,
  formatOutlierMultiple,
} from '../formatting/format/format.helper';
import {
  BREAKOUT_THRESHOLD,
  OUTLIER_THRESHOLD,
} from './outlier-multiple.helper';

/** Every surface that shows a post's multiple or views colours it here. */

export function tierVariant(tier: OutlierLibraryTier): 'success' | 'info' {
  return tier === 'breakout' ? 'success' : 'info';
}

export function multipleBadge(value: number) {
  return {
    value: formatOutlierMultiple(value),
    variant:
      value >= BREAKOUT_THRESHOLD
        ? tierVariant('breakout')
        : value >= OUTLIER_THRESHOLD
          ? tierVariant('outlier')
          : 'secondary',
  } as const;
}

export function viewsBadge(value: number) {
  return {
    value: formatCompactNumber(value),
    variant:
      value >= 1_000_000 ? 'success' : value >= 100_000 ? 'info' : 'secondary',
  } as const;
}
