import { randomBytes } from 'node:crypto';

/**
 * Fake provider credentials for tests, launchers and fixtures.
 *
 * Each value has the shape the provider's own validation expects, and is made
 * when the test starts. Source never holds a key-shaped literal, so the secret
 * scan has nothing to match and no ignore entry is ever needed. Prefixes are
 * joined from parts for the same reason: a scan reads source text, not values.
 */

const ALPHANUMERIC =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function token(length: number): string {
  const bytes = randomBytes(length);
  let result = '';
  for (const byte of bytes) {
    result += ALPHANUMERIC[byte % ALPHANUMERIC.length];
  }
  return result;
}

function join(...parts: string[]): string {
  return parts.join('_');
}

/** `sk_test_` plus 24 characters, as Stripe's test secret keys. */
export function fakeStripeSecretKey(): string {
  return join('sk', 'test', token(24));
}

/** `pk_test_` plus 24 characters, as Stripe's test publishable keys. */
export function fakeStripePublishableKey(): string {
  return join('pk', 'test', token(24));
}

/** `whsec_` plus 32 characters, as Stripe's webhook signing secrets. */
export function fakeStripeWebhookSecret(): string {
  return join('whsec', token(32));
}

/** A Stripe object id of the given kind, such as `price` or `cus`. */
export function fakeStripeId(kind: string): string {
  return join(kind, token(14));
}

/** A throwaway account password: long, with a digit, both cases and a symbol. */
export function fakePassword(): string {
  return `${token(20)}-Aa1!`;
}
