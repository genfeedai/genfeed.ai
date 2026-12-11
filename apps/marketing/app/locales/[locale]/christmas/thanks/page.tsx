import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPageFrame from '@web-components/christmas/christmas-page-frame';
import ChristmasThanks from '@web-components/christmas/christmas-thanks';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
} from '@website-src/i18n/marketing-locales';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleChristmasThanksPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ session_id?: string }>;
}

async function resolveLocale(params: LocaleChristmasThanksPageProps['params']) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized('/christmas', locale)
    )
  ) {
    notFound();
  }
  return locale;
}

export async function generateMetadata({
  params,
}: LocaleChristmasThanksPageProps): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildPrivateChristmasMetadata(getChristmasCopy(locale).thanks.heading);
}

export default async function LocaleChristmasThanksPage({
  params,
  searchParams,
}: LocaleChristmasThanksPageProps) {
  const locale = await resolveLocale(params);
  const { session_id: sessionId } = await searchParams;
  const config = await fetchEventConfig('christmas');
  const copy = getChristmasCopy(locale);

  return (
    <ChristmasPageFrame
      discoverLabel={copy.photos.discoverCta}
      isStandalone={false}
      surface="thanks"
    >
      <ChristmasThanks
        config={config}
        copy={copy}
        locale={locale}
        sessionId={sessionId}
      />
    </ChristmasPageFrame>
  );
}
