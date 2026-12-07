import {
  isAllowedCheckoutUrl,
  resolveAllowedRedirectUrl,
  resolveCheckoutRedirects,
} from '@api/helpers/utils/checkout-redirect/checkout-redirect.util';

const ALLOWED = ['https://app.genfeed.ai', 'https://genfeed.ai/', undefined];
const FALLBACK = 'https://app.genfeed.ai/settings/credits';

describe('resolveAllowedRedirectUrl', () => {
  it.each([
    ['https://app.genfeed.ai/managed-credits/success?session_id=x'],
    ['https://genfeed.ai/skills'],
  ])('keeps %s on an allowed origin', (requestedUrl) => {
    expect(resolveAllowedRedirectUrl(requestedUrl, FALLBACK, ALLOWED)).toBe(
      requestedUrl,
    );
  });

  it.each([
    ['https://evil.example/success'],
    ['https://app.genfeed.ai.evil.example/success'],
    ['http://app.genfeed.ai/success'],
    ['javascript:alert(1)'],
    ['not a url'],
    [''],
    [undefined],
  ])('falls back for %s', (requestedUrl) => {
    expect(resolveAllowedRedirectUrl(requestedUrl, FALLBACK, ALLOWED)).toBe(
      FALLBACK,
    );
  });

  it('falls back when no allowed origin is configured', () => {
    expect(
      resolveAllowedRedirectUrl('https://app.genfeed.ai/x', FALLBACK, [
        undefined,
        '',
      ]),
    ).toBe(FALLBACK);
  });
});

describe('isAllowedCheckoutUrl', () => {
  it.each([
    'https://app.genfeed.ai/settings',
    'https://genfeed.ai/pricing',
    'http://localhost:3000/settings',
    'http://studio.localhost/settings',
  ])('allows %s', (url) => {
    expect(isAllowedCheckoutUrl(url, ALLOWED)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'https://evil.example/settings',
    'https://app.genfeed.ai.evil.example/settings',
    'javascript:alert(1)',
  ])('refuses %s', (url) => {
    expect(isAllowedCheckoutUrl(url, ALLOWED)).toBe(false);
  });
});

describe('resolveCheckoutRedirects', () => {
  it('returns both URLs when both are allowed', () => {
    expect(
      resolveCheckoutRedirects(
        {
          cancelUrl: 'https://app.genfeed.ai/pricing',
          successUrl: 'https://app.genfeed.ai/welcome',
        },
        ALLOWED,
      ),
    ).toEqual({
      cancel: 'https://app.genfeed.ai/pricing',
      success: 'https://app.genfeed.ai/welcome',
    });
  });

  it('returns nothing when either URL is on another origin or missing', () => {
    expect(
      resolveCheckoutRedirects(
        {
          cancelUrl: 'https://app.genfeed.ai/pricing',
          successUrl: 'https://evil.example/welcome',
        },
        ALLOWED,
      ),
    ).toBeUndefined();
    expect(
      resolveCheckoutRedirects(
        { successUrl: 'https://app.genfeed.ai/welcome' },
        ALLOWED,
      ),
    ).toBeUndefined();
  });
});
