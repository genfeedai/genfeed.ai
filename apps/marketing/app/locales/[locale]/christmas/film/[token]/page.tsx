import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import ChristmasPageShell from '@web-components/christmas/christmas-page-shell';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmOrderPage } from '@web-components/christmas/film-order';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  isLocalizedMarketingLocale,
  localizedPath,
} from '@website-src/i18n/locale-pages';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ locale?: string; token: string }> };
async function resolve({ params }: Props) {
  const { locale = 'en', token } = await params;
  if (locale !== 'en' && !isLocalizedMarketingLocale(locale)) notFound();
  return { locale: locale as MarketingLocale, token };
}

export const dynamic = 'force-dynamic';
export async function generateMetadata(props: Props) {
  const { locale } = await resolve(props);
  return buildPrivateChristmasMetadata(filmCopy(locale).t('title'));
}
export default async function FilmPage(props: Props) {
  const { locale, token } = await resolve(props);
  return (
    <ChristmasPageShell
      filmEntry
      isStandalone={locale === 'en'}
      logoHref={localizedPath('/christmas', locale)}
      primaryAction={null}
    >
      <FilmOrderPage slug="christmas" locale={locale} token={token} />
    </ChristmasPageShell>
  );
}
