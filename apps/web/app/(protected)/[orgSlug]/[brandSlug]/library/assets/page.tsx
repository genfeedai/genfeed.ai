import AssetDeepLink from '@app/(protected)/[orgSlug]/[brandSlug]/library/assets/asset-deep-link';
import { LibraryPlace, PageScope } from '@genfeedai/contracts';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import { IngredientsMediaGridSkeleton } from '@/components/ingredients/list/media-grid/IngredientsMediaGrid';
import AvatarTwinEntry from '@/features/avatar-twins/avatar-twin-entry';
import IngredientsList from '@/features/ingredients/list/ingredients-list';
import LibraryBrowser from '@/features/library/browser/library-browser';

export const generateMetadata = createPageMetadata('All assets');

/**
 * The Library's canonical home. Every asset this brand has generated, with
 * type (`?type=image`), Starred, Recent, shelf and folder as query filters on
 * top. Uploads and imports have their own page.
 *
 * The page reads no request data, so the browser frame is part of the
 * prerendered route shell and the Library rail click paints it at once.
 */
export default function LibraryAssetsPage() {
  return (
    <LibraryBrowser place={LibraryPlace.ASSETS} scope={PageScope.BRAND}>
      <Suspense fallback={<IngredientsMediaGridSkeleton />}>
        <AvatarTwinEntry />
        <AssetDeepLink />
        <IngredientsList
          folderNavigation="shell"
          type="ingredients"
          scope={PageScope.BRAND}
        />
      </Suspense>
    </LibraryBrowser>
  );
}
