import { isValidTimestampMs } from '../utils/date-range.util';

/** The thresholds and limits of the outlier baseline, in one place. */
export const OUTLIER_THRESHOLD = 3;
export const BREAKOUT_THRESHOLD = 10;
export const OUTLIER_MATURITY_MS = 48 * 60 * 60 * 1000;
export const OUTLIER_MIN_SAMPLE_SIZE = 5;

export type OutlierMultipleTier = 'breakout' | 'outlier' | 'above' | 'below';

/**
 * `ready` has a multiple; `new` is a post under 48 hours old, which the
 * baseline leaves out too; `nodata` has no readable views or no ready baseline.
 */
export type OutlierMultipleState = 'ready' | 'new' | 'nodata';

export interface OutlierMultipleInput {
  /** The creator's typical post: median views, with the posts it came from. */
  baseline: { medianViews: number; sampleSize: number } | null;
  nowMs: number;
  publishedAtMs: number | null;
  views: number | null;
}

export interface OutlierMultiple {
  state: OutlierMultipleState;
  ratio: number | null;
  tier: OutlierMultipleTier | null;
}

/**
 * One post against its creator's typical post, the way the extension scores
 * the posts it sees (#11888). The ratio is views over the median, as in
 * `computeOutlierBaseline`; a post under 48 hours old is `new`, not scored.
 */
export function getOutlierMultiple(
  input: OutlierMultipleInput,
): OutlierMultiple {
  const { baseline, nowMs, publishedAtMs, views } = input;
  if (
    publishedAtMs !== null &&
    isValidTimestampMs(publishedAtMs) &&
    nowMs - publishedAtMs < OUTLIER_MATURITY_MS
  ) {
    return { ratio: null, state: 'new', tier: null };
  }
  if (
    !baseline ||
    baseline.sampleSize < OUTLIER_MIN_SAMPLE_SIZE ||
    !Number.isFinite(baseline.medianViews) ||
    baseline.medianViews <= 0 ||
    views === null ||
    !Number.isSafeInteger(views) ||
    views < 0
  ) {
    return { ratio: null, state: 'nodata', tier: null };
  }
  const ratio = views / baseline.medianViews;
  const tier: OutlierMultipleTier =
    ratio >= BREAKOUT_THRESHOLD
      ? 'breakout'
      : ratio >= OUTLIER_THRESHOLD
        ? 'outlier'
        : ratio >= 1
          ? 'above'
          : 'below';
  return { ratio, state: 'ready', tier };
}
