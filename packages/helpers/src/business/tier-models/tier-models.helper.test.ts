import { QualityTier, SubscriptionTier } from '@genfeedai/contracts';
import {
  hasQualityAccess,
  resolveQualityAccessTier,
  resolveSubscriptionTier,
  TIER_QUALITY_ACCESS,
} from '@helpers/business/tier-models/tier-models.helper';
import { describe, expect, it } from 'vitest';

describe('tier-models.helper', () => {
  describe('TIER_QUALITY_ACCESS', () => {
    it('should give FREE tier only BASIC quality', () => {
      expect(TIER_QUALITY_ACCESS[SubscriptionTier.FREE]).toEqual([
        QualityTier.BASIC,
      ]);
    });

    it('should give PRO tier every quality tier, Ultra included', () => {
      expect(TIER_QUALITY_ACCESS[SubscriptionTier.PRO]).toEqual([
        QualityTier.BASIC,
        QualityTier.STANDARD,
        QualityTier.HIGH,
        QualityTier.ULTRA,
      ]);
    });

    it('should give TEAM tier all quality tiers', () => {
      expect(TIER_QUALITY_ACCESS[SubscriptionTier.TEAM]).toEqual([
        QualityTier.BASIC,
        QualityTier.STANDARD,
        QualityTier.HIGH,
        QualityTier.ULTRA,
      ]);
    });

    it('should give SCALE tier all quality tiers', () => {
      expect(TIER_QUALITY_ACCESS[SubscriptionTier.SCALE]).toEqual([
        QualityTier.BASIC,
        QualityTier.STANDARD,
        QualityTier.HIGH,
        QualityTier.ULTRA,
      ]);
    });

    it('should give ENTERPRISE tier all quality tiers', () => {
      expect(TIER_QUALITY_ACCESS[SubscriptionTier.ENTERPRISE]).toEqual([
        QualityTier.BASIC,
        QualityTier.STANDARD,
        QualityTier.HIGH,
        QualityTier.ULTRA,
      ]);
    });

    it('should have an entry for every SubscriptionTier', () => {
      const allTiers = Object.values(SubscriptionTier);
      for (const tier of allTiers) {
        expect(TIER_QUALITY_ACCESS[tier]).toBeDefined();
        expect(TIER_QUALITY_ACCESS[tier].length).toBeGreaterThan(0);
      }
    });
  });

  describe('hasQualityAccess', () => {
    it('should return true when tier has access', () => {
      expect(hasQualityAccess(SubscriptionTier.SCALE, QualityTier.HIGH)).toBe(
        true,
      );
    });

    it('should return false when tier lacks access', () => {
      expect(hasQualityAccess(SubscriptionTier.FREE, QualityTier.ULTRA)).toBe(
        false,
      );
    });

    it('should return true for BASIC on all tiers', () => {
      const allTiers = Object.values(SubscriptionTier);
      for (const tier of allTiers) {
        expect(hasQualityAccess(tier, QualityTier.BASIC)).toBe(true);
      }
    });

    it('should return true for ULTRA on every paid plan and false on FREE', () => {
      for (const tier of [
        SubscriptionTier.PRO,
        SubscriptionTier.SCALE,
        SubscriptionTier.ENTERPRISE,
      ]) {
        expect(hasQualityAccess(tier, QualityTier.ULTRA)).toBe(true);
      }
      expect(hasQualityAccess(SubscriptionTier.FREE, QualityTier.ULTRA)).toBe(
        false,
      );
    });

    it('should return false for unknown subscription tier', () => {
      expect(
        hasQualityAccess('UNKNOWN' as SubscriptionTier, QualityTier.BASIC),
      ).toBe(false);
    });
  });

  describe('resolveSubscriptionTier', () => {
    it('keeps known tiers', () => {
      expect(resolveSubscriptionTier('pro')).toBe(SubscriptionTier.PRO);
      expect(resolveSubscriptionTier('team')).toBe(SubscriptionTier.TEAM);
      expect(resolveSubscriptionTier('scale')).toBe(SubscriptionTier.SCALE);
      expect(resolveSubscriptionTier('enterprise')).toBe(
        SubscriptionTier.ENTERPRISE,
      );
    });

    it('falls back to FREE for legacy, miscased, empty or missing values', () => {
      expect(resolveSubscriptionTier('ENTERPRISE')).toBe(SubscriptionTier.FREE);
      expect(resolveSubscriptionTier('')).toBe(SubscriptionTier.FREE);
      expect(resolveSubscriptionTier(null)).toBe(SubscriptionTier.FREE);
      expect(resolveSubscriptionTier(undefined)).toBe(SubscriptionTier.FREE);
    });
  });

  describe('resolveQualityAccessTier', () => {
    it.each([
      [SubscriptionTier.FREE, true, SubscriptionTier.SCALE],
      [SubscriptionTier.PRO, true, SubscriptionTier.SCALE],
      [SubscriptionTier.ENTERPRISE, true, SubscriptionTier.ENTERPRISE],
      [undefined, true, SubscriptionTier.SCALE],
      [SubscriptionTier.FREE, false, SubscriptionTier.FREE],
      [SubscriptionTier.PRO, null, SubscriptionTier.PRO],
      [undefined, undefined, undefined],
    ])(
      'resolves %s with purchased credits %s to %s',
      (tier, hasPurchased, expected) => {
        expect(resolveQualityAccessTier(tier, hasPurchased)).toBe(expected);
      },
    );

    it('gives a free org that bought credits Ultra quality', () => {
      const tier = resolveQualityAccessTier(SubscriptionTier.FREE, true);
      expect(tier && hasQualityAccess(tier, QualityTier.ULTRA)).toBe(true);
    });
  });
});
