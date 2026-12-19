'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import PublishedPostPerformance from './PublishedPostPerformance';

export interface PostDetailPublishedProps {
  postId: string;
  /** The post as it went out. */
  post: ReactNode;
  /** The post's comments, nested under it. */
  comments?: ReactNode;
  isProviderDraftDelivered?: boolean;
}

/**
 * What a published post shows in the page body: how it performed, then the
 * post as it went out with its comments nested under it. Engagement shows once,
 * in the Performance cards. There is nothing left to edit, and the post's
 * details, profile visibility and network edit live in the sidebar.
 */
export default function PostDetailPublished({
  postId,
  post,
  comments,
  isProviderDraftDelivered = false,
}: PostDetailPublishedProps) {
  const translate = useTranslations('pages.posts.detail');

  return (
    <div className="space-y-6" data-testid="post-detail-published">
      {!isProviderDraftDelivered ? (
        <PublishedPostPerformance postId={postId} />
      ) : null}
      <section
        aria-label={translate(
          isProviderDraftDelivered ? 'deliveredDraftThread' : 'publishedThread',
        )}
        className="space-y-3"
      >
        {post}
        {comments}
      </section>
    </div>
  );
}
