import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { getBrandEntityId } from '@genfeedai/contexts/user/brand-context/brand-context.helpers';
import {
  formatPlatformLabel,
  parsePlatform,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { DATE_FORMATS } from '@helpers/formatting/date/date.helper';
import {
  formatDateInTimezone,
  getBrowserTimezone,
} from '@helpers/formatting/timezone/timezone.helper';
import { containsHtmlTag } from '@helpers/security/html-markup.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import HtmlContent from '@ui/display/html-content/HtmlContent';
import { Badge } from '@ui/primitives/badge';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import PostDetailThreadPreview from '@/features/posts/detail/components/PostDetailThreadPreview';
import {
  buildPostMedia,
  buildPostTargetPreview,
} from '@/features/posts/detail/post-detail-preview.helpers';
import type { ReviewDraftContentProps } from '@/props/publishing/review-queue.props';
import { useReviewDraftPost } from '../useReviewDraftPost';
import ReviewDraftDetails from './ReviewDraftDetails';
import ReviewMedia from './ReviewMedia';
import {
  buildReviewItemTargetPreview,
  formatReviewItemStatus,
  getReviewFormatLabel,
  getReviewItemBadgeStatus,
} from './review-item.helpers';
import { isReadingFormat } from './review-piece.helpers';
import { isLateDraft } from './review-schedule.helpers';
import { isReadyToReview } from './review-state';

const H1_PATTERN = /<h1[\s>]/i;

/** The draft as its reader will meet it: an article to read, or a post. */
export default function ReviewDraftContent({
  isActioning,
  isRewriting,
  onAssign,
  onUnassign,
  piece,
}: ReviewDraftContentProps) {
  const translate = useTranslations('pages.publishing.review');
  const translateRewrite = useTranslations('common.turboRewrite');
  const { brands, credentials } = useBrand();
  const { item, run } = piece;
  const post = useReviewDraftPost(item.postId);
  const text =
    post?.description?.trim() || item.caption?.trim() || item.prompt?.trim();
  const media = post ? buildPostMedia(post) : [];
  const mediaUrl = item.mediaUrl ?? media[0]?.url ?? null;
  const plannedDate = post?.scheduledDate ?? item.scheduledDate;
  const brandLabel =
    brands.length > 1
      ? brands.find((brand) => getBrandEntityId(brand) === run.brandId)?.label
      : undefined;

  const preview = useMemo(() => {
    const postPreview =
      post &&
      buildPostTargetPreview(
        post,
        post.description ?? '',
        credentials.find((credential) => credential.id === post.credentialId),
      );
    if (postPreview) {
      const replies = (post.children ?? [])
        .toSorted((left, right) => (left.order ?? 0) - (right.order ?? 0))
        .map((child) => ({
          caption: stripHtmlToPlainText(child.description),
          id: child.id,
          media: buildPostMedia(child),
        }));
      return { preview: postPreview, replies };
    }
    const itemPreview = buildReviewItemTargetPreview(item, translate);
    return itemPreview ? { preview: itemPreview, replies: [] } : null;
  }, [credentials, item, post, translate]);

  const isReading = isReadingFormat(item.format);
  const platform = parsePlatform(item.platform);
  const isHtml = Boolean(text && containsHtmlTag(text));
  const title = post?.label?.trim();

  return (
    <div className="flex flex-col gap-4 pb-6">
      <div className="flex flex-wrap items-center gap-2">
        <MetaLine
          items={[
            getReviewFormatLabel(item.format, translate),
            platform ? formatPlatformLabel(platform) : null,
            brandLabel,
            plannedDate
              ? formatDateInTimezone(
                  plannedDate,
                  getBrowserTimezone(),
                  DATE_FORMATS.DISPLAY_DATETIME,
                )
              : translate('detail.notScheduled'),
          ]}
          size="sm"
        />
        {isLateDraft(item, plannedDate) ? (
          <Badge casing="normal" variant="warning">
            {translate('late.badge')}
          </Badge>
        ) : null}
        {isReadyToReview(item) ? null : (
          <Badge status={getReviewItemBadgeStatus(item)}>
            {formatReviewItemStatus(item, translate)}
          </Badge>
        )}
      </div>

      {isRewriting ? (
        <InlineMessage tone="muted">
          {translateRewrite('progress')}
        </InlineMessage>
      ) : null}
      {item.status === TurboRunItemStatus.FAILED && item.error ? (
        <InlineMessage tone="error">{item.error}</InlineMessage>
      ) : null}

      {preview && !isReading ? (
        <PostDetailThreadPreview {...preview} />
      ) : (
        <>
          {mediaUrl ? (
            <ReviewMedia
              label={translate('detail.preview')}
              mediaUrl={mediaUrl}
            />
          ) : null}
          {isReading && title && !(text && H1_PATTERN.test(text)) ? (
            <h2 className="text-balance text-2xl font-semibold text-foreground">
              {title}
            </h2>
          ) : null}
          {!text ? (
            <p className="text-sm text-muted-foreground">
              {translate('detail.noCaption')}
            </p>
          ) : isHtml ? (
            <HtmlContent
              className="prose-base break-words leading-7"
              content={text}
            />
          ) : (
            <p className="whitespace-pre-wrap break-words text-base leading-7 text-foreground">
              {text}
            </p>
          )}
        </>
      )}

      <Collapsible className="border-y border-border">
        <CollapsibleTrigger>{translate('detail.title')}</CollapsibleTrigger>
        <CollapsibleContent>
          <ReviewDraftDetails
            isActioning={isActioning}
            onAssign={onAssign}
            onUnassign={onUnassign}
            piece={piece}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}
