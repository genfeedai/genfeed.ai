import type { ChristmasRecipient } from '@genfeedai/contracts/constants';
import { createGiftPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { filmCopy } from './film-copy';

declare const __CHRISTMAS_OG_LOCALES__: string;
const ogLocales: typeof MARKETING_OG_LOCALES =
  typeof __CHRISTMAS_OG_LOCALES__ === 'string'
    ? JSON.parse(__CHRISTMAS_OG_LOCALES__)
    : MARKETING_OG_LOCALES;

export const CHRISTMAS_PATH = '/christmas';

/** The photo packs, apart from the film that /christmas sells. */
export const CHRISTMAS_PHOTOS_PATH = '/christmas/photos';

/** Title, description, canonical URL and language links of /christmas in one language. */
export function buildChristmasMetadata(
  locale: MarketingLocale,
  recipient?: ChristmasRecipient,
) {
  const { t, gift, example } = filmCopy(locale);
  return buildLocalizedMetadata(
    recipient ? `${CHRISTMAS_PATH}/${recipient}` : CHRISTMAS_PATH,
    locale,
    recipient ? gift(recipient) : t('title'),
    recipient ? example(recipient) : t('intro'),
  );
}

/** Title, description, canonical URL and language links of /christmas/photos in one language. */
export function buildChristmasPhotosMetadata(locale: MarketingLocale) {
  const { meta } = getChristmasCopy(locale);
  return buildLocalizedMetadata(
    CHRISTMAS_PHOTOS_PATH,
    locale,
    meta.title,
    meta.description,
  );
}

function buildLocalizedMetadata(
  path: string,
  locale: MarketingLocale,
  title: string,
  description: string,
) {
  const generate = createGiftPageMetadataWithCanonical(
    title,
    description,
    localizedPath(path, locale),
  );

  return async (
    props: Parameters<typeof generate>[0],
    parent: ResolvingMetadata,
  ): Promise<Metadata> => {
    const base = await generate(props, parent);
    const languages = languageAlternates(path);

    return {
      ...base,
      alternates: {
        ...base.alternates,
        ...(languages ? { languages } : {}),
      },
      openGraph: {
        ...base.openGraph,
        locale: ogLocales[locale],
        ...(languages
          ? {
              alternateLocale: ['en', ...LOCALIZED_MARKETING_LOCALES]
                .filter((other) => other !== locale)
                .map((other) => ogLocales[other as MarketingLocale]),
            }
          : {}),
      },
    };
  };
}

/**
 * The thank-you and photos pages hold a buyer's private link: never indexed,
 * never followed, no canonical or language set, and no cached copy.
 */
export function buildPrivateChristmasMetadata(title: string): Metadata {
  return {
    robots: {
      follow: false,
      index: false,
      noarchive: true,
      nocache: true,
      noimageindex: true,
    },
    title,
  };
}
