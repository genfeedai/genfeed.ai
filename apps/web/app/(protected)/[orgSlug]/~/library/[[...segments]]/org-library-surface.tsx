import AssetDeepLink from '@app/(protected)/[orgSlug]/[brandSlug]/library/assets/asset-deep-link';
import LibraryCaptionsPage from '@app/(protected)/[orgSlug]/[brandSlug]/library/captions/page';
import ImportedLibrary from '@app/(protected)/[orgSlug]/[brandSlug]/library/imported/imported-library';
import LibraryCharactersPage from '@app/(protected)/[orgSlug]/[brandSlug]/library/references/content';
import LibraryVoicesPage from '@app/(protected)/[orgSlug]/[brandSlug]/library/voices/library-voices-page';
import { LibraryPlace, PageScope } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createOrganizationAppRoute,
} from '@genfeedai/contracts/constants';
import { notFound, redirect } from 'next/navigation';
import { Suspense } from 'react';
import IngredientsList from '@/features/ingredients/list/ingredients-list';
import LibraryBrowser from '@/features/library/browser/library-browser';
import LibraryOverview from '@/features/library/overview/library-overview';
import LibraryPromptsPage from '@/features/library/prompts/library-prompts-page';
import VoiceStudio from '@/features/voice-studio/voice-studio';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';

/** The organization Library pages that list assets. */
const ORG_LIBRARY_BROWSER_PLACES: Readonly<
  Record<string, LibraryPlace.ASSETS | LibraryPlace.TRASH>
> = {
  assets: LibraryPlace.ASSETS,
  trash: LibraryPlace.TRASH,
};

function OrgLibraryBrowserPage({ segments }: { segments: string[] }) {
  const place =
    segments.length === 1 ? ORG_LIBRARY_BROWSER_PLACES[segments[0]] : undefined;

  if (!place) {
    notFound();
  }

  return (
    <LibraryBrowser place={place} scope={PageScope.ORGANIZATION}>
      <Suspense fallback={null}>
        {place === LibraryPlace.ASSETS ? <AssetDeepLink /> : null}
        <IngredientsList
          folderNavigation="shell"
          type="ingredients"
          scope={PageScope.ORGANIZATION}
        />
      </Suspense>
    </LibraryBrowser>
  );
}

/**
 * The organization Library behind `/:org/~/library/*`. Its own module keeps the
 * Library features out of every other organization app's client manifest.
 */
export default async function OrgLibrarySurface({
  params,
}: OrgRootAppEntryPageProps) {
  const { orgSlug, segments } = await params;

  if (!segments?.[0]) {
    redirect(createOrganizationAppRoute(orgSlug, APP_ROUTES.LIBRARY.OVERVIEW));
  }

  if (segments[0] === 'overview' && segments.length === 1) {
    return <LibraryOverview scope={PageScope.ORGANIZATION} />;
  }

  if (segments[0] === 'imported' && segments.length === 1) {
    return <ImportedLibrary scope={PageScope.ORGANIZATION} />;
  }

  if (segments[0] === 'references' && segments.length === 1) {
    return (
      <Suspense fallback={null}>
        <LibraryCharactersPage scope={PageScope.ORGANIZATION} />
      </Suspense>
    );
  }

  // The prompt gallery is the catalog, not brand data, so it needs no brand.
  if (segments[0] === 'prompts' && segments.length === 1) {
    return (
      <Suspense fallback={null}>
        <LibraryPromptsPage />
      </Suspense>
    );
  }

  if (segments[0] === 'voices' && segments[1] === 'record') {
    return <VoiceStudio />;
  }

  if (segments[0] === 'voices') {
    return <LibraryVoicesPage scope={PageScope.ORGANIZATION} />;
  }

  if (segments[0] === 'captions') {
    return <LibraryCaptionsPage />;
  }

  return <OrgLibraryBrowserPage segments={segments} />;
}
