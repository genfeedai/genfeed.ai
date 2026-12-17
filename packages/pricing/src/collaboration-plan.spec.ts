import { SubscriptionTier as Tier } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import {
  assessCollaborationUsage,
  collaborationPlan,
} from './collaboration-plan';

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
