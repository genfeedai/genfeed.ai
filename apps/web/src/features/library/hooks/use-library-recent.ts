'use client';

import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { IngredientsService } from '@services/content/ingredients.service';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

/** A bounded recent read using the same organization/brand boundary as the Library browser. */
export function useLibraryRecent() {
  const scope = useCollectionScope();
  const { sessionId } = useAuthIdentity();
  const isReady = isCollectionFetchReady(scope);
  const query = useAuthedQuery<IngredientsService, IIngredient[]>({
    isReady,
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
  const client = useQueryClient();
  // use-effect-audit: ignore subscribes to asset changes shared with the Library browser
  useEffect(() => {
    const refresh = () => {
      void client.invalidateQueries({ queryKey: ['library-recent'] });
    };
    window.addEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refresh);
    return () =>
      window.removeEventListener(LIBRARY_ASSETS_REFRESH_EVENT, refresh);
  }, [client]);
  return {
    items: !isReady || query.isError ? [] : (query.data ?? []),
    isLoading: query.isLoading,
    error: isReady ? query.error : null,
    refresh: query.refetch,
  };
}
