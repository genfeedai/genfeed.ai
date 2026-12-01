import { stringifyJsonLd } from '@data/json-ld';
import HomeContent from '@public/(home)/home-content';
import {
  buildHomeJsonLd,
  buildHomeMetadata,
  HOME_PATH,
} from '@public/(home)/home-page-data';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleHomePageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleHomePageProps['params']) {
  const { locale } = await params;
  if (
    !(isLocalizedMarketingLocale(locale) && isPageLocalized(HOME_PATH, locale))
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(HOME_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: LocaleHomePageProps): Promise<Metadata> {
  return buildHomeMetadata(await resolveLocale(params));
}

/**
 * The real posts section is left out: it lists published posts with their
 * captions, which are in the language they were written in, not this page's.
 */
export default async function LocaleHomePage({ params }: LocaleHomePageProps) {
  const locale = await resolveLocale(params);

  return (
    <>
      <script type="application/ld+json">
        {stringifyJsonLd(buildHomeJsonLd(locale))}
      </script>
      <HomeContent locale={locale} />
    </>
  );
}
