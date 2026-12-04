import { describe, expect, it } from 'vitest';
import {
  fakePassword,
  fakeStripeId,
  fakeStripePublishableKey,
  fakeStripeSecretKey,
  fakeStripeWebhookSecret,
} from './fake-secrets';

describe('fake secrets', () => {
  it.each([
    ['secret key', fakeStripeSecretKey, /^sk_test_[A-Za-z0-9]{24}$/u],
    ['publishable key', fakeStripePublishableKey, /^pk_test_[A-Za-z0-9]{24}$/u],
    ['webhook secret', fakeStripeWebhookSecret, /^whsec_[A-Za-z0-9]{32}$/u],
    ['price id', () => fakeStripeId('price'), /^price_[A-Za-z0-9]{14}$/u],
    ['password', fakePassword, /^[A-Za-z0-9]{20}-Aa1!$/u],
  ])('makes a %s in the provider shape', (_name, make, shape) => {
    expect(make()).toMatch(shape);
  });

  it('makes a different value every time', () => {
    expect(fakeStripeWebhookSecret()).not.toBe(fakeStripeWebhookSecret());
  });
});
