import { SubscriptionTier } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  CREATOR_API_RATE_LIMIT,
  FREE_API_RATE_LIMIT,
  FREE_SEAT_LIMIT,
  getApiEntitlementForTier,
  getApiRateLimitForTier,
  getBrandLimitForTier,
  getChannelLimitForTier,
  getOrganizationLimitForTier,
  getPlanEntitlementForTier,
  getSeatLimitForTier,
  getUpgradeTierForLimit,
  hasApiAccess,
  hasByokAccess,
  hasTrainingAccess,
  isByokBarredTier,
  PLAN_LIMIT_UNLIMITED,
  SCALE_API_RATE_LIMIT,
  SINGLE_ORGANIZATION_LIMIT,
  TIER_API_ENTITLEMENTS,
  TIER_PLAN_ENTITLEMENTS,
} from '../src/tier-entitlements';

describe('TIER_PLAN_ENTITLEMENTS', () => {
  it('covers every SubscriptionTier', () => {
    for (const tier of Object.values(SubscriptionTier)) {
      expect(TIER_PLAN_ENTITLEMENTS[tier]).toBeDefined();
    }
  });

  it('projects the API-only view consistently', () => {
    for (const tier of Object.values(SubscriptionTier)) {
      expect(TIER_API_ENTITLEMENTS[tier]).toEqual({
        apiAccess: TIER_PLAN_ENTITLEMENTS[tier].apiAccess,
        apiRateLimit: TIER_PLAN_ENTITLEMENTS[tier].apiRateLimit,
      });
    }
  });
});

describe('getPlanEntitlementForTier', () => {
  it('falls back to FREE for null, undefined, empty, and unknown tiers', () => {
    const free = TIER_PLAN_ENTITLEMENTS[SubscriptionTier.FREE];

    expect(getPlanEntitlementForTier(null)).toBe(free);
    expect(getPlanEntitlementForTier(undefined)).toBe(free);
    expect(getPlanEntitlementForTier('')).toBe(free);
    expect(getPlanEntitlementForTier('mystery-tier')).toBe(free);
  });

  it('resolves known tiers from the raw stored string', () => {
    expect(getPlanEntitlementForTier(SubscriptionTier.SCALE)).toBe(
      TIER_PLAN_ENTITLEMENTS[SubscriptionTier.SCALE],
    );
  });
});

describe('API entitlements', () => {
  it('grants API access to free tiers, and to tiers it cannot resolve', () => {
    expect(hasApiAccess(SubscriptionTier.FREE)).toBe(true);
    expect(hasApiAccess(null)).toBe(true);
  });

  it('grants API access on every paid tier', () => {
    expect(hasApiAccess(SubscriptionTier.SCALE)).toBe(true);
    expect(hasApiAccess(SubscriptionTier.ENTERPRISE)).toBe(true);
  });

  it('returns per-tier rate limits', () => {
    expect(getApiRateLimitForTier(SubscriptionTier.FREE)).toBe(
      FREE_API_RATE_LIMIT,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.SCALE)).toBe(
      SCALE_API_RATE_LIMIT,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.ENTERPRISE)).toBeNull();
  });

  it('projects only API fields through getApiEntitlementForTier', () => {
    expect(getApiEntitlementForTier(SubscriptionTier.SCALE)).toEqual({
      apiAccess: true,
      apiRateLimit: SCALE_API_RATE_LIMIT,
    });
  });
});

describe('product limits', () => {
  it('keeps brands and channels unlimited on every tier', () => {
    for (const tier of Object.values(SubscriptionTier)) {
      expect(getBrandLimitForTier(tier)).toBe(PLAN_LIMIT_UNLIMITED);
      expect(getChannelLimitForTier(tier)).toBe(PLAN_LIMIT_UNLIMITED);
    }
  });

  it('caps seats on free tiers and lifts the cap from Scale upward', () => {
    expect(getSeatLimitForTier(SubscriptionTier.FREE)).toBe(FREE_SEAT_LIMIT);
    expect(getSeatLimitForTier(SubscriptionTier.SCALE)).toBe(
      PLAN_LIMIT_UNLIMITED,
    );
  });

  it('caps organizations below Scale', () => {
    expect(getOrganizationLimitForTier(SubscriptionTier.FREE)).toBe(
      SINGLE_ORGANIZATION_LIMIT,
    );
    expect(getOrganizationLimitForTier(SubscriptionTier.SCALE)).toBe(
      PLAN_LIMIT_UNLIMITED,
    );
    expect(getOrganizationLimitForTier(SubscriptionTier.ENTERPRISE)).toBe(
      PLAN_LIMIT_UNLIMITED,
    );
  });
});

describe('Creator tier', () => {
  it('stays solo with one organization and an API ceiling between PAYG and Pro', () => {
    expect(getSeatLimitForTier(SubscriptionTier.CREATOR)).toBe(FREE_SEAT_LIMIT);
    expect(getOrganizationLimitForTier(SubscriptionTier.CREATOR)).toBe(
      SINGLE_ORGANIZATION_LIMIT,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.CREATOR)).toBe(
      CREATOR_API_RATE_LIMIT,
    );
    expect(CREATOR_API_RATE_LIMIT).toBeGreaterThan(FREE_API_RATE_LIMIT);
    expect(CREATOR_API_RATE_LIMIT).toBeLessThan(
      getApiRateLimitForTier(SubscriptionTier.PRO) as number,
    );
  });

  it('leaves out BYOK and brand model training', () => {
    expect(hasByokAccess(SubscriptionTier.CREATOR)).toBe(false);
    expect(hasTrainingAccess(SubscriptionTier.CREATOR)).toBe(false);
  });

  it('points a capped Creator organization at Team', () => {
    expect(getUpgradeTierForLimit('seats', SubscriptionTier.CREATOR)).toBe(
      SubscriptionTier.TEAM,
    );
  });
});

describe('isByokBarredTier', () => {
  it('bars only a known paid tier whose plan has no BYOK', () => {
    expect(isByokBarredTier(SubscriptionTier.CREATOR)).toBe(true);
    expect(isByokBarredTier(SubscriptionTier.PRO)).toBe(false);
    expect(isByokBarredTier(SubscriptionTier.SCALE)).toBe(false);
    expect(isByokBarredTier(SubscriptionTier.ENTERPRISE)).toBe(false);
  });

  it('leaves free, unknown and empty tiers to the paid-grant check', () => {
    expect(isByokBarredTier(SubscriptionTier.FREE)).toBe(false);
    expect(isByokBarredTier('unknown')).toBe(false);
    expect(isByokBarredTier(null)).toBe(false);
    expect(isByokBarredTier(undefined)).toBe(false);
  });
});

describe('Pro tier', () => {
  it('stays solo with one organization and an API ceiling between PAYG and Scale', () => {
    expect(getSeatLimitForTier(SubscriptionTier.PRO)).toBe(FREE_SEAT_LIMIT);
    expect(getOrganizationLimitForTier(SubscriptionTier.PRO)).toBe(
      SINGLE_ORGANIZATION_LIMIT,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.PRO)).toBe(300);
    expect(getApiRateLimitForTier(SubscriptionTier.PRO)).toBeGreaterThan(
      FREE_API_RATE_LIMIT,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.PRO)).toBeLessThan(
      SCALE_API_RATE_LIMIT,
    );
  });

  it('includes BYOK but keeps brand model training for Scale and above', () => {
    expect(hasByokAccess(SubscriptionTier.PRO)).toBe(true);
    expect(hasTrainingAccess(SubscriptionTier.PRO)).toBe(false);
  });

  it('points a capped Pro organization at Team', () => {
    expect(getUpgradeTierForLimit('seats', SubscriptionTier.PRO)).toBe(
      SubscriptionTier.TEAM,
    );
    expect(getUpgradeTierForLimit('organizations', SubscriptionTier.PRO)).toBe(
      SubscriptionTier.TEAM,
    );
  });
});

describe('Team tier', () => {
  it('shares 5 seats across the home workspace and 3 client workspaces with an API ceiling between Pro and Scale', () => {
    expect(getSeatLimitForTier(SubscriptionTier.TEAM)).toBe(5);
    expect(getOrganizationLimitForTier(SubscriptionTier.TEAM)).toBe(4);
    expect(getApiRateLimitForTier(SubscriptionTier.TEAM)).toBe(450);
    expect(getApiRateLimitForTier(SubscriptionTier.TEAM)).toBeGreaterThan(
      getApiRateLimitForTier(SubscriptionTier.PRO) as number,
    );
    expect(getApiRateLimitForTier(SubscriptionTier.TEAM)).toBeLessThan(
      SCALE_API_RATE_LIMIT,
    );
  });

  it('includes BYOK but keeps brand model training for Scale and above', () => {
    expect(hasByokAccess(SubscriptionTier.TEAM)).toBe(true);
    expect(hasTrainingAccess(SubscriptionTier.TEAM)).toBe(false);
    expect(isByokBarredTier(SubscriptionTier.TEAM)).toBe(false);
  });

  it('points a capped Team organization at Scale', () => {
    expect(getUpgradeTierForLimit('seats', SubscriptionTier.TEAM)).toBe(
      SubscriptionTier.SCALE,
    );
    expect(getUpgradeTierForLimit('organizations', SubscriptionTier.TEAM)).toBe(
      SubscriptionTier.SCALE,
    );
  });
});

describe('hasTrainingAccess', () => {
  it('is denied on free tiers and unknown tiers', () => {
    expect(hasTrainingAccess(SubscriptionTier.FREE)).toBe(false);
    expect(hasTrainingAccess('unknown')).toBe(false);
  });

  it('is granted from Scale upward', () => {
    expect(hasTrainingAccess(SubscriptionTier.SCALE)).toBe(true);
    expect(hasTrainingAccess(SubscriptionTier.ENTERPRISE)).toBe(true);
  });
});

describe('hasByokAccess', () => {
  it('is denied on the free tier, unknown tiers, and the retired byok tier', () => {
    expect(hasByokAccess(SubscriptionTier.FREE)).toBe(false);
    expect(hasByokAccess('byok')).toBe(false);
    expect(hasByokAccess('unknown')).toBe(false);
    expect(hasByokAccess(null)).toBe(false);
  });

  it('is granted from Pro upward', () => {
    expect(hasByokAccess(SubscriptionTier.PRO)).toBe(true);
    expect(hasByokAccess(SubscriptionTier.SCALE)).toBe(true);
    expect(hasByokAccess(SubscriptionTier.ENTERPRISE)).toBe(true);
  });
});

describe('getUpgradeTierForLimit', () => {
  it('suggests Team when solo seats are capped', () => {
    expect(getUpgradeTierForLimit('seats', SubscriptionTier.FREE)).toBe(
      SubscriptionTier.TEAM,
    );
    expect(getUpgradeTierForLimit('seats', null)).toBe(SubscriptionTier.TEAM);
    expect(getUpgradeTierForLimit('seats', 'unknown')).toBe(
      SubscriptionTier.TEAM,
    );
  });

  it('suggests nothing for seats from Scale upward', () => {
    expect(getUpgradeTierForLimit('seats', SubscriptionTier.SCALE)).toBeNull();
    expect(
      getUpgradeTierForLimit('seats', SubscriptionTier.ENTERPRISE),
    ).toBeNull();
  });

  it('suggests Team when a single organization is capped', () => {
    expect(getUpgradeTierForLimit('organizations', SubscriptionTier.FREE)).toBe(
      SubscriptionTier.TEAM,
    );
    expect(
      getUpgradeTierForLimit('organizations', SubscriptionTier.SCALE),
    ).toBeNull();
    expect(
      getUpgradeTierForLimit('organizations', SubscriptionTier.ENTERPRISE),
    ).toBeNull();
  });

  it('suggests nothing for resources that are never capped', () => {
    expect(getUpgradeTierForLimit('brands', SubscriptionTier.FREE)).toBeNull();
    expect(
      getUpgradeTierForLimit('channels', SubscriptionTier.FREE),
    ).toBeNull();
  });
});
