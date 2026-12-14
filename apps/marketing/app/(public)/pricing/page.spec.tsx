import { BOOKING_HREF } from '@data/booking.data';
import * as PageModule from '@public/pricing/page';
import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import type { ResolvingMetadata } from 'next';
import { describe, expect, it } from 'vitest';

runPageModuleTests('apps/marketing/app/(public)/pricing/page', PageModule);

describe('pricing metadata', () => {
  it('names Pro, Scale and the Done with you price', async () => {
    const parent = Promise.resolve({}) as ResolvingMetadata;

    const result = await PageModule.generateMetadata({}, parent);

    expect(result.description).toContain('Pro ($49/month)');
    expect(result.description).toContain('Scale ($499/month)');
    expect(result.description).toContain('Done with you from $999/month');
  });

  it('keeps the meta description inside the search-snippet budget', async () => {
    const parent = Promise.resolve({}) as ResolvingMetadata;

    const result = await PageModule.generateMetadata({}, parent);

    // Ahrefs flags anything over 158 characters as "Meta description too long".
    expect(result.description?.length).toBeGreaterThanOrEqual(100);
    expect(result.description?.length).toBeLessThanOrEqual(158);
  });

  it('keeps the JSON-LD entitlement copy aligned with pricing metadata', () => {
    const jsonLd = PageModule.buildPricingJsonLd();

    expect(jsonLd.description).toContain(
      'Pro ($49/month) adds every app and monthly credits',
    );
    expect(jsonLd.description).toContain(
      'Scale ($499/month) adds unlimited seats and client workspaces',
    );
    expect(jsonLd.description).toContain('Done with you is from $999/month');
  });
  it.each([
    ['fr', 'Paiement à l’usage'],
    ['de', 'Nutzungsbasiert'],
    ['es', 'Pago por uso'],
  ] as const)('names the PAYG offer in %s', (locale, name) => {
    const names = PageModule.buildPricingJsonLd(locale).mainEntity.offers.map(
      (offer) => offer.name,
    );
    expect(names).toContain(name);
    expect(names).not.toContain('Pay As You Go');
  });
  it('lists PAYG from its smallest credit pack and Pro as a monthly offer, with the managed retainer as a separate service', () => {
    const jsonLd = PageModule.buildPricingJsonLd();
    const payg = jsonLd.mainEntity.offers.find(
      (offer) => offer.name === 'Pay As You Go',
    );
    expect(payg?.price).toBe('10');
    expect(payg?.priceSpecification).toBeUndefined();
    const pro = jsonLd.mainEntity.offers.find((offer) => offer.name === 'Pro');
    expect(pro?.price).toBe('49');
    expect(pro?.priceSpecification).toMatchObject({
      billingDuration: 'P1M',
      price: '49',
      priceCurrency: 'USD',
    });
    expect(jsonLd.about).toMatchObject({
      '@type': 'Service',
      name: 'Done with you',
      offers: {
        url: BOOKING_HREF,
        priceSpecification: {
          minPrice: 999,
          billingDuration: 'P1M',
          priceCurrency: 'USD',
        },
      },
    });
  });

  it('gives every unit price specification of an offer the offer price and currency', () => {
    const { offers } = PageModule.buildPricingJsonLd().mainEntity;
    const specified = offers.filter((offer) => offer.priceSpecification);

    expect(specified.map((offer) => offer.name)).toEqual([
      'Creator',
      'Pro',
      'Team',
      'Scale',
    ]);
    for (const offer of specified) {
      expect(offer.priceSpecification).toMatchObject({
        '@type': 'UnitPriceSpecification',
        price: offer.price,
        priceCurrency: offer.priceCurrency,
      });
    }
  });
});
