import { stringifyJsonLd } from '@data/json-ld';
import { buildGenfeedOrganizationJsonLd } from '@data/organization-jsonld';
import type { PlanTier } from '@genfeedai/pricing';
import { PAYG_MIN_PURCHASE_USD, websitePlans } from '@genfeedai/pricing';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { buildDoneWithYouJsonLd } from '@web-components/landing/service-offering-jsonld';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { getPricingCopy } from '@website-src/i18n/copy/pricing';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  localizedUrl,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';

export const PRICING_PATH = '/pricing';

// @genfeedai/pricing is the contract: PAYG and Pro are one seat, Scale and
// Enterprise have unlimited seats and client workspaces. page.spec.tsx pins
// this wording and its length: a 205-character description was truncated in
// search results and flagged "Meta description too long" by the 2026-08-19
// site audit.
export function buildPricingMetadata(locale: MarketingLocale) {
  const copy = getPricingCopy(locale);
  const path = localizedPath(PRICING_PATH, locale);
  const generate = createPageMetadataWithCanonical(
    copy.meta.title,
    copy.meta.description,
    path,
  );

  return async (
    props: Parameters<typeof generate>[0],
    parent: ResolvingMetadata,
  ): Promise<Metadata> => {
    const base = await generate(props, parent);
    const languages = languageAlternates(PRICING_PATH);

    return {
      ...base,
      alternates: {
        ...base.alternates,
        ...(languages ? { languages } : {}),
      },
      openGraph: {
        ...base.openGraph,
        locale: MARKETING_OG_LOCALES[locale],
        ...(languages
          ? {
              alternateLocale: ['en', ...LOCALIZED_MARKETING_LOCALES]
                .filter((other) => other !== locale)
                .map((other) => MARKETING_OG_LOCALES[other as MarketingLocale]),
            }
          : {}),
      },
    };
  };
}

export function buildPricingJsonLd(
  locale: MarketingLocale = DEFAULT_MARKETING_LOCALE,
) {
  const copy = getPricingCopy(locale);
  const url = localizedUrl(PRICING_PATH, locale);

  return {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    about: buildDoneWithYouJsonLd(),
    description: copy.jsonLd.description,
    inLanguage: locale,
    mainEntity: {
      '@type': 'Product',
      brand: buildGenfeedOrganizationJsonLd(),
      description: copy.jsonLd.productDescription,
      image: metadata.cards.default,
      name: 'Genfeed',
      // Enterprise is quote-only. A schema.org Offer needs a price or a
      // priceSpecification, and inventing one would misstate the deal, so
      // quote-only tiers are left out of the offer list entirely.
      offers: websitePlans
        .filter((plan) => plan.price != null)
        .map((plan) => {
          // Pay As You Go has no monthly price; its offer is the smallest pack.
          const price = String(
            plan.price === 0 ? PAYG_MIN_PURCHASE_USD : plan.price,
          );
          return {
            '@type': 'Offer',
            description: copy.jsonLd.offers[plan.tier as PlanTier],
            name: plan.tier === 'payg' ? copy.plans.paygName : plan.label,
            price,
            priceCurrency: 'USD',
            // A UnitPriceSpecification carries its own price: without one,
            // Google's Product check reports "Missing required price".
            priceSpecification:
              plan.type === 'subscription'
                ? {
                    '@type': 'UnitPriceSpecification',
                    billingDuration: 'P1M',
                    price,
                    priceCurrency: 'USD',
                  }
                : undefined,
            url,
          };
        }),
    },
    name: copy.jsonLd.name,
    url,
  };
}

export function buildPricingJsonLdScript(locale: MarketingLocale): string {
  return stringifyJsonLd(buildPricingJsonLd(locale));
}
