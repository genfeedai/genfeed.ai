'use client';

import type {
  CreateEngagementRuleInput,
  IEngagementRule,
  UpdateEngagementRuleInput,
} from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { EngagementRulesService } from '@services/content/engagement-rules.service';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type {
  UseEngagementRulesOptions,
  UseEngagementRulesResult,
} from '@/features/posts/props/engagement-rules.props';

const ENGAGEMENT_RULES_QUERY_KEY = 'engagement-rules';

export function useEngagementRules(
  options: UseEngagementRulesOptions = {},
): UseEngagementRulesResult {
  const { autoLoad = true, postGroupId, targetId } = options;
  const { isLoaded, isSignedIn } = useAuthIdentity();
  const queryClient = useQueryClient();

  const getService = useAuthedService((token: string) =>
    EngagementRulesService.getInstance(token),
  );

  const queryKey = useMemo(
    () => [ENGAGEMENT_RULES_QUERY_KEY, postGroupId, targetId],
    [postGroupId, targetId],
  );

  const {
    data = [],
    error,
    isLoading,
    refetch,
  } = useScopedQuery<IEngagementRule[]>({
    enabled:
      autoLoad && !!postGroupId && !!targetId && (!isLoaded || !!isSignedIn),
    isReady: !!isSignedIn,
    queryFn: async ({ signal }) => {
      if (!postGroupId || !targetId) {
        return [];
      }
      const service = await getService();
      return service.findAll(
        {
          postGroupId,
          targetId,
        },
        signal,
      );
    },
    queryKey,
  });

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: [ENGAGEMENT_RULES_QUERY_KEY],
    });
  }, [queryClient]);

  const create = useCallback(
    async (input: CreateEngagementRuleInput): Promise<IEngagementRule> => {
      const service = await getService();
      const created = await service.post(input);
      await invalidate();
      return created;
    },
    [getService, invalidate],
  );

  const update = useCallback(
    async (
      id: string,
      input: UpdateEngagementRuleInput,
    ): Promise<IEngagementRule> => {
      const service = await getService();
      const updated = await service.patch(id, input);
      await invalidate();
      return updated;
    },
    [getService, invalidate],
  );

  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);

  return {
    create,
    error: error instanceof Error ? error : null,
    isLoading,
    refresh,
    rules: data,
    update,
  };
}
