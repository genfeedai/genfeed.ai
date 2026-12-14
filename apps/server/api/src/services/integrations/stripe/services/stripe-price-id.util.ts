import type { SubscriptionPriceTier } from '@genfeedai/pricing';

const STRIPE_PRICE_ID_PATTERN = /^price_[A-Za-z0-9]+$/;

export function isStripePriceId(value: unknown): value is string {
  return typeof value === 'string' && STRIPE_PRICE_ID_PATTERN.test(value);
}

/** Tier prices that stay optional until their Stripe price exists. */
export const OPTIONAL_TIER_PRICE_KEYS = [
  ['pro', 'STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY'],
  ['creator', 'STRIPE_PRICE_SUBSCRIPTION_CREATOR_MONTHLY'],
  ['team', 'STRIPE_PRICE_SUBSCRIPTION_TEAM_MONTHLY'],
] as const;

type TierPriceKey =
  | 'STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY'
  | (typeof OPTIONAL_TIER_PRICE_KEYS)[number][1];

/** The tier whose configured Stripe price is `stripePriceId`, if any. */
export function resolveConfiguredSubscriptionTier(
  stripePriceId: string,
  read: (key: TierPriceKey) => unknown,
): SubscriptionPriceTier | null {
  if (stripePriceId === read('STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY')) {
    return 'scale';
  }
  for (const [tier, key] of OPTIONAL_TIER_PRICE_KEYS) {
    const priceId = read(key);
    if (priceId && stripePriceId === priceId) {
      return tier;
    }
  }
  return null;
}
