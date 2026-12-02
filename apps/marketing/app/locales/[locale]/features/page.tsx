import FeaturesPageContent from '@public/features/features-page';
import {
  buildFeaturesMetadata,
  FEATURES_PATH,
} from '@public/features/features-page-data';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';

interface LocaleFeaturesPageProps {
  params: Promise<{ locale: string }>;
}

async function resolveLocale(params: LocaleFeaturesPageProps['params']) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized(FEATURES_PATH, locale)
    )
  ) {
    notFound();
  }
  return locale;
}

export function generateStaticParams() {
  return localesForPath(FEATURES_PATH).map((locale) => ({ locale }));
}

export async function generateMetadata(
  { params }: LocaleFeaturesPageProps,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const locale = await resolveLocale(params);

  return buildFeaturesMetadata(locale)({}, parent);
}

export default async function LocaleFeaturesPage({
  params,
}: LocaleFeaturesPageProps) {
  const locale = await resolveLocale(params);

  return <FeaturesPageContent locale={locale} />;
}
