import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useVisiblePolling } from '@hooks/ui/use-visible-polling/use-visible-polling';
import { PostsService } from '@services/content/posts.service';
import { CONTENT_LIMIT } from './use-older-agent-activity';

export function useAgentPendingReview(agentId: string) {
  const scope = useCollectionScope();
  const { orgId, userId } = useAuthIdentity();
  const getService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const enabled = Boolean(userId && agentId) && isCollectionFetchReady(scope);
  const query = useScopedQuery({
    queryKey: [
      'agent-pending-review',
      scope.organizationId,
      scope.brandId,
      agentId,
      viewerKeyPart(userId, orgId),
    ],
    enabled,
    queryFn: async ({ signal }) => {
      const service = await getService();
      const page = await service.findAllPage(
        {
          ...toBrandListParams(scope),
          agentStrategyId: agentId,
          reviewState: 'pending',
          limit: 1,
          page: 1,
        },
        signal,
      );
      return page.total;
    },
  });
  useVisiblePolling(
    () => {
      void query.refetch();
    },
    { intervalMs: 30_000, isEnabled: enabled },
  );
  return query;
}

export function useAgentDetailPosts(agentId: string) {
  const scope = useCollectionScope();
  const { orgId, userId } = useAuthIdentity();
  const getService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const isReady = Boolean(userId) && isCollectionFetchReady(scope);

  const { data, isLoading, isError, refetch } = useScopedQuery({
    queryKey: [
      'agent-posts-page',
      scope.organizationId,
      scope.brandId,
      agentId,
      viewerKeyPart(userId, orgId),
    ],
    enabled: Boolean(agentId),
    isReady,
    queryFn: async ({ signal }) =>
      (await getService()).findAllPage(
        {
          ...toBrandListParams(scope),
          agentStrategyId: agentId,
          limit: CONTENT_LIMIT,
          sort: '-createdAt',
        },
        signal,
      ),
  });

  useVisiblePolling(
    () => {
      void refetch();
    },
    { intervalMs: 30_000, isEnabled: Boolean(agentId) && isReady },
  );

  return {
    isError,
    isLoading,
    posts: data?.items ?? [],
    hasOlderPosts: (data?.totalPages ?? 1) > 1,
    refetch,
  };
}
