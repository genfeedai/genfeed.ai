import { checkoutMetaConsent } from '@api/events/event-meta-consent';
import { buildMetaPurchase } from '@api/events/event-meta-purchase';
import { deriveEventOrderToken } from '@api/events/event-order-token.util';
import { describe, expect, it } from 'vitest';

const token = deriveEventOrderToken('order', 'test-key');
const session = 'cs_test_private';
const privateUrl = `https://genfeed.ai/christmas/photos/${token}`;
const fbp = 'fb.1.1700000000000.1234';
const fbc = 'fb.1.1700000000000.click-ID';
const checkout = {
  paidAt: new Date(1700000000123),
  filmTier: null,
  stripeSessionId: session,
  metaConsent: {
    granted: true,
    fbp,
    fbc,
    ip: '192.0.2.1',
    userAgent: 'Mozilla/5.0',
  },
  order: {
    id: 'order',
    currency: 'eur',
    email: '  BUYER@Example.com ',
    locale: 'de',
    slug: 'christmas',
    attribution: {
      ref: privateUrl,
      landingUrl: `/thanks?session_id=${session}`,
    },
  },
};

describe('Christmas purchase matching', () => {
  it.each(['denied', undefined, 'true', 'granted '])(
    'drops all signals for choice %s',
    (genfeed_consent) => {
      expect(
        checkoutMetaConsent(
          { genfeed_consent, _fbp: fbp, _fbc: fbc },
          '192.0.2.1',
          'Mozilla/5.0',
        ),
      ).toBeUndefined();
    },
  );

  it('only reads the explicit choice and matching cookies', () => {
    expect(
      checkoutMetaConsent(
        { genfeed_consent: 'granted', _fbp: fbp, _fbc: fbc, other: privateUrl },
        '192.0.2.1',
        'Mozilla/5.0',
      ),
    ).toEqual(checkout.metaConsent);
  });

  it.each(['valentines-day', 'mothers-day', 'thanksgiving-ca'])(
    'drops a signal that carries a private %s link',
    (slug) => {
      const consent = checkoutMetaConsent(
        { genfeed_consent: 'granted', _fbp: fbp, _fbc: fbc },
        '192.0.2.1',
        `${slug}/film/order-1`,
      );
      expect(consent?.userAgent).toBeUndefined();
      expect(consent?.fbp).toBe(fbp);
    },
  );

  it('fails closed for missing consent, an unpaid checkout or another event', () => {
    expect(
      buildMetaPurchase({ ...checkout, metaConsent: null }, 399),
    ).toBeNull();
    expect(
      buildMetaPurchase({ ...checkout, metaConsent: { granted: false } }, 399),
    ).toBeNull();
    expect(buildMetaPurchase({ ...checkout, paidAt: null }, 399)).toBeNull();
    expect(
      buildMetaPurchase(
        { ...checkout, order: { ...checkout.order, slug: 'other' } },
        399,
      ),
    ).toBeNull();
  });

  it('uses only the first paid total, normalized email hash and allowlisted matching fields', () => {
    const event = buildMetaPurchase(checkout, 399);
    expect(event).toEqual({
      event_id: 'event-purchase-order',
      event_time: 1700000000,
      action_source: 'website',
      event_name: 'Purchase',
      event_source_url: 'https://genfeed.ai/de/christmas',
      custom_data: {
        content_category: 'photo-pack',
        content_name: 'christmas',
        currency: 'EUR',
        value: 3.99,
      },
      user_data: {
        client_ip_address: '192.0.2.1',
        client_user_agent: 'Mozilla/5.0',
        fbp,
        fbc,
        em: [
          '6a6c26195c3682faa816966af789717c3bfa834eee6c599d667d2b3429c27cfd',
        ],
      },
    });
    expect(buildMetaPurchase(checkout, 399)).toEqual(event);
  });

  it("reports a Valentine's film under its own page", () => {
    const event = buildMetaPurchase(
      {
        ...checkout,
        filmTier: 'classic',
        order: { ...checkout.order, slug: 'valentines-day' },
      },
      5490,
    );
    expect(event?.event_source_url).toBe(
      'https://genfeed.ai/de/valentines-day',
    );
    expect(event?.custom_data.content_name).toBe('valentines-day');
  });

  it('keeps bearer credentials out of every field, including malformed visitor signals', () => {
    const event = buildMetaPurchase(
      {
        ...checkout,
        filmTier: 'keepsake',
        order: { ...checkout.order, locale: privateUrl, currency: 'usd' },
        metaConsent: {
          ...checkout.metaConsent,
          fbc: `fb.1.1700000000000.${token}`,
          fbp: session,
          userAgent: `${privateUrl}?session_id=${session}`,
          ip: privateUrl,
        },
      },
      5990,
    );
    expect(event?.event_source_url).toBe('https://genfeed.ai/christmas');
    expect(event?.custom_data.content_category).toBe('film-keepsake');
    for (const secret of [
      session,
      token,
      'session_id',
      'photos/',
      'BUYER',
      'referrer',
    ]) {
      expect(JSON.stringify(event)).not.toContain(secret);
    }
  });
});
