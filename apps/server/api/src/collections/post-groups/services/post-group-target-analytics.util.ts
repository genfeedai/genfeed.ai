import {
  TargetAnalyticsCollectionState,
  TargetAnalyticsFreshness,
} from '@genfeedai/contracts';

/** Whether a target's numbers are recent enough for how often they are read. */
export function analyticsFreshness(
  collectedAt: Date | null,
  freshnessWindowMs: number | null,
): TargetAnalyticsFreshness {
  if (!collectedAt || freshnessWindowMs === null) {
    return TargetAnalyticsFreshness.UNAVAILABLE;
  }
  return Date.now() - collectedAt.getTime() > freshnessWindowMs
    ? TargetAnalyticsFreshness.STALE
    : TargetAnalyticsFreshness.FRESH;
}

/** The stored collection state; an unknown value reads as unavailable. */
export function analyticsCollectionState(
  value: string,
): TargetAnalyticsCollectionState {
  return Object.values(TargetAnalyticsCollectionState).includes(
    value as TargetAnalyticsCollectionState,
  )
    ? (value as TargetAnalyticsCollectionState)
    : TargetAnalyticsCollectionState.UNAVAILABLE;
}
