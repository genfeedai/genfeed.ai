import { stringifyJsonLd } from '@data/json-ld';
import type { ModelPrices } from '@data/model-prices';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { getFaqCategories, getFaqPageCopy } from '@website-src/i18n/copy/faq';
import {
  LOCALIZED_MARKETING_LOCALES,
  localeAlternates,
  MARKETING_OG_LOCALES,
  type MarketingLocale,
} from '@website-src/i18n/marketing-locales';
import type { Metadata } from 'next';

export const FAQ_PATH = '/faq';

type PreviousImages = NonNullable<Metadata['openGraph']>['images'];

/** Title, description, canonical URL and language links of /faq in one language. */
export function buildFaqMetadata(
  locale: MarketingLocale,
  previousImages: PreviousImages,
): Metadata {
  const copy = getFaqPageCopy(locale);
  const title = `${copy.metaTitle} | ${metadata.name}`;
  const alternates = localeAlternates(FAQ_PATH, locale);
  const images = Array.isArray(previousImages)
    ? previousImages
    : previousImages
      ? [previousImages]
      : [];

  return {
    alternates,
    description: copy.metaDescription,
    openGraph: {
      alternateLocale: [
        'en',
        ...LOCALIZED_MARKETING_LOCALES.filter((other) => other !== locale),
      ]
        .filter((other) => other !== locale)
        .map((other) => MARKETING_OG_LOCALES[other as MarketingLocale]),
      description: copy.metaDescription,
      images: [...images],
      locale: MARKETING_OG_LOCALES[locale],
      siteName: metadata.name,
      title,
      type: 'website',
      url: alternates.canonical,
    },
    title,
    twitter: {
      card: 'summary_large_image',
      description: copy.metaDescription,
      images: [...images],
      title,
    },
  };
}

export function buildFaqJsonLd(
  locale: MarketingLocale,
  prices: ModelPrices,
): string {
  return stringifyJsonLd({
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: locale,
    mainEntity: getFaqCategories(locale, prices).flatMap((category) =>
      category.questions.map((item) => ({
        '@type': 'Question',
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.answer,
        },
        name: item.question,
      })),
    ),
  });
}
