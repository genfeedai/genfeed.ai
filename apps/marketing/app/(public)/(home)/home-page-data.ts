import { getMarketingOgImage } from '@data/marketing-og.data';
import { buildSoftwareApplicationJsonLd } from '@data/software-jsonld';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { HOME_SOCIAL_VIDEO } from '@web-components/home/_assets';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedUrl,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata } from 'next';

export const HOME_PATH = '/';

/** The title, description and link previews of the home page in one language. */
export function buildHomeMetadata(locale: MarketingLocale): Metadata {
  const copy = getHomeCopy(locale);
  const previousImages = [getMarketingOgImage('/', 'Genfeed.ai')];
  const languages = languageAlternates(HOME_PATH);
  const url = locale === 'en' ? metadata.url : localizedUrl(HOME_PATH, locale);

  return {
    alternates: {
      canonical: url,
      ...(languages ? { languages } : {}),
    },
    description: copy.meta.description,
    openGraph: {
      description: copy.meta.description,
      images: [...previousImages],
      locale: MARKETING_OG_LOCALES[locale],
      ...(languages
        ? {
            alternateLocale: ['en', ...LOCALIZED_MARKETING_LOCALES]
              .filter((other) => other !== locale)
              .map((other) => MARKETING_OG_LOCALES[other as MarketingLocale]),
          }
        : {}),
      siteName: metadata.name,
      title: copy.meta.title,
      type: 'website',
      url,
      videos: [HOME_SOCIAL_VIDEO],
    },
    title: copy.meta.title,
    twitter: {
      card: 'summary_large_image',
      description: copy.meta.description,
      images: [...previousImages],
      title: copy.meta.title,
    },
  };
}

export function buildHomeJsonLd(locale: MarketingLocale) {
  return buildSoftwareApplicationJsonLd(getHomeCopy(locale).meta.description);
}
