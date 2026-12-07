import { BOOKING_HREF } from '@data/booking.data';
import { buildGenfeedOrganizationJsonLd } from '@data/organization-jsonld';
import { serviceOffering } from '@web-components/landing/service-offering.data';

export function buildDoneWithYouJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Service',
    description: serviceOffering.description,
    name: serviceOffering.name,
    offers: {
      '@type': 'Offer',
      description: serviceOffering.offerDescription,
      priceSpecification: {
        '@type': 'UnitPriceSpecification',
        billingDuration: 'P1M',
        minPrice: serviceOffering.startingMonthlyPrice,
        priceCurrency: 'USD',
        unitText: 'month',
      },
      url: BOOKING_HREF,
    },
    provider: buildGenfeedOrganizationJsonLd(),
    url: 'https://genfeed.ai/done-with-you',
  };
}
