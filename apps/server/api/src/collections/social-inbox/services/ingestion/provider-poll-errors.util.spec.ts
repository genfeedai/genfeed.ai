import { describe, expect, it } from 'vitest';
import { isProviderRateLimit } from './provider-poll-errors.util';

const rateLimit = { limit: 300, remaining: 299, reset: 1_797_634_919 };

describe('isProviderRateLimit', () => {
  it('does not read an out-of-credits X answer as a rate limit', () => {
    const error = Object.assign(new Error('Request failed with code 402'), {
      code: 402,
      data: { type: 'https://api.x.com/2/problems/credits-depleted' },
      rateLimit,
    });

    expect(isProviderRateLimit(error)).toBe(false);
  });

  it('recognises a 429', () => {
    const error = Object.assign(new Error('Request failed'), {
      code: 429,
      rateLimit: { ...rateLimit, remaining: 0 },
    });

    expect(isProviderRateLimit(error)).toBe(true);
  });
});
