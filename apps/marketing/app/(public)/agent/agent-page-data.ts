import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { getAgentCopy } from '@website-src/i18n/copy/agent';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';

export const AGENT_PATH = '/agent';

/** Title, description, canonical URL and language links of /agent in one language. */
export function buildAgentMetadata(locale: MarketingLocale) {
  const copy = getAgentCopy(locale);
  const generate = createPageMetadataWithCanonical(
    copy.meta.title,
    copy.meta.description,
    localizedPath(AGENT_PATH, locale),
  );

  return async (
    props: Parameters<typeof generate>[0],
    parent: ResolvingMetadata,
  ): Promise<Metadata> => {
    const base = await generate(props, parent);
    const languages = languageAlternates(AGENT_PATH);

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
