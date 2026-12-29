import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ReviewInboxService } from '@services/content/review-inbox.service';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

const APPROVALS_COUNT_QUERY_KEY = 'approvals-count';

const APPROVALS_COUNT_REFRESH_MS = 60_000;

/**
 * Pieces waiting for a yes or a no, for the Approvals badge: the given brand,
 * or every brand when none is in scope. `isEnabled` is false while the page is
 * unavailable or the brand in the address is not known yet, so the badge never
 * shows the whole organization's number first.
 */
export function useApprovalsCount(
  brandId: string | undefined,
  isEnabled: boolean,
): number {
  const { organizationId, isReady } = useCollectionScope();
  const { userId, isSignedIn } = useAuthIdentity();
  const getService = useAuthedService((token: string) =>
    ReviewInboxService.getInstance(token),
  );
  const query = useQuery({
    enabled: isEnabled && isReady && isSignedIn && Boolean(organizationId),
    queryFn: async ({ signal }) =>
      (await getService()).getWaitingCount(
        toBrandListParams({ brandId }),
        signal,
      ),
    queryKey: [
      APPROVALS_COUNT_QUERY_KEY,
      userId,
      organizationId,
      brandId ?? null,
    ],
    refetchInterval: APPROVALS_COUNT_REFRESH_MS,
    staleTime: APPROVALS_COUNT_REFRESH_MS / 2,
  });
  return query.data ?? 0;
}

/** Reads the badge again as soon as a piece is decided. */
export function useRefreshApprovalsCount(): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    void client.invalidateQueries({ queryKey: [APPROVALS_COUNT_QUERY_KEY] });
  }, [client]);
}
