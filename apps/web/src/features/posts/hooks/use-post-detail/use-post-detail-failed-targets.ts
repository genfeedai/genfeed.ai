'use client';

import { TargetExecutionState } from '@genfeedai/contracts';
import { isRefusedSchedule } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { PostsService } from '@genfeedai/services/content/posts.service';
import { ReleaseGroupsService } from '@genfeedai/services/content/release-groups.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

interface FailedReleaseTarget {
  id: string;
  platform: string;
  isPaused?: boolean;
  /** Why the target failed, when the release recorded a reason. */
  message?: string;
  recovery?: ReturnType<typeof publishRecovery>;
}

interface UsePostDetailFailedTargetsReturn {
  failedTargets: FailedReleaseTarget[];
  retryingTargetId: string | null;
  retryTarget: (targetId: string) => Promise<void>;
}

const RELEASE_QUERY_KEY = 'post-detail-release';

/**
 * The other channels of this post's release that failed to publish.
 *
 * A release publishes each channel on its own, so one can fail while the page
 * the person opened (the one that published) looks fine. Their failed
 * channel is a different post record, with its own page, so the failure and
 * its retry have to show here too.
 */
export function usePostDetailFailedTargets(
  post: IPost | null,
): UsePostDetailFailedTargetsReturn {
  const queryClient = useQueryClient();
  const groupId = post?.groupId;
  const postId = post?.id;
  const [retryingTargetId, setRetryingTargetId] = useState<string | null>(null);
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );

  const query = useAuthedQuery<ReleaseGroupsService, IReleaseGroup>({
    enabled: Boolean(groupId),
    queryFn: (service, signal) => service.getOne(groupId ?? '', signal),
    queryKey: [RELEASE_QUERY_KEY, groupId ?? ''],
    service: (token: string) => ReleaseGroupsService.getInstance(token),
  });

  const failedTargets = (query.data?.targets ?? [])
    .filter(
      (target) =>
        target.id !== postId &&
        (target.executionState === TargetExecutionState.FAILED ||
          isRefusedSchedule(target.executionState, target.error)),
    )
    .map<FailedReleaseTarget>((target) => ({
      id: target.id,
      ...(target.executionState === TargetExecutionState.PAUSED
        ? { isPaused: true }
        : {}),
      recovery: publishRecovery(target.error),
      message: target.error?.message?.trim() || undefined,
      platform: String(target.platform),
    }));

  const retryTarget = useCallback(
    async (targetId: string) => {
      setRetryingTargetId(targetId);
      try {
        const service = await getPostsService();
        await service.retry(targetId);
        NotificationsService.getInstance().success('Retrying publish');
      } catch (error) {
        logger.error('Failed to retry release target', error);
        NotificationsService.getInstance().error('Failed to retry publish');
      } finally {
        await queryClient.invalidateQueries({
          queryKey: [RELEASE_QUERY_KEY],
        });
        setRetryingTargetId(null);
      }
    },
    [getPostsService, queryClient],
  );

  return { failedTargets, retryTarget, retryingTargetId };
}
