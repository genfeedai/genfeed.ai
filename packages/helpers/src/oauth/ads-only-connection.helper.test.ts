import { describe, expect, it } from 'vitest';
import { isAdsOnlyConnection } from './ads-only-connection.helper';

describe('isAdsOnlyConnection', () => {
  it.each([
    [true, 'a Facebook login without a Page', 'facebook', null, 'Person'],
    [true, 'the same login as Prisma stores it', 'FACEBOOK', null, 'Person'],
    [false, 'a Facebook Page', 'facebook', '111', 'Acme Page'],
    [false, 'a sign-in that never finished', 'facebook', null, null],
    [false, 'another platform', 'instagram', null, 'Person'],
  ])('is %s for %s', (expected, _name, platform, externalId, externalName) => {
    expect(isAdsOnlyConnection({ externalId, externalName, platform })).toBe(
      expected,
    );
  });
});
