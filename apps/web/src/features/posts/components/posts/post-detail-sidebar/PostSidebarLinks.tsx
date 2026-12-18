'use client';

import { PostStatus } from '@genfeedai/contracts';
import { PostsService } from '@genfeedai/services/content/posts.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { TrackedLinksService } from '@services/analytics/tracked-links.service';
import { logger } from '@services/core/logger.service';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import InspectorSection from '@/components/posts/post-detail-sidebar/InspectorSection';
import SettingSwitch from '@/components/ui/setting-switch';
import type { PostSidebarLinksProps } from '@/features/posts/props/post-sidebar-links.props';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

const createLinksService = (token: string) =>
  TrackedLinksService.getInstance(token);

/**
 * Whether this post's links become short links, and what they brought. A post
 * that never chose follows the organization's setting.
 */
export default function PostSidebarLinks({
  isPublished,
  onSaved,
  post,
}: PostSidebarLinksProps) {
  const translate = useTranslations('ui.postDetailInspector');
  const { settings } = useOrganization();
  const [isSaving, setIsSaving] = useState(false);
  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );
  const isTracked =
    post.isLinkTrackingEnabled ?? settings?.isLinkTrackingEnabled ?? true;
  const hasStats = isPublished || post.status === PostStatus.SCHEDULED;
  const statsQuery = useAuthedQuery({
    enabled: hasStats,
    queryFn: (service, signal) =>
      service.getResults({ postId: post.id }, signal),
    queryKey: ['tracked-links', 'results', 'post', post.id],
    service: createLinksService,
  });
  const totals = statsQuery.data?.totals;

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
    <InspectorSection
      isDefaultOpen
      summary={translate(isTracked ? 'linksTracked' : 'linksNotTracked')}
      testId="inspector-links"
      title={translate('links')}
    >
      <div className="flex flex-col gap-3 pb-3">
        {isPublished ? null : (
          <SettingSwitch
            description={translate('trackLinksHelp')}
            isChecked={isTracked}
            isDisabled={isSaving}
            label={translate('trackLinks')}
            onCheckedChange={(isChecked) => void handleChange(isChecked)}
          />
        )}
        {statsQuery.isError && !totals ? (
          <InlineMessage tone="error">
            {translate('linkStatsError')}
          </InlineMessage>
        ) : null}
        {hasStats && totals ? (
          <dl className="divide-y divide-border text-sm">
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-muted-foreground">
                {translate('linkClicks')}
              </dt>
              <dd>{formatCompactNumber(totals.clicks)}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 py-2">
              <dt className="text-muted-foreground">
                {translate('linkUniqueClicks')}
              </dt>
              <dd>{formatCompactNumber(totals.uniqueClicks)}</dd>
            </div>
          </dl>
        ) : null}
      </div>
    </InspectorSection>
  );
}
