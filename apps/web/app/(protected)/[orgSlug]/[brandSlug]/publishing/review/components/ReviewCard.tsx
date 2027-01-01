import {
  ButtonVariant,
  CardPadding,
  formatPlatformLabel,
  parsePlatform,
} from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { Play } from 'lucide-react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { ReviewCardProps } from '@/props/publishing/review-queue.props';
import {
  isReviewInboxVideoUrl,
  REVIEW_INBOX_SOURCE_MESSAGE_KEYS,
} from './review-inbox.helpers';
import {
  formatReviewItemStatus,
  getReviewFormatLabel,
  getReviewItemBadgeStatus,
  getReviewItemMedia,
  getReviewItemTitle,
} from './review-item.helpers';
import {
  getReviewPerformanceLabel,
  getReviewPerformanceSignal,
} from './review-performance';
import {
  getPieceKey,
  isPieceSelectable,
  splitDraftText,
} from './review-piece.helpers';
import { isLateDraft } from './review-schedule.helpers';
import { isReadyToReview } from './review-state';

/** A piece at a glance: its picture, where it goes and how it starts. */
export default function ReviewCard({
  index,
  isRewriting,
  isSelected,
  onOpen,
  onToggleSelect,
  piece,
}: ReviewCardProps) {
  const translate = useTranslations('pages.publishing.review');
  const translateRewrite = useTranslations('common.turboRewrite');
  const isDraft = piece.kind === 'draft';
  const requestMediaUrl = isDraft ? null : piece.request.preview.mediaUrl;
  const media = isDraft
    ? getReviewItemMedia(piece.item)
    : requestMediaUrl
      ? {
          isVideo: isReviewInboxVideoUrl(requestMediaUrl),
          url: requestMediaUrl,
        }
      : null;
  const { excerpt, title } = isDraft
    ? splitDraftText(getReviewItemTitle(piece.item, translate))
    : {
        excerpt: piece.request.preview.caption ?? '',
        title: piece.request.actionTitle,
      };
  const platform = isDraft
    ? parsePlatform(piece.item.postPlatform ?? piece.item.platform)
    : null;
  const performanceLabel = isDraft
    ? getReviewPerformanceLabel(
        getReviewPerformanceSignal(piece.item),
        translate,
      )
    : null;

  return (
    <Card
      as="li"
      bodyClassName="h-full"
      className="relative list-none overflow-hidden"
      index={index}
      isInteractive
      isSelected={isSelected}
      padding={CardPadding.NONE}
    >
      {media ? (
        <div className="relative aspect-video bg-muted">
          {media.isVideo ? (
            // A page of clips must not load and decode every one of them.
            <Play
              aria-hidden="true"
              className="absolute inset-0 m-auto size-8 text-muted-foreground"
            />
          ) : (
            <Image
              alt=""
              className="object-cover outline-media"
              fill
              sizes="(min-width: 60rem) 33vw, 100vw"
              src={media.url}
              unoptimized
            />
          )}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
        <div className="flex min-h-5 flex-wrap items-center gap-2 pr-8">
          <MetaLine
            items={
              isDraft
                ? [
                    getReviewFormatLabel(piece.item.format, translate),
                    platform ? formatPlatformLabel(platform) : null,
                  ]
                : [
                    translate(
                      `inbox.${REVIEW_INBOX_SOURCE_MESSAGE_KEYS[piece.request.source]}`,
                    ),
                    piece.request.brandLabel ??
                      translate('inbox.organizationWide'),
                  ]
            }
          />
          {isDraft && isLateDraft(piece.item) ? (
            <Badge casing="normal" variant="warning">
              {translate('late.badge')}
            </Badge>
          ) : null}
          {isDraft && !isReadyToReview(piece.item) ? (
            <Badge status={getReviewItemBadgeStatus(piece.item)}>
              {formatReviewItemStatus(piece.item, translate)}
            </Badge>
          ) : null}
          {performanceLabel ? (
            <Badge casing="normal">{performanceLabel}</Badge>
          ) : null}
        </div>
        <Button
          className="line-clamp-2 block h-auto w-full whitespace-normal p-0 text-left text-sm font-semibold after:absolute after:inset-0"
          onClick={onOpen}
          type="button"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          <span className="text-foreground">{title}</span>
        </Button>
        {isRewriting ? (
          <InlineMessage size="xs" tone="muted">
            {translateRewrite('progress')}
          </InlineMessage>
        ) : excerpt ? (
          <p
            className={`text-sm text-muted-foreground ${media ? 'line-clamp-3' : 'line-clamp-6'}`}
          >
            {excerpt}
          </p>
        ) : null}
      </div>
      {isPieceSelectable(piece) ? (
        <Checkbox
          aria-label={translate('queue.selectPiece', { title })}
          className="absolute right-3 top-3 z-20 size-5 bg-background"
          isChecked={isSelected}
          isDisabled={isRewriting}
          name={`review-select-${getPieceKey(piece)}`}
          onCheckedChange={onToggleSelect}
        />
      ) : null}
    </Card>
  );
}
