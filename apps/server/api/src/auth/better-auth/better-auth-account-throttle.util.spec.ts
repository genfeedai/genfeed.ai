import type { IBetterAuthRateLimitStore } from './better-auth.types';
import {
  ACCOUNT_SIGN_IN_MAX_ATTEMPTS,
  assertAccountSignInAllowed,
} from './better-auth-account-throttle.util';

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
});
