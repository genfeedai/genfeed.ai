'use client';

import type {
  CreatePostFollowUpInput,
  IPostFollowUp,
  UpdatePostFollowUpInput,
} from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useScopedQuery } from '@hooks/data/use-scoped-query/use-scoped-query';
import { PostFollowUpsService } from '@services/content/post-follow-ups.service';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type {
  UsePostFollowUpsOptions,
  UsePostFollowUpsResult,
} from '@/features/posts/props/post-follow-ups.props';

const POST_FOLLOW_UPS_QUERY_KEY = 'post-follow-ups';

export function usePostFollowUps(
  options: UsePostFollowUpsOptions = {},
): UsePostFollowUpsResult {
  const { brandId, sourcePostId } = options;
  const { isLoaded, isSignedIn } = useAuthIdentity();
  const queryClient = useQueryClient();

  const getService = useAuthedService((token: string) =>
    PostFollowUpsService.getInstance(token),
  );

  const queryKey = useMemo(
    () => [POST_FOLLOW_UPS_QUERY_KEY, brandId, sourcePostId],
    [brandId, sourcePostId],
  );

  const {
    data = [],
    error,
    isLoading,
  } = useScopedQuery<IPostFollowUp[]>({
    enabled: !!brandId && !!sourcePostId && (!isLoaded || !!isSignedIn),
    isReady: !!isSignedIn,
    queryFn: async ({ signal }) => {
      if (!brandId || !sourcePostId) {
        return [];
      }
      const service = await getService();
      return service.findAll({ brandId, sourcePostId }, signal);
    },
    queryKey,
  });

  const invalidate = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: [POST_FOLLOW_UPS_QUERY_KEY],
    });
  }, [queryClient]);

  const create = useCallback(
    async (input: CreatePostFollowUpInput): Promise<IPostFollowUp> => {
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
      input: UpdatePostFollowUpInput,
    ): Promise<IPostFollowUp> => {
      const service = await getService();
      const updated = await service.patch(id, input);
      await invalidate();
      return updated;
    },
    [getService, invalidate],
  );

  const approve = useCallback(
    async (id: string, reviewFingerprint: string): Promise<IPostFollowUp> => {
      const service = await getService();
      const approved = await service.approve(id, reviewFingerprint);
      await invalidate();
      return approved;
    },
    [getService, invalidate],
  );

  const resolveManual = useCallback(
    async (
      id: string,
      outcome: 'posted' | 'skipped',
    ): Promise<IPostFollowUp> => {
      const service = await getService();
      const resolved = await service.resolveManual(id, outcome);
      await invalidate();
      return resolved;
    },
    [getService, invalidate],
  );

  const cancel = useCallback(
    async (id: string): Promise<IPostFollowUp> => {
      const service = await getService();
      const cancelled = await service.cancel(id);
      await invalidate();
      return cancelled;
    },
    [getService, invalidate],
  );

  return {
    approve,
    cancel,
    create,
    error: error instanceof Error ? error : null,
    followUps: data,
    isLoading,
    resolveManual,
    update,
  };
}
