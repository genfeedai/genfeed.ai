import type {
  IPost,
  IWorkflowExecution,
} from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import {
  AgentStrategiesService,
  type AgentStrategyReport,
} from '@services/automation/agent-strategies.service';
import { WorkflowExecutionsService } from '@services/automation/workflow-executions.service';
import { PostsService } from '@services/content/posts.service';
import { useInfiniteQuery } from '@tanstack/react-query';

import { REPORT_LIMIT } from './use-agent-performance';

export const CONTENT_LIMIT = 50;
export const EXECUTION_LIMIT = 20;

// Leave page one on its existing live subscription. Only request older pages
// on demand and prefer the newest reading when polling moves a page boundary.
function useOlderPages<T extends { id: string }>(
  key: unknown[],
  first: T[],
  hasOlder: boolean,
  read: (
    page: number,
    signal: AbortSignal,
  ) => Promise<{ items: T[]; more: boolean }>,
) {
  const query = useInfiniteQuery({
    queryKey: [...key, first.at(-1)?.id],
    enabled: false,
    initialPageParam: 2,
    queryFn: ({ pageParam, signal }) => read(pageParam, signal),
    getNextPageParam: (last, _all, page) => (last.more ? page + 1 : undefined),
  });
  const items = new Map(first.map((item) => [item.id, item]));
  for (const page of query.data?.pages ?? []) {
    for (const item of page.items)
      if (!items.has(item.id)) items.set(item.id, item);
  }
  return {
    items: [...items.values()],
    hasMore: hasOlder && (!query.data || query.hasNextPage),
    isLoading: query.isFetching,
    isError: query.isError,
    loadMore: query.fetchNextPage,
  };
}

export function useOlderAgentActivity(
  agentId: string,
  posts: IPost[],
  reports: AgentStrategyReport[],
  executions: IWorkflowExecution[],
  hasOlderExecutions: boolean,
  hasOlderPosts: boolean,
) {
  const scope = useCollectionScope();
  const { orgId, userId } = useAuthIdentity();
  const key = [
    'older-agent-activity',
    viewerKeyPart(userId, orgId),
    scope.organizationId,
    scope.brandId,
    agentId,
  ];
  const ready = Boolean(userId && agentId) && isCollectionFetchReady(scope);
  const params = toBrandListParams(scope);
  const getPosts = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const getReports = useAuthedService((token: string) =>
    AgentStrategiesService.getInstance(token),
  );
  const getRuns = useAuthedService((token: string) =>
    WorkflowExecutionsService.getInstance(token),
  );
  const content = useOlderPages<IPost>(
    [...key, 'content'],
    posts,
    ready && hasOlderPosts,
    async (page, signal) => {
      const result = await (await getPosts()).findAllPage(
        {
          ...params,
          agentStrategyId: agentId,
          sort: '-createdAt',
          limit: CONTENT_LIMIT,
          page,
        },
        signal,
      );
      return { items: result.items, more: page < result.totalPages };
    },
  );
  const report = useOlderPages(
    [...key, 'report'],
    reports,
    ready && reports.length === REPORT_LIMIT,
    async (page) => {
      const items = await (await getReports()).listReports(agentId, {
        page,
        limit: REPORT_LIMIT,
      });
      return { items, more: items.length === REPORT_LIMIT };
    },
  );
  const run = useOlderPages(
    [...key, 'run'],
    executions,
    ready && hasOlderExecutions,
    async (page) => {
      const result = await (await getRuns()).list({
        ...params,
        strategyId: agentId,
        sort: '-createdAt',
        limit: EXECUTION_LIMIT,
        page,
      });
      return { items: result.items, more: page < result.totalPages };
    },
  );
  return { content, report, run };
}
