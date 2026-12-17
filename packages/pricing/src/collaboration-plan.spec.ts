import { SubscriptionTier as Tier } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  assessCollaborationUsage,
  collaborationPlan,
  evaluateCollaborationChange,
  protectedCollaborationLimits,
} from './collaboration-plan';
import { getChannelLimitForTier } from './tier-entitlements';

const solo = { brands: 1, editors: 1, organizations: 1, reviewers: 0 };
describe('collaboration rollout', () => {
  it.each([
    [Tier.FREE, 1, Tier.CREATOR],
    [Tier.CREATOR, 3, Tier.PRO],
    [Tier.PRO, 10, Tier.TEAM],
    [Tier.TEAM, 100, Tier.SCALE],
  ] as const)(
    'finds the upgrade at the %s brand boundary',
    (tier, brands, next) => {
      expect(
        assessCollaborationUsage(tier, { ...solo, brands }).exceeded,
      ).toEqual([]);
      expect(
        assessCollaborationUsage(tier, { ...solo, brands: brands + 1 }),
      ).toEqual({ exceeded: ['brands'], upgradeTier: next });
    },
  );
  it('finds a plan covering every overage together', () => {
    expect(
      assessCollaborationUsage(Tier.PRO, {
        brands: 11,
        editors: 6,
        organizations: 4,
        reviewers: 4,
      }),
    ).toEqual({
      exceeded: ['brands', 'organizations', 'editors', 'reviewers'],
      upgradeTier: Tier.SCALE,
    });
    expect(
      assessCollaborationUsage(Tier.PRO, { ...solo, reviewers: 3 }).upgradeTier,
    ).toBeNull();
    expect(
      assessCollaborationUsage(Tier.TEAM, {
        brands: 100,
        editors: 5,
        organizations: 4,
        reviewers: 500,
      }).exceeded,
    ).toEqual([]);
  });
  it('preserves existing Scale seats without applying grandfathering to new upgrades', () => {
    const usage = { ...solo, editors: 21 };
    expect(assessCollaborationUsage(Tier.SCALE, usage, true).exceeded).toEqual(
      [],
    );
    expect(assessCollaborationUsage(Tier.SCALE, usage).upgradeTier).toBe(
      Tier.ENTERPRISE,
    );
    expect(assessCollaborationUsage(Tier.TEAM, usage, true).upgradeTier).toBe(
      Tier.ENTERPRISE,
    );
  });
  it('computes extra credits against PAYG at list price', () => {
    expect(
      [Tier.CREATOR, Tier.PRO, Tier.TEAM, Tier.SCALE].map(
        (tier) => collaborationPlan(tier).bonusCredits,
      ),
    ).toEqual([100, 600, 3100, 20100]);
  });
  it('rejects invalid counts', () => {
    expect(() =>
      assessCollaborationUsage(Tier.FREE, { ...solo, brands: -1 }),
    ).toThrow(RangeError);
  });
});

describe('billing account transitions', () => {
  const effectiveAt = new Date('2027-01-01T00:00:00Z');
  const existing = { brands: 11, editors: 6, organizations: 2, reviewers: 4 };
  const downgrade = { tier: Tier.PRO, effectiveAt };
  const subscription = {
    tier: Tier.SCALE,
    protectedLimits: protectedCollaborationLimits(Tier.SCALE, existing),
    downgrade,
  };
  it('keeps existing Scale editors until renewal, then blocks growth immediately', () => {
    const growth = { ...existing, editors: 31 };
    expect(
      evaluateCollaborationChange(
        subscription,
        existing,
        growth,
        new Date(effectiveAt.getTime() - 1),
      ),
    ).toMatchObject({
      tier: Tier.SCALE,
      credits: 70000,
      blocked: [],
      brandRestrictionAt: null,
    });
    expect(
      evaluateCollaborationChange(subscription, existing, growth, effectiveAt),
    ).toMatchObject({
      tier: Tier.PRO,
      credits: 5500,
      blocked: ['editors'],
      upgradeTier: Tier.ENTERPRISE,
      excessBrandsReadOnly: false,
      brandRestrictionAt: new Date('2027-01-31T00:00:00Z'),
    });
  });
  it('allows reductions throughout adjustment and identifies only the remaining excess', () => {
    const adjusted = { ...existing, brands: 10, editors: 3, reviewers: 3 };
    const end = new Date('2027-01-31T00:00:00Z');
    expect(
      evaluateCollaborationChange(subscription, existing, existing, end),
    ).toMatchObject({
      excessBrandsReadOnly: true,
      brandRestrictionAt: end,
    });
    expect(
      evaluateCollaborationChange(subscription, existing, adjusted, end),
    ).toMatchObject({
      blocked: [],
      excessBrandsReadOnly: false,
      brandRestrictionAt: null,
      excess: { editors: 2, organizations: 1 },
      nearLimit: ['brands', 'reviewers'],
    });
    expect(
      evaluateCollaborationChange(subscription, existing, solo, end),
    ).toMatchObject({
      blocked: [],
      excessBrandsReadOnly: false,
      brandRestrictionAt: null,
    });
  });
  it('preserves a fixed brand allowance without treating each new request as grandfathered', () => {
    const snapshot = { ...solo, brands: 12 };
    const account = {
      tier: Tier.PRO,
      protectedLimits: protectedCollaborationLimits(Tier.PRO, snapshot),
    };
    expect(
      evaluateCollaborationChange(account, solo, snapshot, effectiveAt).blocked,
    ).toEqual([]);
    expect(
      evaluateCollaborationChange(
        account,
        snapshot,
        { ...snapshot, brands: 13 },
        effectiveAt,
      ),
    ).toMatchObject({
      blocked: ['brands'],
      upgradeTier: Tier.TEAM,
    });
  });
  it('warns at 80 percent and keeps social connections unlimited on every plan', () => {
    expect(
      evaluateCollaborationChange(
        { tier: Tier.TEAM },
        solo,
        { ...solo, brands: 80, editors: 4 },
        effectiveAt,
      ).nearLimit,
    ).toEqual(['brands', 'editors']);
    for (const tier of Object.values(Tier))
      expect(getChannelLimitForTier(tier)).toBeNull();
  });
  it('rejects invalid snapshots, dates and non-downgrades', () => {
    expect(() =>
      protectedCollaborationLimits(Tier.PRO, { ...solo, editors: -1 }),
    ).toThrow();
    expect(() =>
      evaluateCollaborationChange(subscription, solo, solo, new Date(NaN)),
    ).toThrow();
    expect(() =>
      evaluateCollaborationChange(
        { tier: Tier.TEAM, protectedLimits: { brands: -1 } },
        solo,
        solo,
        effectiveAt,
      ),
    ).toThrow();
    expect(() =>
      evaluateCollaborationChange(
        { tier: Tier.FREE, downgrade },
        solo,
        solo,
        effectiveAt,
      ),
    ).toThrow();
    expect(() =>
      evaluateCollaborationChange(
        subscription,
        solo,
        { ...solo, brands: 1.5 },
        effectiveAt,
      ),
    ).toThrow();
  });
});
