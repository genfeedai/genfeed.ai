import type { TrendCorpusFreshnessHealth } from '@props/trends/trends-page.props';

export interface CorpusHealthButtonProps {
  scope?: 'all' | 'global' | 'scoped';
  health?: TrendCorpusFreshnessHealth | null;
  isUnavailable?: boolean;
  selectedPlatforms?: readonly string[];
  /** Offer the healthy state from a "..." menu instead of a header button. */
  isInMenu?: boolean;
}
