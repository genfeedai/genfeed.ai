import { OUTLIER_NICHE_SEEDS } from '@api/collections/outlier-library/data/outlier-niche-seeds';
import { Platform } from '@genfeedai/contracts';
import { OUTLIER_NICHES } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';

describe('OUTLIER_NICHE_SEEDS', () => {
  it('uses only niches from the fixed list', () => {
    for (const seed of OUTLIER_NICHE_SEEDS) {
      expect(OUTLIER_NICHES).toContain(seed.niche);
    }
  });

  it('names every X creator by a handle X allows', () => {
    const handles = OUTLIER_NICHE_SEEDS.filter(
      (seed) => seed.platform === Platform.TWITTER,
    ).map((seed) => seed.handle);
    expect(handles.length).toBeGreaterThan(0);
    for (const handle of handles) {
      expect(handle).toMatch(/^[a-z0-9_]{1,15}$/);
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
