import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { IngredientsService } from '@services/content/ingredients.service';
import { readRelationshipId } from '@/features/library-remix/library-remix-reference';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9_-]{1,200}$/;

// A link opened straight from another page races auth, brand and organization
// settling: the first lookup can fail for a reason that clears a moment later.
// Retry quietly and keep the neutral "opening" state instead of flashing the
// unavailable error before the real answer arrives.
const LOOKUP_RETRY_DELAYS_MS = [400, 1200];

type LibraryAsset = Awaited<
  ReturnType<IngredientsService['findByIds']>
>[number];

export interface LibraryAssetLookup {
  error: Error | null;
  /** `undefined` while loading, `null` when there is no such asset. */
  ingredient: LibraryAsset | null | undefined;
  /** The record is the asked-for one, not deleted, and this organization's. */
  isInOrganization: boolean;
  isSafeId: boolean;
}

/**
 * One Library asset by id. The lookup is cached per organization and asset, and
 * the record is checked against the current organization on every render: use it
 * only while `isInOrganization` holds.
 */
export function useLibraryAsset(
  assetId: string | null,
  { isEnabled }: { isEnabled: boolean },
): LibraryAssetLookup {
  const { organizationId } = useBrand();
  const isSafeId = assetId !== null && SAFE_IDENTIFIER_PATTERN.test(assetId);
  const isLookupEnabled = isEnabled && isSafeId && Boolean(organizationId);

  const assetQuery = useAuthedQuery<IngredientsService, LibraryAsset | null>({
    enabled: isLookupEnabled,
    queryFn: async (service, signal) => {
      // A lookup superseded while it waited for its token never reaches the API.
      signal.throwIfAborted();
      if (!assetId) return null;
      const [asset] = await service.findByIds([assetId], signal);
      return asset ?? null;
    },
    queryKey: ['library-asset', organizationId ?? null, assetId],
    retry: LOOKUP_RETRY_DELAYS_MS.length,
    retryDelay: (failureCount) =>
      LOOKUP_RETRY_DELAYS_MS[failureCount] ?? LOOKUP_RETRY_DELAYS_MS[0],
    service: (token: string) => IngredientsService.getInstance(token),
  });

  const ingredient = isLookupEnabled ? assetQuery.data : undefined;

  return {
    error: isLookupEnabled ? assetQuery.error : null,
    ingredient,
    isInOrganization: ingredient
      ? ingredient.id === assetId &&
        !ingredient.isDeleted &&
        (ingredient.organizationId ??
          readRelationshipId(ingredient.organization)) === organizationId
      : false,
    isSafeId,
  };
}
