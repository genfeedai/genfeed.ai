import { useBrand } from '@contexts/user/brand-context/brand-context';
import { usePageScope } from '@hooks/navigation/use-page-scope/use-page-scope';
import {
  type LibraryAssetLookup,
  useLibraryAsset,
} from '@/features/ingredients/hooks/use-library-asset/use-library-asset';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';

/**
 * One Library asset a link names, checked against the page's scope on every
 * render: a brand page accepts only that brand's assets, the organization
 * Library any brand's, and never another organization's.
 */
export function useScopedLibraryAsset(
  assetId: string | null,
  { isEnabled = true }: { isEnabled?: boolean } = {},
): LibraryAssetLookup & { isInScope: boolean } {
  const { brandId, isReady } = useBrand();
  const isBrandScoped = usePageScope() !== 'org';
  // Scope still settling: wait for it rather than reporting the asset gone.
  const isBrandReady = !isBrandScoped || Boolean(brandId);
  const lookup = useLibraryAsset(assetId, {
    isEnabled: isEnabled && isReady && isBrandReady,
  });
  const { ingredient, isInOrganization } = lookup;

  return {
    ...lookup,
    isInScope:
      isInOrganization &&
      (!isBrandScoped ||
        (ingredient?.brandId ?? readRelationshipId(ingredient?.brand)) ===
          brandId),
  };
}
