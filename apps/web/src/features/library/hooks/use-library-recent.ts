'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { IngredientsService } from '@services/content/ingredients.service';

/** A bounded recent read using the same organization/brand boundary as the Library browser. */
export function useLibraryRecent(refreshKey?: unknown) {
  const scope = useCollectionScope();
  const { sessionId } = useAuthIdentity();
  const isReady = isCollectionFetchReady(scope);
  const query = useAuthedQuery<IngredientsService, IIngredient[]>({
    isReady,
    refreshKey,
    queryKey: [
      'library-recent',
      scope.organizationId,
      scope.brandId ?? null,
      scope.pageScope,
      sessionId ?? null,
    ],
    service: (token: string) => IngredientsService.getInstance(token),
    queryFn: async (service, signal) => {
      const page = await service.findAllPage(
        {
          ...(scope.brandId ? { brandId: scope.brandId } : { allBrands: true }),
          limit: 6,
          page: 1,
          sort: 'createdAt: -1',
        },
        signal,
      );
      return page.items.filter(
        (item) =>
          !item.isDeleted &&
          (!scope.brandId || item.brandId === scope.brandId) &&
          (!item.organizationId ||
            item.organizationId === scope.organizationId),
      );
    },
  });
  return {
    items: !isReady || query.isError ? [] : (query.data ?? []),
    isLoading: query.isLoading,
    error: isReady ? query.error : null,
    refresh: query.refetch,
  };
}
