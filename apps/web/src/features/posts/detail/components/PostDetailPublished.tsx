'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';
import PublishedPostPerformance from './PublishedPostPerformance';

export interface PostDetailPublishedProps {
  postId: string;
  /** The post as it went out. */
  post: ReactNode;
  /** The post's comments, nested under it. */
  comments?: ReactNode;
  isProviderDraftDelivered?: boolean;
  platform?: string | null;
  /** When its network was found to no longer have the post. */
  removedAt?: string | null;
  /** Set when only the owner can say whether the post still exists. */
  onAnswerLiveCheck?: (isLive: boolean) => Promise<boolean>;
  url?: string | null;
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
  platform,
  removedAt,
  onAnswerLiveCheck,
  url,
}: PostDetailPublishedProps) {
  const translate = useTranslations('pages.posts.detail');

  return (
    <div className="space-y-6" data-testid="post-detail-published">
      {/* The side panel shows it too, but it starts closed below `xl`. */}
      {removedAt ? (
        <RemovedPostBadge
          className="xl:hidden"
          platform={platform}
          removedAt={removedAt}
        />
      ) : onAnswerLiveCheck ? (
        <UnreachablePostBadge
          className="xl:hidden"
          onAnswer={onAnswerLiveCheck}
          platform={platform}
          url={url}
        />
      ) : null}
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
