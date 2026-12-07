import { OUTLIER_NICHE_SEEDS } from '@api/collections/outlier-library/data/outlier-niche-seeds';
import { OUTLIER_NICHES } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

describe('OUTLIER_NICHE_SEEDS', () => {
  it('uses only niches from the fixed list', () => {
    for (const seed of OUTLIER_NICHE_SEEDS) {
      expect(OUTLIER_NICHES).toContain(seed.niche);
    }
  });

  it('lists each creator once, as a bare lowercase handle', () => {
    const keys = OUTLIER_NICHE_SEEDS.map(
      (seed) => `${seed.platform}:${seed.handle}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
    for (const seed of OUTLIER_NICHE_SEEDS) {
      expect(seed.handle).toBe(seed.handle.trim().toLowerCase());
      expect(seed.handle.startsWith('@')).toBe(false);
    }
  });
});
