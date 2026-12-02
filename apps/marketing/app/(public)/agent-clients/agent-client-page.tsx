import { getAgentClientChannels } from '@data/agent-client-channels.data';
import {
  type AgentClientSlug,
  buildAgentClientJsonLd,
  getAgentClient,
} from '@data/agent-clients.data';
import { stringifyJsonLd } from '@data/json-ld';
import AgentClientContent from '@public/agent-clients/agent-client-content';
import { EnvironmentService } from '@services/core/environment.service';
import { createPageMetadataWithCanonical } from '@web-components/og/marketing-metadata';
import { getAgentClientsCopy } from '@website-src/i18n/copy/agent-clients';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import {
  LOCALIZED_MARKETING_LOCALES,
  languageAlternates,
  localizedPath,
  MARKETING_OG_LOCALES,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';

const CHANNELS = getAgentClientChannels();

/** Title, description, canonical URL and language links of one agent page in one language. */
export function createAgentClientMetadata(
  slug: AgentClientSlug,
  locale: MarketingLocale = DEFAULT_MARKETING_LOCALE,
) {
  const client = getAgentClient(slug, locale);
  const path = `/${client.slug}`;
  const generate = createPageMetadataWithCanonical(
    getAgentClientsCopy(locale).content.metaTitle(client.title),
    client.description,
    localizedPath(path, locale),
  );

  return async (
    props: Parameters<typeof generate>[0],
    parent: ResolvingMetadata,
  ): Promise<Metadata> => {
    const base = await generate(props, parent);
    const languages = languageAlternates(path);
    if (!languages) {
      return base;
    }

    return {
      ...base,
      alternates: { ...base.alternates, languages },
      openGraph: {
        ...base.openGraph,
        alternateLocale: ['en', ...LOCALIZED_MARKETING_LOCALES]
          .filter((other) => other !== locale)
          .map((other) => MARKETING_OG_LOCALES[other as MarketingLocale]),
        locale: MARKETING_OG_LOCALES[locale],
      },
    };
  };
}

export default function AgentClientPage({
  locale = DEFAULT_MARKETING_LOCALE,
  slug,
}: {
  locale?: MarketingLocale;
  slug: AgentClientSlug;
}): React.ReactElement {
  const client = getAgentClient(slug, locale);
  const jsonLd = buildAgentClientJsonLd(
    client,
    `${EnvironmentService.apps.website}${localizedPath(`/${client.slug}`, locale)}`,
    locale,
  );

  return (
    <>
      <script type="application/ld+json">{stringifyJsonLd(jsonLd)}</script>
      <AgentClientContent channels={CHANNELS} client={client} locale={locale} />
    </>
  );
}
