import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStartPage } from '@web-components/christmas/film-start-page';
import {
  isLocalizedMarketingLocale,
  isPageLocalized,
  localesForPath,
} from '@website-src/i18n/marketing-locales';
import { notFound } from 'next/navigation';

type Props = { params: Promise<{ locale: string }> };
async function resolve({ params }: Props) {
  const { locale } = await params;
  if (
    !(
      isLocalizedMarketingLocale(locale) &&
      isPageLocalized('/christmas', locale)
    )
  )
    notFound();
  return locale;
}

export function generateStaticParams() {
  return localesForPath('/christmas').map((locale) => ({ locale }));
}

// The questionnaire, one question per step. Ads land on the Christmas page,
// so this page stays out of search: it is the middle of a flow.
export async function generateMetadata(props: Props) {
  return buildPrivateChristmasMetadata(
    filmCopy(await resolve(props)).t('title'),
  );
}
export default async function LocaleFilmStartRoute(props: Props) {
  return <FilmStartPage locale={await resolve(props)} />;
}
