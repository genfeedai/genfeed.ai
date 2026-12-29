import { createTenantTtlCache } from '@api/services/media-urls/media-signing-cache.util';
import {
  BrandGuardedMap,
  mayShareCache,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';

describe('values shared between callers', () => {
  it('lets a caller without a brand limit share anything', () => {
    expect(mayShareCache()).toBe(true);
    expect(mayShareCache({ brandId: 'brand-b' })).toBe(true);
  });

  it('lets a limited execution share only its brands and neutral values', () => {
    runWithBrandLimit(['brand-a'], () => {
      expect(mayShareCache()).toBe(false);
      expect(mayShareCache({ brandId: 'brand-b' })).toBe(false);
      expect(mayShareCache({ brandId: 'brand-a' })).toBe(true);
      expect(mayShareCache({ isBrandNeutral: true })).toBe(true);
    });
  });

  it('hides a process-wide map from a limited execution', () => {
    const map = new BrandGuardedMap<string, string>();
    map.set('org', 'every brand');

    runWithBrandLimit(['brand-a'], () => {
      expect(map.get('org')).toBeUndefined();
      expect(map.has('org')).toBe(false);
      map.set('org', 'one brand');
      map.set('new', 'one brand');
    });

    expect(map.get('org')).toBe('every brand');
    expect(map.has('new')).toBe(false);
  });

  it('hides a tenant cache from a limited execution', () => {
    const cache = createTenantTtlCache<string>();
    cache.set('org', 'key', 'every brand', 0);

    runWithBrandLimit(['brand-a'], () => {
      expect(cache.partition('org', ['key'], 1).hits).toEqual([]);
      cache.set('org', 'key', 'one brand', 1);
    });

    expect(cache.partition('org', ['key'], 1).hits).not.toContain('one brand');
  });
});
