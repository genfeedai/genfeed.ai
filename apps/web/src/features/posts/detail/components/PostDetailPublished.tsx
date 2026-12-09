'use client';

import type { AnalyticsStat } from '@genfeedai/contracts/interfaces/analytics/analytics-ui.interface';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import PostDetailAnalytics from '@/features/posts/detail/components/PostDetailAnalytics';

export interface PostDetailPublishedProps {
  stats: AnalyticsStat[];
  /** The post as it went out. */
  post: ReactNode;
  /** The post's comments, nested under it. */
  comments?: ReactNode;
  isTikTokInboxDelivered?: boolean;
}

/**
 * What a published post shows in the page body: how it performed, then the
 * post as it went out with its comments nested under it. Engagement shows once,
 * in the Performance cards. There is nothing left to edit, and the post's
 * details, profile visibility and network edit live in the sidebar.
 */
export default function PostDetailPublished({
  stats,
  post,
  comments,
  isTikTokInboxDelivered = false,
}: PostDetailPublishedProps) {
  const translate = useTranslations('pages.posts.detail');

  return (
    <div className="space-y-6" data-testid="post-detail-published">
      {stats.length > 0 ? (
        <section aria-label={translate('performance')} className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">
            {translate('performance')}
          </h2>
          <PostDetailAnalytics showEmptyState={false} stats={stats} />
        </section>
      ) : null}
      <section
        aria-label={translate(
          isTikTokInboxDelivered ? 'tiktokInboxDraftThread' : 'publishedThread',
        )}
        className="space-y-3"
      >
        {post}
        {comments}
      </section>
    </div>
  );
}
