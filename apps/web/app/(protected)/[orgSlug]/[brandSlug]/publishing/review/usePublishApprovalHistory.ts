import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { ReviewInboxService } from '@services/content/review-inbox.service';
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { PublishApprovalHistoryState } from '@/props/publishing/publish-approval-history.props';

/** The latest publish approvals for the brand the review page shows. */
export function usePublishApprovalHistory(): PublishApprovalHistoryState {
  const getReviewInboxService = useAuthedService((token: string) =>
    ReviewInboxService.getInstance(token),
  );
  const collectionScope = useCollectionScope();
  const { brandId, organizationId } = collectionScope;
  const { data, error, refetch } = useQuery({
    enabled: isCollectionFetchReady(collectionScope),
    queryFn: async ({ signal }) => {
      const service = await getReviewInboxService();
      return service.getApprovalHistory(toBrandListParams({ brandId }), signal);
    },
    queryKey: ['review-inbox', 'history', organizationId, brandId],
  });
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);

  return { error, items: data ?? [], refresh };
}
