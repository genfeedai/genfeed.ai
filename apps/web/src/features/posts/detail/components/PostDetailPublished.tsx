'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useRemovedFromPlatformLabel } from '@/features/posts/shared/use-removed-from-platform-label';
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
}: PostDetailPublishedProps) {
  const translate = useTranslations('pages.posts.detail');
  const locale = useLocale();
  const removedLabel = useRemovedFromPlatformLabel();
  const translateInspector = useTranslations('ui.postDetailInspector');
  const platformLabel =
    formatPlatformLabel(platform) ?? translateInspector('unknownPlatform');

  return (
    <div className="space-y-6" data-testid="post-detail-published">
      {removedAt ? (
        <Alert variant="warning">
          <AlertTitle>{removedLabel(platform)}</AlertTitle>
          <AlertDescription>
            {translateInspector('removed.description', {
              date: new Intl.DateTimeFormat(locale, {
                dateStyle: 'long',
              }).format(new Date(removedAt)),
              platform: platformLabel,
            })}
          </AlertDescription>
        </Alert>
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
