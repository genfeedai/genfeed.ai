'use client';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { localizedPath } from '@website-src/i18n/locale-pages';
import dynamic from 'next/dynamic';
import ChristmasPageShell from './christmas-page-shell';

// The questionnaire starts from the answers saved on this device, which only
// the browser has, so the server renders the page around it.
const FilmQuestionnaire = dynamic(() => import('./film-questionnaire'), {
  loading: () => <div className="min-h-screen" />,
  ssr: false,
});

/**
 * The film questionnaire's page, on the ivory Christmas palette. The logo
 * leads back to where the buyer came from: the Christmas page, or the photos
 * order a film is added to.
 */
export function FilmStartPage({
  locale,
  photoOrderToken,
}: {
  locale: MarketingLocale;
  photoOrderToken?: string;
}) {
  const isStandalone = locale === 'en';
  return (
    <ChristmasPageShell
      filmEntry={!photoOrderToken}
      isStandalone={isStandalone}
      logoHref={localizedPath(
        photoOrderToken
          ? `/christmas/photos/${encodeURIComponent(photoOrderToken)}`
          : '/christmas',
        locale,
      )}
      primaryAction={null}
    >
      <FilmQuestionnaire
        isStandalone={isStandalone}
        locale={locale}
        photoOrderToken={photoOrderToken}
        slug="christmas"
      />
    </ChristmasPageShell>
  );
}
