import { SubscriptionTier } from '@genfeedai/contracts';
import {
  PAYG_CREDITS_PER_USD,
  SUBSCRIPTION_PRICE_CONTRACTS,
} from './plans-pricing';
import { getPlanEntitlementForTier, type TierLimit } from './tier-entitlements';

/** Candidate terms for impact measurement. Never use these as live Stripe grants. */
const terms = {
  free: { brands: 1, reviewers: 0, credits: 0 },
  creator: { brands: 3, reviewers: 0, credits: 2_000 },
  pro: { brands: 10, reviewers: 3, credits: 5_500 },
  team: { brands: 100, reviewers: null, credits: 18_000 },
  scale: { brands: null, reviewers: null, credits: 70_000 },
  enterprise: { brands: null, reviewers: null, credits: null },
} satisfies Record<
  SubscriptionTier,
  { brands: TierLimit; reviewers: TierLimit; credits: number | null }
>;

export interface CollaborationUsage {
  brands: number;
  organizations: number;
  editors: number;
  reviewers: number;
}

export function collaborationPlan(
  tier: SubscriptionTier,
  grandfatheredScale = false,
) {
  const { brands, reviewers, credits } = terms[tier];
  const { organizationLimit, seatLimit } = getPlanEntitlementForTier(tier);
  const limits = {
    brands,
    reviewers,
    organizations: organizationLimit,
    editors:
      tier === SubscriptionTier.SCALE && !grandfatheredScale ? 20 : seatLimit,
  };
  if (tier === SubscriptionTier.ENTERPRISE || tier === SubscriptionTier.FREE) {
    return { limits, credits, bonusCredits: null };
  }
  const { unitAmount } = SUBSCRIPTION_PRICE_CONTRACTS[tier];
  return {
    limits,
    credits,
    bonusCredits:
      terms[tier].credits - (unitAmount * PAYG_CREDITS_PER_USD) / 100,
  };
}

const resources = ['brands', 'organizations', 'editors', 'reviewers'] as const;
const order = Object.values(SubscriptionTier);

/** Evaluate the post-action totals, including other workspaces on the same subscription. */
export function assessCollaborationUsage(
  tier: SubscriptionTier,
  usage: CollaborationUsage,
  grandfatheredScale = false,
) {
  for (const resource of resources) {
    if (!Number.isSafeInteger(usage[resource]) || usage[resource] < 0)
      throw new RangeError(resource);
  }
  const overages = (candidate: SubscriptionTier) => {
    const { limits } = collaborationPlan(
      candidate,
      candidate === tier && grandfatheredScale,
    );
    return resources.filter((resource) => {
      const limit = limits[resource];
      return limit !== null && usage[resource] > limit;
    });
  };
  const exceeded = overages(tier);
  const upgradeTier = exceeded.length
    ? (order
        .slice(order.indexOf(tier) + 1)
        .find((next) => !overages(next).length) ?? null)
    : null;
  return { exceeded, upgradeTier };
}
