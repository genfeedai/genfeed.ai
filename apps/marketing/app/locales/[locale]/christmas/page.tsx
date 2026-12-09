import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import ChristmasLanding from '@web-components/christmas/christmas-landing';
import {
  buildChristmasMetadata,
  CHRISTMAS_PATH,
} from '@web-components/christmas/christmas-page-data';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleChristmasPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleChristmasPageProps['params']) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized(CHRISTMAS_PATH, locale)
    )
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(CHRISTMAS_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocaleChristmasPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildChristmasMetadata(locale)({}, parent);
}

export default async function LocaleChristmasPage({
  params,
}: LocaleChristmasPageProps) {
  const locale = await resolveLocale(params);
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasLanding
      config={config}
      copy={getChristmasCopy(locale)}
      locale={locale}
    />
  );
}
