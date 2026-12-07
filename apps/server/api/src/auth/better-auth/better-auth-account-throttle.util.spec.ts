import type { IBetterAuthRateLimitStore } from './better-auth.types';
import {
  ACCOUNT_SIGN_IN_MAX_ATTEMPTS,
  assertAccountSignInAllowed,
} from './better-auth-account-throttle.util';
import { createFakeRateLimitRedis } from './better-auth-rate-limit.testing';
import { buildRedisRateLimitStore } from './better-auth-rate-limit.util';

describe('assertAccountSignInAllowed', () => {
  const consume = vi.fn();
  const store: IBetterAuthRateLimitStore = { consume };

  beforeEach(() => consume.mockReset());

  it('counts attempts per mailbox, whatever the case or spacing of the address', async () => {
    consume.mockResolvedValue({ allowed: true, retryAfter: null });

    await assertAccountSignInAllowed(store, 'Victim@Example.com');
    await assertAccountSignInAllowed(store, ' victim@example.com ');

    expect(consume).toHaveBeenCalledTimes(2);
    expect(consume.mock.calls[0]?.[0]).toBe(consume.mock.calls[1]?.[0]);
    expect(consume.mock.calls[0]?.[1]).toMatchObject({
      max: ACCOUNT_SIGN_IN_MAX_ATTEMPTS,
    });
  });

  it('does not store the address itself in the counter key', async () => {
    consume.mockResolvedValue({ allowed: true, retryAfter: null });

    await assertAccountSignInAllowed(store, 'victim@example.com');

    expect(JSON.stringify(consume.mock.calls)).not.toContain('victim');
  });

  it('refuses with 429 once the account is over its budget', async () => {
    consume.mockResolvedValue({ allowed: false, retryAfter: 120 });

    await expect(
      assertAccountSignInAllowed(store, 'victim@example.com'),
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it('lets the sign-in through when the counter is unavailable', async () => {
    consume.mockRejectedValueOnce(new Error('redis down'));
    await expect(
      assertAccountSignInAllowed(store, 'victim@example.com'),
    ).resolves.toBeUndefined();

    consume.mockResolvedValueOnce(null);
    await expect(
      assertAccountSignInAllowed(store, 'victim@example.com'),
    ).resolves.toBeUndefined();
  });

  it('ignores a request without a usable address', async () => {
    await assertAccountSignInAllowed(store, undefined);
    await assertAccountSignInAllowed(store, '   ');

    expect(consume).not.toHaveBeenCalled();
  });

  describe('against the real counter', () => {
    const MINUTE_MS = 60_000;

    afterEach(() => {
      vi.useRealTimers();
    });

    const attempt = (realStore: IBetterAuthRateLimitStore) =>
      assertAccountSignInAllowed(realStore, 'victim@example.com').then(
        () => 'allowed',
        () => 'refused',
      );

    it('refuses the attempt after the budget when they arrive together', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-07T10:00:30Z'));
      const realStore = buildRedisRateLimitStore({
        instance: createFakeRateLimitRedis(),
        isReady: true,
      });

      const results: string[] = [];
      for (let index = 0; index <= ACCOUNT_SIGN_IN_MAX_ATTEMPTS; index += 1) {
        results.push(await attempt(realStore));
      }

      expect(results.slice(0, ACCOUNT_SIGN_IN_MAX_ATTEMPTS)).toEqual(
        Array(ACCOUNT_SIGN_IN_MAX_ATTEMPTS).fill('allowed'),
      );
      expect(results.at(-1)).toBe('refused');
    });

    it('does not add up attempts spread thinly over a long time', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-07T10:00:30Z'));
      const realStore = buildRedisRateLimitStore({
        instance: createFakeRateLimitRedis(),
        isReady: true,
      });

      const results: string[] = [];
      for (let index = 0; index <= ACCOUNT_SIGN_IN_MAX_ATTEMPTS; index += 1) {
        results.push(await attempt(realStore));
        vi.advanceTimersByTime(9.5 * MINUTE_MS);
      }

      expect(new Set(results)).toEqual(new Set(['allowed']));
    });
  });
});
