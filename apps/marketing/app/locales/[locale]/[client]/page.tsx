import AgentClientPage, {
  createAgentClientMetadata,
} from '@public/agent-clients/agent-client-page';
import {
  AGENT_CLIENT_SLUGS,
  type AgentClientSlug,
} from '@website-src/i18n/copy/agent-client-slugs';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleAgentClientPageProps {
  params: Promise<{ client: string; locale: string }>;
}

function isAgentClientSlug(value: string): value is AgentClientSlug {
  return (AGENT_CLIENT_SLUGS as readonly string[]).includes(value);
}

async function resolve(params: LocaleAgentClientPageProps['params']) {
  const { client, locale } = await params;
  if (
    !(
      isAgentClientSlug(client) &&
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized(`/${client}`, locale)
    )
  ) {
    notFound();
  }
  return { client, locale };
}

export function generateStaticParams() {
  return AGENT_CLIENT_SLUGS.flatMap((client) =>
    localesForPath(`/${client}`).map((locale) => ({ client, locale })),
  );
}

export async function generateMetadata(
  { params }: LocaleAgentClientPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { client, locale } = await resolve(params);

  return createAgentClientMetadata(client, locale)({}, parent);
}

export default async function LocaleAgentClientPage({
  params,
}: LocaleAgentClientPageProps) {
  const { client, locale } = await resolve(params);

  return <AgentClientPage locale={locale} slug={client} />;
}
