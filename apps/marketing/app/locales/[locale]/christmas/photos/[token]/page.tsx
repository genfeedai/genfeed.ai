import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPageFrame from '@web-components/christmas/christmas-page-frame';
import ChristmasPhotos from '@web-components/christmas/christmas-photos';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
} from '@website-src/i18n/marketing-locales';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

// A private link: rendered per request, never cached or prerendered.
export const dynamic = 'force-dynamic';

interface LocaleChristmasPhotosPageProps {
  params: Promise<{ locale: string; token: string }>;
}

async function resolveParams(params: LocaleChristmasPhotosPageProps['params']) {
  const { locale, token } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized('/christmas', locale)
    )
  ) {
    notFound();
  }
  return { locale, token };
}

export async function generateMetadata({
  params,
}: LocaleChristmasPhotosPageProps): Promise<Metadata> {
  const { locale } = await resolveParams(params);

  return buildPrivateChristmasMetadata(getChristmasCopy(locale).photos.heading);
}

export default async function LocaleChristmasPhotosPage({
  params,
}: LocaleChristmasPhotosPageProps) {
  const { locale, token } = await resolveParams(params);
  const config = await fetchEventConfig('christmas');
  const copy = getChristmasCopy(locale);

  return (
    <ChristmasPageFrame
      discoverLabel={copy.photos.discoverCta}
      isStandalone={false}
      surface="photos"
    >
      <ChristmasPhotos
        config={config}
        copy={copy}
        locale={locale}
        token={token}
      />
    </ChristmasPageFrame>
  );
}
