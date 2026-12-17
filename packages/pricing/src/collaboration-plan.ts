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

export type CollaborationResource = keyof CollaborationUsage;
export type CollaborationAllowance = Record<CollaborationResource, TierLimit>;

export interface CollaborationSubscription {
  tier: SubscriptionTier;
  /** Persisted once at cutover. Never recalculate from the current usage. */
  protectedLimits?: Partial<CollaborationAllowance>;
  /** An explicit change ends the previous subscription's protected limits. */
  downgrade?: { tier: SubscriptionTier; effectiveAt: Date };
}

const adjustmentWindowMs = 30 * 24 * 60 * 60 * 1000;

function timestamp(date: Date) {
  const ms = date.getTime();
  if (!Number.isFinite(ms)) throw new RangeError('Invalid billing date');
  return ms;
}

/** Preserve existing capacity without multiplying allowances across workspaces. */
export function protectedCollaborationLimits(
  tier: SubscriptionTier,
  usageAtCutover: CollaborationUsage,
): CollaborationAllowance {
  const { limits } = collaborationPlan(tier, true);
  for (const resource of resources) {
    const used = usageAtCutover[resource];
    if (!Number.isSafeInteger(used) || used < 0) throw new RangeError(resource);
    const limit = limits[resource];
    if (limit !== null) limits[resource] = Math.max(used, limit);
  }
  return limits;
}

/** Evaluate one account mutation. The caller supplies locked, server-side
 * counts including active editors and reserved invitations. A downgrade
 * never prevents reducing usage or accessing retained data. */
export function evaluateCollaborationChange(
  subscription: CollaborationSubscription,
  before: CollaborationUsage,
  after: CollaborationUsage,
  now: Date,
) {
  const { downgrade } = subscription;
  const time = timestamp(now);
  if (
    downgrade &&
    order.indexOf(downgrade.tier) >= order.indexOf(subscription.tier)
  ) {
    throw new RangeError('Expected a lower tier');
  }
  const changedAt = downgrade ? timestamp(downgrade.effectiveAt) : null;
  const changed = changedAt !== null && time >= changedAt;
  const tier = changed && downgrade ? downgrade.tier : subscription.tier;
  const { limits, credits } = collaborationPlan(tier);
  const blocked: CollaborationResource[] = [];
  const nearLimit: CollaborationResource[] = [];
  const excess: Partial<CollaborationUsage> = {};
  for (const resource of resources) {
    for (const count of [before[resource], after[resource]]) {
      if (!Number.isSafeInteger(count) || count < 0)
        throw new RangeError(resource);
    }
    const floor = changed
      ? undefined
      : subscription.protectedLimits?.[resource];
    const base = limits[resource];
    if (
      floor !== undefined &&
      floor !== null &&
      (!Number.isSafeInteger(floor) || floor < 0)
    )
      throw new RangeError(resource);
    const limit =
      base === null || floor === null ? null : Math.max(base, floor ?? 0);
    limits[resource] = limit;
    if (limit === null) continue;
    if (after[resource] > limit) {
      excess[resource] = after[resource] - limit;
      if (after[resource] > before[resource]) blocked.push(resource);
    } else if (limit > 0 && after[resource] >= 0.8 * limit) {
      nearLimit.push(resource);
    }
  }
  // Seat retention is applied separately at renewal. Only brands get an adjustment window.
  const brandRestrictionAt =
    changed && changedAt !== null && excess.brands !== undefined
      ? new Date(changedAt + adjustmentWindowMs)
      : null;
  return {
    tier,
    credits,
    limits,
    blocked,
    nearLimit,
    excess,
    brandRestrictionAt,
    excessBrandsReadOnly:
      brandRestrictionAt !== null && time >= brandRestrictionAt.getTime(),
    upgradeTier: blocked.length
      ? assessCollaborationUsage(tier, after).upgradeTier
      : null,
  };
}
