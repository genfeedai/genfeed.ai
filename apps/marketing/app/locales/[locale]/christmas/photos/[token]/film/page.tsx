import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStartPage } from '@web-components/christmas/film-start-page';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { isLocalizedMarketingLocale } from '@website-src/i18n/locale-pages';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ locale?: string; token: string }> };
async function resolve({ params }: Props) {
  const { locale = 'en', token } = await params;
  if (locale !== 'en' && !isLocalizedMarketingLocale(locale)) notFound();
  return { locale: locale as MarketingLocale, token };
}

// A film added to a photos order, under that order's private link.
export const dynamic = 'force-dynamic';
export async function generateMetadata(props: Props) {
  const { locale } = await resolve(props);
  return buildPrivateChristmasMetadata(filmCopy(locale).t('title'));
}
export default async function FilmUpsellRoute(props: Props) {
  const { locale, token } = await resolve(props);
  return <FilmStartPage locale={locale} photoOrderToken={token} />;
}
