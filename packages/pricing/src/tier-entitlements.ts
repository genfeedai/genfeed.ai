/**
 * Per-tier entitlements — the canonical source of truth for the cloud plan
 * limits promised in plans-pricing.ts.
 *
 *   Marketing plan (plans-pricing.ts)      → SubscriptionTier   → finite gates
 *   Pay As You Go (free)                   → FREE               → API at 60/min, solo, 1 org
 *   Creator                                → CREATOR            → API at 120/min, solo, 1 org, monthly credits, no BYOK
 *   Pro                                    → PRO                → API at 300/min, solo, 1 org, monthly credits
 *   Team                                   → TEAM               → API at 450/min, 5 seats, 3 orgs, monthly credits
 *   Scale                                  → SCALE              → API, unlimited seats/orgs
 *   Enterprise                             → ENTERPRISE         → custom API, unlimited seats/orgs
 *
 * Enforcement lives in the API:
 *   - seat gate:    apps/server/api/src/helpers/guards/member-credits/member-credits.guard.ts
 *   - issuance gate:  apps/server/api/src/helpers/guards/api-access/api-access.guard.ts
 *   - rate limiting:  apps/server/api/src/collections/api-keys/services/api-keys.service.ts
 *   - BYOK gate:      apps/server/api/src/services/byok/byok.service.ts (paid subscription grant)
 *
 * The map is keyed on the canonical runtime enum `SubscriptionTier`
 * (@genfeedai/contracts) — the same value persisted on
 * `OrganizationSetting.subscriptionTier` — so no tier can be silently missed
 * (the `Record<SubscriptionTier, …>` is exhaustive and TS-enforced).
 */
import { SubscriptionTier } from '@genfeedai/contracts';

export type TierLimit = number | null;

export type ApiTierEntitlement = {
  /** Whether the tier may mint API keys and authenticate requests with them. */
  apiAccess: boolean;
  /**
   * Requests-per-minute ceiling applied to API-key-authenticated requests.
   *  - a positive number → that per-minute limit
   *  - `0`               → no API access (the limiter denies every request)
   *  - `null`            → no platform-enforced ceiling (Enterprise: custom / negotiated per SLA)
   */
  apiRateLimit: number | null;
};

export type TierPlanEntitlement = ApiTierEntitlement & {
  /** Connected brand kits. `null` means no platform-enforced product cap. */
  brandLimit: TierLimit;
  /**
   * Whether the tier may bring its own provider keys (BYOK). Paid cloud only;
   * BYOK usage never draws credits and carries no per-usage fee. Self-hosted
   * is not gated by this flag.
   */
  byokAccess: boolean;
  /** Connected publishing/integration channels. `null` means unlimited. */
  channelLimit: TierLimit;
  /** Owned organizations/workspaces. `null` means unlimited organizations. */
  organizationLimit: TierLimit;
  /** Organization seats. `null` means unlimited team seats. */
  seatLimit: TierLimit;
  /**
   * Whether the tier may create custom model trainings (LoRA / brand models).
   * GPU-backed; paid cloud only. Self-hosted is not gated by this flag.
   */
  trainingAccess: boolean;
};

export type LimitedPlanResource =
  | 'brands'
  | 'channels'
  | 'organizations'
  | 'seats';

/** Sentinel for product limits that are unlimited for a tier. */
export const PLAN_LIMIT_UNLIMITED = null;

/** PAYG solo workspace seat cap. */
export const FREE_SEAT_LIMIT = 1;
/** Free single-organization workspace cap. */
export const SINGLE_ORGANIZATION_LIMIT = 1;

/** API ceiling for the free (Pay As You Go) tier, in requests per minute. */
export const FREE_API_RATE_LIMIT = 60;

/** API ceiling for the Creator tier, in requests per minute. */
export const CREATOR_API_RATE_LIMIT = 120;

/** API ceiling for the Pro tier, in requests per minute. */
export const PRO_API_RATE_LIMIT = 300;

/** API ceiling for the Team tier, in requests per minute. */
export const TEAM_API_RATE_LIMIT = 450;

/** Team seat cap: a small team sharing one plan. */
export const TEAM_SEAT_LIMIT = 5;

export const TEAM_CLIENT_WORKSPACE_LIMIT = 3;
/** The shared billing account also counts the team's own workspace. */
const TEAM_ORGANIZATION_LIMIT = 1 + TEAM_CLIENT_WORKSPACE_LIMIT;

/** Fixed API ceiling for the Scale tier. */
export const SCALE_API_RATE_LIMIT = 600;

/**
 * Exhaustive tier → cloud entitlement map. The free and Pro tiers are solo
 * workspaces (API at 60/min and 300/min; BYOK from Pro up); every tier has
 * unlimited brands and channels so credits remain the output meter instead of account topology.
 * Team adds 5 seats and 3 client workspaces; Scale lifts both caps.
 */
export const TIER_PLAN_ENTITLEMENTS: Record<
  SubscriptionTier,
  TierPlanEntitlement
> = {
  [SubscriptionTier.FREE]: {
    apiAccess: true,
    apiRateLimit: FREE_API_RATE_LIMIT,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: false,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: SINGLE_ORGANIZATION_LIMIT,
    seatLimit: FREE_SEAT_LIMIT,
    trainingAccess: false,
  },
  [SubscriptionTier.CREATOR]: {
    apiAccess: true,
    apiRateLimit: CREATOR_API_RATE_LIMIT,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: false,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: SINGLE_ORGANIZATION_LIMIT,
    seatLimit: FREE_SEAT_LIMIT,
    trainingAccess: false,
  },
  [SubscriptionTier.PRO]: {
    apiAccess: true,
    apiRateLimit: PRO_API_RATE_LIMIT,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: true,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: SINGLE_ORGANIZATION_LIMIT,
    seatLimit: FREE_SEAT_LIMIT,
    trainingAccess: false,
  },
  [SubscriptionTier.TEAM]: {
    apiAccess: true,
    apiRateLimit: TEAM_API_RATE_LIMIT,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: true,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: TEAM_ORGANIZATION_LIMIT,
    seatLimit: TEAM_SEAT_LIMIT,
    trainingAccess: false,
  },
  [SubscriptionTier.SCALE]: {
    apiAccess: true,
    apiRateLimit: SCALE_API_RATE_LIMIT,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: true,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: PLAN_LIMIT_UNLIMITED,
    seatLimit: PLAN_LIMIT_UNLIMITED,
    trainingAccess: true,
  },
  [SubscriptionTier.ENTERPRISE]: {
    apiAccess: true,
    apiRateLimit: null,
    brandLimit: PLAN_LIMIT_UNLIMITED,
    byokAccess: true,
    channelLimit: PLAN_LIMIT_UNLIMITED,
    organizationLimit: PLAN_LIMIT_UNLIMITED,
    seatLimit: PLAN_LIMIT_UNLIMITED,
    trainingAccess: true,
  },
};

/**
 * API-only projection kept for existing call sites and tests.
 */
export const TIER_API_ENTITLEMENTS: Record<
  SubscriptionTier,
  ApiTierEntitlement
> = Object.fromEntries(
  Object.entries(TIER_PLAN_ENTITLEMENTS).map(([tier, entitlement]) => [
    tier,
    {
      apiAccess: entitlement.apiAccess,
      apiRateLimit: entitlement.apiRateLimit,
    },
  ]),
) as Record<SubscriptionTier, ApiTierEntitlement>;

/**
 * Default entitlement for unknown/empty tiers. In managed cloud, an org with
 * no resolvable tier behaves like PAYG/free for product limits and API access.
 */
const DEFAULT_PLAN_ENTITLEMENT = TIER_PLAN_ENTITLEMENTS[SubscriptionTier.FREE];

/**
 * Resolve all cloud entitlements for a subscription tier. Accepts the raw
 * string stored on `OrganizationSetting.subscriptionTier`; unknown/empty tiers
 * fall back to PAYG/free behavior.
 */
export function getPlanEntitlementForTier(
  tier: string | null | undefined,
): TierPlanEntitlement {
  if (!tier) {
    return DEFAULT_PLAN_ENTITLEMENT;
  }
  return (
    TIER_PLAN_ENTITLEMENTS[tier as SubscriptionTier] ?? DEFAULT_PLAN_ENTITLEMENT
  );
}

/**
 * Resolve the API entitlement for a subscription tier. Unknown/empty tiers get
 * the free tier's entitlement.
 */
export function getApiEntitlementForTier(
  tier: string | null | undefined,
): ApiTierEntitlement {
  const entitlement = getPlanEntitlementForTier(tier);
  return {
    apiAccess: entitlement.apiAccess,
    apiRateLimit: entitlement.apiRateLimit,
  };
}

/** Whether a tier may create and use API keys. */
export function hasApiAccess(tier: string | null | undefined): boolean {
  return getApiEntitlementForTier(tier).apiAccess;
}

/** Whether a tier may bring its own provider keys (BYOK). Pro and above. */
export function hasByokAccess(tier: string | null | undefined): boolean {
  return getPlanEntitlementForTier(tier).byokAccess;
}

/**
 * Whether a stored tier is a known paid tier whose plan leaves BYOK out
 * (Creator). Unknown tiers and `free` are not barred here: a paid grant whose
 * tier column has not caught up (a lifetime seat) keeps the access it pays
 * for, and the free tier is already held back by the paid-grant check.
 */
export function isByokBarredTier(tier: string | null | undefined): boolean {
  if (!tier || tier === SubscriptionTier.FREE) {
    return false;
  }
  const entitlement = TIER_PLAN_ENTITLEMENTS[tier as SubscriptionTier];
  return entitlement !== undefined && !entitlement.byokAccess;
}

/** Whether a tier may create custom model trainings (LoRA). Scale and above. */
export function hasTrainingAccess(tier: string | null | undefined): boolean {
  return getPlanEntitlementForTier(tier).trainingAccess;
}

/**
 * Per-minute rate limit for a tier. `null` means no platform-enforced ceiling
 * (Enterprise custom); `0` means the tier has no API access.
 */
export function getApiRateLimitForTier(
  tier: string | null | undefined,
): number | null {
  return getApiEntitlementForTier(tier).apiRateLimit;
}

/** Connected brand-kit limit for a tier. `null` means unlimited. */
export function getBrandLimitForTier(
  tier: string | null | undefined,
): TierLimit {
  return getPlanEntitlementForTier(tier).brandLimit;
}

/** Connected-channel limit for a tier. `null` means unlimited. */
export function getChannelLimitForTier(
  tier: string | null | undefined,
): TierLimit {
  return getPlanEntitlementForTier(tier).channelLimit;
}

/** Seat limit for a tier. `null` means unlimited seats. */
export function getSeatLimitForTier(
  tier: string | null | undefined,
): TierLimit {
  return getPlanEntitlementForTier(tier).seatLimit;
}

/** Organization/workspace limit for a tier. `null` means unlimited. */
export function getOrganizationLimitForTier(
  tier: string | null | undefined,
): TierLimit {
  return getPlanEntitlementForTier(tier).organizationLimit;
}

/** Paid tiers in upgrade order; each lifts more of the finite caps. */
const UPGRADE_ORDER: readonly SubscriptionTier[] = [
  SubscriptionTier.FREE,
  SubscriptionTier.CREATOR,
  SubscriptionTier.PRO,
  SubscriptionTier.TEAM,
  SubscriptionTier.SCALE,
  SubscriptionTier.ENTERPRISE,
];

/**
 * Next tier that lifts the given finite resource cap. Used for upgrade prompts.
 * Seats and organizations step up to Team, then to Scale once Team's caps are
 * reached.
 */
export function getUpgradeTierForLimit(
  resource: LimitedPlanResource,
  tier: string | null | undefined,
): SubscriptionTier | null {
  if (resource !== 'seats' && resource !== 'organizations') {
    return null;
  }

  const currentTier =
    tier && tier in TIER_PLAN_ENTITLEMENTS
      ? (tier as SubscriptionTier)
      : SubscriptionTier.FREE;
  const limitOf = (candidate: SubscriptionTier): TierLimit =>
    resource === 'seats'
      ? TIER_PLAN_ENTITLEMENTS[candidate].seatLimit
      : TIER_PLAN_ENTITLEMENTS[candidate].organizationLimit;
  const currentLimit = limitOf(currentTier);

  if (currentLimit === PLAN_LIMIT_UNLIMITED) {
    return null;
  }

  const currentIndex = UPGRADE_ORDER.indexOf(currentTier);
  return (
    UPGRADE_ORDER.slice(currentIndex + 1).find((candidate) => {
      const candidateLimit = limitOf(candidate);
      return (
        candidateLimit === PLAN_LIMIT_UNLIMITED || candidateLimit > currentLimit
      );
    }) ?? null
  );
}
