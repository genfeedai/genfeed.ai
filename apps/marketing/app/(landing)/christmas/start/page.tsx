import { buildPrivateChristmasMetadata } from '@web-components/christmas/christmas-page-data';
import { filmCopy } from '@web-components/christmas/film-copy';
import { FilmStartPage } from '@web-components/christmas/film-start-page';
import type { Metadata } from 'next';

// The questionnaire, one question per step. Ads land on the Christmas page,
// so this page stays out of search: it is the middle of a flow.
export const metadata: Metadata = buildPrivateChristmasMetadata(
  filmCopy('en').t('title'),
);

export default function FilmStartRoute() {
  return <FilmStartPage locale="en" />;
}
