import AgentContent from '@public/agent/agent-content';
import { AGENT_PATH, buildAgentMetadata } from '@public/agent/agent-page-data';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleAgentPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleAgentPageProps['params']) {
  const { locale } = await params;
  if (
    !(isLocalizedMarketingLocale(locale) && isPageLocalized(AGENT_PATH, locale))
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(AGENT_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocaleAgentPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildAgentMetadata(locale)({}, parent);
}

export default async function LocaleAgentPage({
  params,
}: LocaleAgentPageProps) {
  const locale = await resolveLocale(params);

  return <AgentContent locale={locale} />;
}
