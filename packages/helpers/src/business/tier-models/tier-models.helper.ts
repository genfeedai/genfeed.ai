import { QualityTier, SubscriptionTier } from '@genfeedai/contracts';

/**
 * Maps subscription tiers to their allowed quality tiers.
 * Quality is metered by credits (a higher level costs more), not sold as a
 * plan feature: every paying account has every level, and only an account
 * that never paid is held to Basic.
 */
export const TIER_QUALITY_ACCESS: Record<SubscriptionTier, QualityTier[]> = {
  [SubscriptionTier.FREE]: [QualityTier.BASIC],
  [SubscriptionTier.CREATOR]: [
    QualityTier.BASIC,
    QualityTier.STANDARD,
    QualityTier.HIGH,
    QualityTier.ULTRA,
  ],
  [SubscriptionTier.PRO]: [
    QualityTier.BASIC,
    QualityTier.STANDARD,
    QualityTier.HIGH,
    QualityTier.ULTRA,
  ],
  [SubscriptionTier.TEAM]: [
    QualityTier.BASIC,
    QualityTier.STANDARD,
    QualityTier.HIGH,
    QualityTier.ULTRA,
  ],
  [SubscriptionTier.SCALE]: [
    QualityTier.BASIC,
    QualityTier.STANDARD,
    QualityTier.HIGH,
    QualityTier.ULTRA,
  ],
  [SubscriptionTier.ENTERPRISE]: [
    QualityTier.BASIC,
    QualityTier.STANDARD,
    QualityTier.HIGH,
    QualityTier.ULTRA,
  ],
};

/**
 * Resolve a persisted `subscriptionTier` (a free-text column that can hold
 * legacy values) to a known tier. Matching is exact, like the server's plan
 * entitlement lookup, so a value the server treats as FREE shows as FREE here.
 */
export function resolveSubscriptionTier(
  value: string | null | undefined,
): SubscriptionTier {
  return (
    Object.values(SubscriptionTier).find((tier) => tier === value) ??
    SubscriptionTier.FREE
  );
}

/**
 * Check if a subscription tier has access to a specific quality tier.
 */
export function hasQualityAccess(
  subscriptionTier: SubscriptionTier,
  qualityTier: QualityTier,
): boolean {
  const allowed = TIER_QUALITY_ACCESS[subscriptionTier];
  return allowed ? allowed.includes(qualityTier) : false;
}

/**
 * Tier whose quality access an organization gets. An organization that has
 * paid for a credit pack gets every quality tier whatever its plan (#8482),
 * so it resolves to the top plan's access.
 */
export function resolveQualityAccessTier(
  subscriptionTier: SubscriptionTier | undefined,
  hasPurchasedCredits: boolean | null | undefined,
): SubscriptionTier | undefined {
  if (
    !hasPurchasedCredits ||
    subscriptionTier === SubscriptionTier.ENTERPRISE
  ) {
    return subscriptionTier;
  }
  return SubscriptionTier.SCALE;
}
