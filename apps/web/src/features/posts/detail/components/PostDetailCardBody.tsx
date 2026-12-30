'use client';

import { Platform, PostStatus } from '@genfeedai/contracts';
import {
  isXArticleTargetSettings,
  resolveXLongPostSupport,
  X_CAPTION_LIMITS,
} from '@genfeedai/contracts/api-types/contracts';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import { articleBodyToHtml } from '@helpers/content/article-body.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { calculateTweetLength } from '@helpers/formatting/tweet-length/tweet-length.helper';
import {
  plainTextToEditorHtml,
  plainTextToHtml,
} from '@helpers/security/sanitize-html.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import HtmlContent from '@ui/display/html-content/HtmlContent';
import { Alert } from '@ui/primitives/alert';
import FormControl from '@ui/primitives/field';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import {
  isCharacterCountOnly,
  resolvePlatformCharLimit,
} from '@ui-constants/platform-char-limit.constant';
import { Eye, Heart, MessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { MutableRefObject, ReactNode } from 'react';
import LazyRichTextEditor from '@/components/editors/LazyRichTextEditor';
import PostDetailCardFrame from '@/features/posts/detail/components/PostDetailCardFrame';

export interface PostDetailCardBodyProps {
  post: IPost;
  index: number;
  focusedPostId: string | null;
  isEditable: boolean;
  isParent: boolean;
  isTwitter: boolean;
  placeholder: string;
  descriptionValue: string;
  onDescriptionChange: (value: string) => void;
  currentDescriptionsRef: MutableRefObject<Map<string, string>>;
  labelValue?: string;
  onLabelChange?: (value: string) => void;
  currentLabelsRef: MutableRefObject<Map<string, string>>;
  localIngredients: IIngredient[];
  carouselValidation?: {
    valid: boolean;
    errors: string[];
  };
  publishedDisplay?: string;
  hasAnalytics: boolean;
  showAnalytics?: boolean;
  /** Shows the thread position marker; a single post has no numbering. */
  isThread?: boolean;
  /** Assist and action area rendered inside the same surface as the content. */
  footer?: ReactNode;
}

export default function PostDetailCardBody({
  post,
  index,
  focusedPostId,
  isEditable,
  isParent,
  isTwitter,
  placeholder,
  descriptionValue,
  onDescriptionChange,
  currentDescriptionsRef,
  labelValue,
  onLabelChange,
  currentLabelsRef,
  localIngredients,
  carouselValidation,
  publishedDisplay,
  hasAnalytics,
  showAnalytics,
  isThread = false,
  footer,
}: PostDetailCardBodyProps) {
  const member = post.analytics?.linkedInMemberStatistics;
  const ratio = post.analytics?.redditUpvoteRatio;
  // A legacy LinkedIn read can still provide counts when member statistics are missing.
  const showCount = (value?: number) => value != null && (!member || value > 0);
  const hasCounts =
    showCount(post.totalViews) ||
    showCount(post.totalLikes) ||
    showCount(post.totalComments);
  const translateText = useTranslations('pages.posts.detail.cardBody');

  const translate = useTranslations('pages.posts.detail');
  const composerTranslate = useTranslations('ui.postComposer');
  // A draft written by generation is plain text with blank lines. TipTap and
  // HtmlContent read a string as HTML, where newlines are whitespace, so the
  // text is turned into paragraphs here. Stored HTML reaches the editor as is:
  // rewriting it would make the value differ from what the editor just typed.
  // An X Article is stored as Markdown until its first edit.
  const isArticle = isXArticleTargetSettings(
    post.platform,
    post.targetSettings,
  );
  const editorValue = isArticle
    ? articleBodyToHtml(descriptionValue)
    : plainTextToEditorHtml(descriptionValue);
  const tweetLength = calculateTweetLength(stripHtmlToPlainText(editorValue));
  // A thread post keeps the standard length; a stand-alone post is only counted.
  const isThreadPost = isThread || !isParent;
  const tweetLimit = isThreadPost
    ? X_CAPTION_LIMITS.maxLength
    : resolvePlatformCharLimit(Platform.TWITTER);
  const isTweetOverLimit = tweetLength > tweetLimit;
  const isLongPostLikelyRefused =
    !isArticle &&
    !isThreadPost &&
    tweetLength > X_CAPTION_LIMITS.maxLength &&
    resolveXLongPostSupport(post.credential?.warmupSignals) === false;

  return (
    <PostDetailCardFrame
      footer={footer}
      isFocused={focusedPostId === post.id}
      position={isThread ? index + 1 : undefined}
    >
      <div className="flex items-center justify-between mb-2">
        {publishedDisplay && (
          <InlineMessage as="span" role="none" size="xs" tone="success">
            {translateText('publishedOn', { date: publishedDisplay })}
          </InlineMessage>
        )}
      </div>

      <div className="space-y-3">
        {/* Title field for non-Twitter platforms (only in edit mode) */}
        {isEditable && isParent && !isTwitter && onLabelChange && (
          <FormControl label={translateText('title')}>
            <Input
              name="postTitle"
              value={labelValue || ''}
              onChange={(e) => {
                const value = e.target.value;
                onLabelChange(value);
                if (post?.id) {
                  currentLabelsRef.current.set(post.id, value);
                }
              }}
              placeholder={translateText('enterPostTitle')}
            />
          </FormControl>
        )}

        {/* Read-only title display for non-publisher scopes */}
        {!isEditable && isParent && !isTwitter && post.label && (
          <h3 className="font-semibold text-lg">{post.label}</h3>
        )}

        {isEditable ? (
          <FormControl
            label={
              isTwitter ? (
                <div className="flex w-full items-center justify-between gap-2">
                  <span>{translate('tweetFieldLabel')}</span>
                  <InlineMessage
                    as="span"
                    role="none"
                    size="xs"
                    tone={isTweetOverLimit ? 'error' : 'muted'}
                  >
                    {!isThreadPost &&
                    isCharacterCountOnly(Platform.TWITTER, tweetLength)
                      ? tweetLength
                      : `${tweetLength} / ${tweetLimit}`}
                  </InlineMessage>
                </div>
              ) : undefined
            }
          >
            <LazyRichTextEditor
              placeholder={placeholder}
              toolbarMode="hidden"
              value={editorValue}
              minHeight={{ desktop: 150, mobile: 100 }}
              onChange={(value) => {
                onDescriptionChange(value);
                if (post?.id) {
                  currentDescriptionsRef.current.set(post.id, value);
                }
              }}
            />
          </FormControl>
        ) : null}

        {isEditable && isTwitter && isLongPostLikelyRefused && (
          <Alert role="status" size="sm" variant="warning">
            {composerTranslate('longPostsUnavailable')}
          </Alert>
        )}

        {/* Read-only content display for non-publisher scopes */}
        {!isEditable && post.description && (
          <HtmlContent
            content={
              isArticle
                ? articleBodyToHtml(post.description)
                : plainTextToHtml(post.description)
            }
          />
        )}

        {/* Carousel validation errors (edit mode only) */}
        {isEditable &&
          !isParent &&
          carouselValidation &&
          !carouselValidation.valid &&
          localIngredients.length > 0 && (
            <Alert size="sm" variant="destructive">
              {carouselValidation.errors.join('. ')}
            </Alert>
          )}

        {member?.isAvailable === false && (
          <p className="border-t border-border pt-3 text-xs text-muted-foreground">
            {member.reason}
          </p>
        )}
        {member?.isAvailable && (
          <dl className="grid grid-cols-2 gap-3 border-t border-border pt-3 text-xs">
            {(
              [
                'impressions',
                'reach',
                'reactions',
                'comments',
                'reshares',
                'saves',
                'sends',
                'clicks',
                'followersGained',
                'profileViews',
              ] as const
            ).map((key) => {
              const value = member[key];
              return typeof value === 'number' ? (
                <div key={key}>
                  <dt className="text-muted-foreground">
                    {translateText(key)}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {formatCompactNumber(value)}
                  </dd>
                </div>
              ) : null;
            })}
          </dl>
        )}
        {typeof ratio === 'number' && (
          <p className="text-xs text-muted-foreground">
            {translateText('upvoteRatio')} {Math.round(ratio * 100)}%
          </p>
        )}
        {hasAnalytics && !member?.isAvailable && hasCounts && (
          <div className="flex flex-wrap items-center gap-4 border-t border-border pt-3">
            {ratio == null && showCount(post.totalViews) ? (
              <div className="flex items-center gap-1.5 text-xs text-foreground/60">
                <Eye className="size-3.5" />
                <span>{formatCompactNumber(post.totalViews ?? 0)}</span>
              </div>
            ) : null}
            {post.totalLikes !== undefined && showCount(post.totalLikes) && (
              <div className="flex items-center gap-1.5 text-xs text-foreground/60">
                <Heart className="size-3.5 text-muted-foreground" />
                <span>{formatCompactNumber(post.totalLikes)}</span>
              </div>
            )}
            {post.totalComments !== undefined &&
              showCount(post.totalComments) && (
                <div className="flex items-center gap-1.5 text-xs text-foreground/60">
                  <MessageSquare className="size-3.5 text-muted-foreground" />
                  <span>{formatCompactNumber(post.totalComments)}</span>
                </div>
              )}
          </div>
        )}

        {/* Fallback analytics display (edit mode only). */}
        {isEditable &&
          showAnalytics &&
          post.status === PostStatus.PUBLIC &&
          post.totalViews !== undefined &&
          !member &&
          ratio == null &&
          !hasAnalytics && (
            <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
              <div className="text-xs text-foreground/60">
                {translateText('viewsCount', {
                  count: post.totalViews ?? 0,
                })}
              </div>
            </div>
          )}
      </div>
    </PostDetailCardFrame>
  );
}
