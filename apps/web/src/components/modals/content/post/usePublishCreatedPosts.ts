import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { ReleaseGroupsService } from '@genfeedai/services/content/release-groups.service';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useCallback } from 'react';

/**
 * Publishes posts the composer just created. They are already saved as drafts
 * when publishing fails, so the modal closes with the reason instead of
 * inviting a duplicate submit.
 */
export function usePublishCreatedPosts(): (postIds: string[]) => Promise<void> {
  const notificationsService = NotificationsService.getInstance();
  const getReleaseGroupsService = useAuthedService(
    useCallback((token: string) => ReleaseGroupsService.getInstance(token), []),
  );

  return useCallback(
    async (postIds: string[]) => {
      try {
        const releases = await getReleaseGroupsService();
        await Promise.all(
          postIds.map(async (postId) => {
            const release = await releases.ensureFromPost(postId);
            await releases.publishTargetNow(release.id, postId);
          }),
        );
        notificationsService.success('Publishing now');
      } catch (error) {
        logger.error('Failed to publish a new post now', error);
        const reason = getJsonApiErrorMessage(error, '');
        notificationsService.error(
          reason
            ? `Saved as a draft, but publishing failed: ${reason}`
            : 'Saved as a draft, but publishing failed. Publish it from the post page.',
        );
      }
    },
    [getReleaseGroupsService, notificationsService],
  );
}
