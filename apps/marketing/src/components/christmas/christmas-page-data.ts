import type { FilmRecipient } from '@genfeedai/contracts/constants';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { filmCopy } from './film-copy';

export const CHRISTMAS_PATH = '/christmas';

/** Title, description, canonical URL and language links of /christmas in one language. */
export function buildChristmasMetadata(
  locale: MarketingLocale,
  recipient?: FilmRecipient,
) {
  const { t, gift, example } = filmCopy(locale);
  const path = recipient ? `${CHRISTMAS_PATH}/${recipient}` : CHRISTMAS_PATH;
  const generate = createPageMetadataWithCanonical(
    recipient ? gift(recipient) : t('title'),
    recipient ? example(recipient) : t('intro'),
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
