/**
 * Human wording for the readiness blockers the API returns as machine codes.
 * Anything unmapped falls back to the raw code rather than a vague sentence —
 * an operator filing a bug needs the exact string the backend emitted.
 */
const BLOCKER_LABELS: Record<string, string> = {
  google_ads_transparency_contract_fixtures_missing:
    'Google publishes no ad API. Ingestion stays off until its contract is verified against reviewed fixtures.',
  paid_creative_apify_token_missing:
    'The archive scraper credential is not configured on this deployment.',
  paid_creative_platform_unsupported:
    'Ads from this platform cannot be collected. Watch this competitor on a supported ad archive instead.',
  paid_creative_snapshot_write_failed:
    'The archive responded but the result could not be saved. Try again.',
  paid_creative_source_unavailable:
    'The archive could not be reached on the last poll. Try again shortly.',
  research_collection_start_unreconciled:
    "We couldn't confirm whether this collection started. It's safe to retry.",
  research_paid_access_required:
    'Daily rescans of watched competitors are part of a plan. Poll now still works while you have scans left.',
  research_scan_limit_reached:
    'No scans were left on the last poll. Poll again when your next scan opens.',
  research_subscription_unverified:
    'Subscription status could not be verified, so collection stayed off. Saved ads stay available.',
  x_ads_repository_commercial_use_not_approved:
    'X grants the Ads Repository for transparency only. Its creative is disclosure-only and cannot be remixed.',
  x_ads_repository_contract_fixtures_missing:
    'X Ads Repository ingestion stays off until its contract is verified against reviewed fixtures.',
  x_ads_repository_entitlement_not_confirmed:
    'This deployment has no confirmed X Ads Repository entitlement.',
};

/** Human wording for an ads readiness blocker or ingestion error code. */
export function describeAdsBlocker(blocker: string): string {
  return BLOCKER_LABELS[blocker] || blocker;
}
