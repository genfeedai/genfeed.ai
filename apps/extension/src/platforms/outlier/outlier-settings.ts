import type { ExtensionOutlierMinTier } from '@genfeedai/contracts/interfaces/extension/extension-settings.interface';

export const OUTLIER_MIN_TIERS: readonly ExtensionOutlierMinTier[] = [
  'all',
  'outlier',
  'breakout',
];

export interface OutlierSettings {
  minTier: ExtensionOutlierMinTier;
  showOutlierScores: boolean;
}

export const DEFAULT_OUTLIER_SETTINGS: OutlierSettings = {
  minTier: 'all',
  showOutlierScores: true,
};

/** The outlier part of the stored extension settings, with defaults for what is missing or wrong. */
export function readOutlierSettings(stored: unknown): OutlierSettings {
  const candidate =
    typeof stored === 'object' && stored !== null
      ? (stored as Record<string, unknown>)
      : {};
  const tier = candidate.outlierMinTier;
  return {
    minTier: OUTLIER_MIN_TIERS.find((value) => value === tier) ?? 'all',
    showOutlierScores:
      typeof candidate.showOutlierScores === 'boolean'
        ? candidate.showOutlierScores
        : DEFAULT_OUTLIER_SETTINGS.showOutlierScores,
  };
}
