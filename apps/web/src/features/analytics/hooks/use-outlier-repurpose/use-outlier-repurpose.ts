'use client';

import type { Platform } from '@genfeedai/contracts';
import { PostRepurposeMode } from '@genfeedai/contracts';
import { createPublishingApprovalsRoute } from '@genfeedai/contracts/constants';
import { getApiErrorMessage } from '@genfeedai/utils/error/error-handler.util';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { PostsService } from '@services/content/posts.service';
import { NotificationsService } from '@services/core/notifications.service';
import { SourcePostsService } from '@services/social/source-posts.service';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo } from 'react';
import type { OutlierRepurposeTarget } from '@/features/analytics/props/analytics-outliers.props';

/**
 * Repurposes an outlier to another channel. A post imported from the brand's
 * own account is saved as a Genfeed post (media copied to the Library) only
 * once a target channel is picked.
 */
export function useOutlierRepurpose() {
  const { href } = useOrgUrl();
  const router = useRouter();
  const translate = useTranslations('pages.analytics.outliers');
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const getSourcePostsService = useAuthedService((token: string) =>
    SourcePostsService.getInstance(token),
  );
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  return useCallback(
    async (
      target: OutlierRepurposeTarget,
      platform: Platform,
      mode: PostRepurposeMode,
    ) => {
      const sourceId = target.postId ?? target.sourcePostId;
      if (!sourceId) {
        return;
      }
      try {
        const postId =
          target.postId ??
          (
            await (
              await getSourcePostsService()
            ).saveAsPost(sourceId, { brandId: target.brandId ?? undefined })
          ).postId;
        const draft = await (await getPostsService()).repurpose(postId, {
          mode,
          platform,
        });
        if (mode === PostRepurposeMode.AGENT) {
          notificationsService.success(translate('repurposeQueued'));
          router.push(
            href(
              createPublishingApprovalsRoute({
                filter: draft.reviewTurboRunId ? 'ready' : undefined,
                run: draft.reviewTurboRunId,
              }),
            ),
          );
        } else {
          notificationsService.success(translate('repurposeCreated'));
          router.push(href(getPublishingPostHref(draft.id)));
        }
      } catch (error) {
        notificationsService.error(
          getApiErrorMessage(error, translate('repurposeFailed')),
        );
        throw error;
      }
    },
    [
      getPostsService,
      getSourcePostsService,
      href,
      notificationsService,
      router,
      translate,
    ],
  );
}
