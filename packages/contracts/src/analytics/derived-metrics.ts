/**
 * Google lets a client add up, average and sort YouTube numbers. A score, ratio
 * or ranking of its own needs the audited "Analytics & Reporting" amendment
 * (Developer Policies III.E.4.h and III.L). Signing a member in with Google is
 * not that permission. Turn this on only once the signed amendment is on file:
 * see `docs/youtube-api-compliance.md`.
 */
export const IS_YOUTUBE_DERIVED_METRICS_PERMITTED: boolean = false;

/**
 * Whether Genfeed may calculate its own metrics (engagement rate, typical
 * views, outlier multiple, winner, performance score) from this platform's
 * numbers. The platform's own counters are never affected.
 */
export function areDerivedMetricsPermitted(
  platform: string | null | undefined,
): boolean {
  return (
    IS_YOUTUBE_DERIVED_METRICS_PERMITTED ||
    platform?.trim().toLowerCase() !== 'youtube'
  );
}
