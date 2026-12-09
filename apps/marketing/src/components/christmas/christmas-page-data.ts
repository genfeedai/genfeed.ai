import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';

export const CHRISTMAS_PATH = '/christmas';

/** Title, description, canonical URL and language links of /christmas in one language. */
export function buildChristmasMetadata(locale: MarketingLocale) {
  const copy = getChristmasCopy(locale);
  const generate = createPageMetadataWithCanonical(
    copy.meta.title,
    copy.meta.description,
    localizedPath(CHRISTMAS_PATH, locale),
  );

  return async (
    props: Parameters<typeof generate>[0],
    parent: ResolvingMetadata,
  ): Promise<Metadata> => {
    const base = await generate(props, parent);
    const languages = languageAlternates(CHRISTMAS_PATH);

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
