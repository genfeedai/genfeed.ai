'use client';

import { PostsService } from '@genfeedai/services/content/posts.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { logger } from '@services/core/logger.service';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SettingSwitch from '@/components/ui/setting-switch';
import type { PostSidebarLinkTrackingProps } from '@/features/posts/props/post-sidebar-links.props';
import { useIsLinkTracked } from './use-is-link-tracked';

/**
 * Whether this post's links become short links when it is published. The clicks
 * show once it is live.
 */
export default function PostSidebarLinkTracking({
  onSaved,
  post,
}: PostSidebarLinkTrackingProps) {
  const translate = useTranslations('ui.postDetailInspector');
  const isTracked = useIsLinkTracked(post);
  const [isSaving, setIsSaving] = useState(false);
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );

  async function handleChange(isChecked: boolean) {
    setIsSaving(true);
    try {
      const service = await getPostsService();
      await service.patch(post.id, { isLinkTrackingEnabled: isChecked });
      await onSaved?.();
    } catch (error) {
      logger.error('Failed to save the post link setting', error);
      NotificationsService.getInstance().error(translate('trackLinksError'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="py-3" data-testid="post-link-tracking">
      <SettingSwitch
        description={translate('trackLinksHelp')}
        isChecked={isTracked}
        isDisabled={isSaving}
        label={translate('trackLinks')}
        onCheckedChange={(isChecked) => void handleChange(isChecked)}
      />
    </div>
  );
}
