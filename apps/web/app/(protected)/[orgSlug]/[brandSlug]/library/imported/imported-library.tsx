'use client';

import AssetDeepLink from '@app/(protected)/[orgSlug]/[brandSlug]/library/assets/asset-deep-link';
import {
  IngredientOrigin,
  LibraryPlace,
  PageScope,
} from '@genfeedai/contracts';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { IngredientsMediaGridSkeleton } from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';
import IngredientsList from '@/features/ingredients/list/ingredients-list';
import LibraryBrowser from '@/features/library/browser/library-browser';
import LibraryAutoSortAction from '@/features/library/components/auto-sort/LibraryAutoSortAction';

const IMPORTED_ORIGINS = [
  IngredientOrigin.UPLOADED,
  IngredientOrigin.IMPORTED,
] as const;

/**
 * Uploads and imports, kept out of Assets so that page is generated output
 * only. It is the same browser with the origin axis seeded, so type, folder,
 * tags and search keep working here. A carousel is one cover tile with its
 * image count, so an imported post is not six loose assets. A brand's page
 * offers Auto-sort, which files its unfiled images into suggested folders.
 */
export default function ImportedLibrary({
  scope = PageScope.BRAND,
}: {
  scope?: PageScope.BRAND | PageScope.ORGANIZATION;
}) {
  const translate = useTranslations('pages.library.imported');

  return (
    <LibraryBrowser
      actions={scope === PageScope.BRAND ? <LibraryAutoSortAction /> : null}
      place={LibraryPlace.ASSETS}
      preset={{
        label: translate('label'),
      }}
      isStacked
      scope={scope}
      seededOrigins={IMPORTED_ORIGINS}
    >
      <Suspense fallback={<IngredientsMediaGridSkeleton />}>
        <AssetDeepLink />
        <IngredientsList
          folderNavigation="shell"
          type="ingredients"
          scope={scope}
        />
      </Suspense>
    </LibraryBrowser>
  );
}
