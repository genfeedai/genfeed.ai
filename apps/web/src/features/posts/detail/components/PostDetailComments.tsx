'use client';

import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { renderCaptionEntities } from '@ui/posts/platform-preview/PlatformPreviewCaption';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';

export interface PostDetailComment {
  id: string;
  text: string;
  /** When the comment went out; left out when the network never reported it. */
  date?: string | Date | null;
  /** A first comment hangs off the post; a reply continues the thread. */
  kind: 'reply' | 'first-comment';
}

export interface PostDetailCommentsProps {
  comments: PostDetailComment[];
  /** The account the comments were posted from. */
  author: ConnectedAccountData;
}

/**
 * The comments of a published post, nested under it the way the composer hangs
 * a first comment off a post: a rule on the left, one list of plain rows. A
 * comment carries no counters; the post's engagement numbers live in its
 * Performance cards.
 */
export default function PostDetailComments({
  comments,
  author,
}: PostDetailCommentsProps) {
  const translate = useTranslations('pages.posts.detail.comments');

  if (comments.length === 0) {
    return null;
  }

  return (
    <section
      aria-label={translate('label')}
      className="ml-4 space-y-2 border-l border-border-strong pl-4"
      data-testid="post-detail-comments"
    >
      <p className="text-xs font-medium text-muted-foreground">
        {translate('label')}{' '}
        <span className="text-foreground/40">{comments.length}</span>
      </p>
      <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {comments.map((comment) => (
          <li
            className="flex gap-3 p-3"
            data-testid="post-detail-comment"
            key={comment.id}
          >
            <ConnectedAccountAvatar
              account={author}
              hasBadge={false}
              isDecorative
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
                {author.name ? (
                  <span className="font-medium">{author.name}</span>
                ) : null}
                <MetaLine
                  items={[
                    translate(
                      comment.kind === 'first-comment'
                        ? 'firstComment'
                        : 'reply',
                    ),
                    comment.date ? (
                      <DateText key="date" value={comment.date} />
                    ) : null,
                  ]}
                />
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-foreground/90">
                {renderCaptionEntities(comment.text)}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
