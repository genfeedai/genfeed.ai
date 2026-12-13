import { fetchEventConfig } from '@web-components/christmas/christmas-api';
import {
  buildChristmasPhotosMetadata,
  CHRISTMAS_PHOTOS_PATH,
} from '@web-components/christmas/christmas-page-data';
import ChristmasPhotoLanding from '@web-components/christmas/christmas-photo-landing';
import { getChristmasCopy } from '@website-src/i18n/copy/christmas';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleChristmasPhotosPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleChristmasPhotosPageProps['params']) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized(CHRISTMAS_PHOTOS_PATH, locale)
    )
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(CHRISTMAS_PHOTOS_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocaleChristmasPhotosPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildChristmasPhotosMetadata(locale)({}, parent);
}

export default async function LocaleChristmasPhotosPage({
  params,
}: LocaleChristmasPhotosPageProps) {
  const locale = await resolveLocale(params);
  const config = await fetchEventConfig('christmas');

  return (
    <ChristmasPhotoLanding
      config={config}
      copy={getChristmasCopy(locale)}
      locale={locale}
    />
  );
}
