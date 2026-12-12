import { describe, expect, it, vi } from 'vitest';
import {
  isConsentRequiredCountry,
  isConsentRequiredForRequest,
  readConsentChoice,
  serializeConsentCookie,
  updateGoogleConsent,
} from './consent';

describe('isConsentRequiredCountry', () => {
  it.each(['DE', 'mt', ' fr ', 'GB', 'CH', 'NO', 'IS'])(
    'asks visitors in %s',
    (country) => {
      expect(isConsentRequiredCountry(country)).toBe(true);
    },
  );

  it.each(['US', 'BR', 'JP', 'IN'])(
    'does not ask visitors in %s',
    (country) => {
      expect(isConsentRequiredCountry(country)).toBe(false);
    },
  );

  it.each([null, undefined, '', '  '])(
    'asks when the country is unknown (%j)',
    (country) => {
      expect(isConsentRequiredCountry(country)).toBe(true);
    },
  );
});

describe('isConsentRequiredForRequest', () => {
  function request(url: string, country?: string): Request {
    return new Request(url, {
      headers: country ? { 'x-vercel-ip-country': country } : {},
    });
  }

  it('asks hosted visitors in the region, and when their country is unknown', () => {
    expect(
      isConsentRequiredForRequest(request('https://app.genfeed.ai/x', 'FR')),
    ).toBe(true);
    expect(isConsentRequiredForRequest(request('https://genfeed.ai/x'))).toBe(
      true,
    );
  });

  it('does not ask hosted visitors elsewhere', () => {
    expect(
      isConsentRequiredForRequest(request('https://genfeed.ai/x', 'US')),
    ).toBe(false);
  });

  it('never asks off the hosted domain', () => {
    expect(
      isConsentRequiredForRequest(request('http://localhost:3000/x', 'DE')),
    ).toBe(false);
  });
});

describe('readConsentChoice', () => {
  it('reads the answer from among other cookies', () => {
    expect(
      readConsentChoice('theme=dark; genfeed_consent=denied; other=1'),
    ).toBe('denied');
    expect(readConsentChoice('genfeed_consent=granted')).toBe('granted');
  });

  it('ignores a missing, unknown or look-alike value', () => {
    expect(readConsentChoice('theme=dark')).toBeNull();
    expect(readConsentChoice('genfeed_consent=maybe')).toBeNull();
    expect(readConsentChoice('x_genfeed_consent=granted')).toBeNull();
  });
});

describe('serializeConsentCookie', () => {
  it('shares the answer across genfeed.ai subdomains for a year', () => {
    expect(
      serializeConsentCookie('granted', {
        hostname: 'app.genfeed.ai',
        protocol: 'https:',
      }),
    ).toBe(
      'genfeed_consent=granted; Path=/; Max-Age=31536000; SameSite=Lax; Domain=.genfeed.ai; Secure',
    );
  });

  it('stays host-only off the hosted domain', () => {
    expect(
      serializeConsentCookie('denied', {
        hostname: 'localhost',
        protocol: 'http:',
      }),
    ).toBe('genfeed_consent=denied; Path=/; Max-Age=31536000; SameSite=Lax');
  });
});

describe('updateGoogleConsent', () => {
  it('sends the answer for all four consent types', () => {
    const gtag = vi.fn();
    window.gtag = gtag;

    updateGoogleConsent('granted');

    expect(gtag).toHaveBeenCalledWith('consent', 'update', {
      ad_personalization: 'granted',
      ad_storage: 'granted',
      ad_user_data: 'granted',
      analytics_storage: 'granted',
    });
    window.gtag = undefined;
  });

  it('pushes a consent_update event after the consent command', () => {
    const calls: string[] = [];
    window.gtag = vi.fn(() => calls.push('consent'));
    window.dataLayer = [];
    const push = window.dataLayer.push.bind(window.dataLayer);
    window.dataLayer.push = (...items) => {
      calls.push('event');
      return push(...items);
    };

    updateGoogleConsent('granted');

    expect(calls).toEqual(['consent', 'event']);
    expect(window.dataLayer).toContainEqual({
      consent: 'granted',
      event: 'consent_update',
    });
    window.gtag = undefined;
    window.dataLayer = undefined;
  });

  it('does nothing where the container is not loaded', () => {
    window.gtag = undefined;
    window.dataLayer = undefined;

    expect(() => updateGoogleConsent('denied')).not.toThrow();
    expect(window.dataLayer).toBeUndefined();
  });
});
