'use client';

import {
  CardGap,
  CardPadding,
  CardVariant,
  TargetValidationState,
} from '@genfeedai/contracts';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { MetaLine } from '@ui/typography/meta-line';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import {
  hasPublishingChannel,
  publishingBoardStatus,
} from '@/features/posts/board/publishing-content-board.helpers';
import PublishingContentBoardStatus from '@/features/posts/board/publishing-content-board-status';
import { usePublishingContentTime } from '@/features/posts/hooks/use-publishing-content-time/use-publishing-content-time';
import PublishingContentChannels from '@/features/posts/library/publishing-content-channels';
import {
  formatPublishingContentFormat,
  type PublishingContentLibraryItem,
  sharedPlatform,
} from '@/features/posts/library/publishing-content-library.helpers';
import PublishingContentThumbnail from '@/features/posts/library/publishing-content-thumbnail';
import PublishingPostHoverPreview from '@/features/posts/library/publishing-post-hover-preview';
import type { PublishingContentBoardCardProps } from '@/features/posts/props/publishing-content-board.props';
import { releaseOutcomeSummary } from '@/features/posts/rail/release-rail-row.helpers';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import {
  isReleaseDraggable,
  releaseTargets,
} from '@/features/posts/shared/release-status.helpers';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';

/** The day and time; the full sentence is on hover and for screen readers. */
function CardTime({ item }: { item: PublishingContentLibraryItem }) {
  const time = usePublishingContentTime(
    item.publishedAt,
    item.scheduledAt,
    'medium',
  );
  const format = useFormatter();
  const timeZone = useViewerTimeZone();
  if (!time) {
    return null;
  }
  const isThisYear = time.date.getFullYear() === new Date().getFullYear();
  const isPlanned = publishingBoardStatus(item) === 'scheduled';
  return (
    <SimpleTooltip
      label={time.isPublished || isPlanned ? time.label : undefined}
    >
      <time
        className="whitespace-nowrap text-xs text-muted-foreground"
        dateTime={time.date.toISOString()}
      >
        {format.dateTime(time.date, {
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          month: 'short',
          timeZone,
          ...(isThisYear ? { weekday: 'short' } : { year: 'numeric' }),
        })}
      </time>
    </SimpleTooltip>
  );
}

/** Channels of one release that ended differently: "2 published · 1 failed". */
function CardOutcome({ item }: { item: PublishingContentLibraryItem }) {
  const translate = useTranslations('pages.posts.list.rail.outcome');
  if (!item.release) {
    return null;
  }
  const { failed, pending, published } = releaseOutcomeSummary(item.release);
  const outcomes = [failed, pending, published].filter((count) => count > 0);
  return outcomes.length > 1 ? (
    <MetaLine
      items={[
        published > 0 && translate('published', { count: published }),
        failed > 0 && translate('failed', { count: failed }),
        pending > 0 && translate('pending', { count: pending }),
      ]}
    />
  ) : null;
}

/** A channel whose settings the server marked as invalid or worth a look. */
function CardChannelIssue({ item }: { item: PublishingContentLibraryItem }) {
  const translate = useTranslations('pages.posts.board');
  const states = releaseTargets(item.release).map(
    ({ validationState }) => validationState,
  );
  const isInvalid = states.includes(TargetValidationState.INVALID);
  if (!isInvalid && !states.includes(TargetValidationState.WARNING)) {
    return null;
  }
  return (
    <Badge variant={isInvalid ? 'destructive' : 'warning'}>
      {translate('channelIssue')}
    </Badge>
  );
}

export default function PublishingContentBoardCard({
  actions,
  column,
  isSelected,
  item,
  onDragEnd,
  onDragStart,
  onToggleSelected,
  post,
  titleHref,
}: PublishingContentBoardCardProps) {
  const translate = useTranslations('pages.posts.board');
  const isDraggable = item.release ? isReleaseDraggable(item.release) : false;
  const isOpenColumn = column !== 'published' && column !== 'cancelled';
  const titleClassName =
    'line-clamp-2 min-w-0 flex-1 break-words text-sm font-medium text-foreground';

  return (
    <Card
      as="article"
      className={cn('group', isDraggable && 'cursor-grab')}
      draggable={isDraggable}
      gap={CardGap.SM}
      isSelected={isSelected}
      onDragEnd={onDragEnd}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.id);
        onDragStart(item.id);
      }}
      padding={CardPadding.SM}
      variant={CardVariant.BORDERED}
    >
      {item.release?.firstTagColor ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-1 w-0.5 rounded-full"
          style={{ backgroundColor: item.release.firstTagColor }}
        />
      ) : null}
      <PublishingPostHoverPreview isBeside post={post} release={item.release}>
        <div className="flex items-start gap-2">
          {titleHref ? (
            <Link
              aria-label={translate('openPost', { title: item.title })}
              className={cn(titleClassName, 'hover:underline')}
              draggable={false}
              href={titleHref}
            >
              {item.title}
            </Link>
          ) : (
            <p className={titleClassName}>{item.title}</p>
          )}
          {item.media ? (
            <PublishingContentThumbnail media={item.media} />
          ) : null}
        </div>
      </PublishingPostHoverPreview>
      {item.removedFromPlatformAt ? (
        <RemovedPostBadge
          className="self-start"
          platform={sharedPlatform(item)}
          removedAt={item.removedFromPlatformAt}
        />
      ) : item.needsLiveCheck ? (
        <UnreachablePostBadge className="self-start" />
      ) : null}
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1">
        {hasPublishingChannel(item) ? (
          <PublishingContentChannels
            accounts={item.accounts}
            channels={item.channels ?? [item.channel]}
            size="sm"
          />
        ) : (
          <InlineMessage as="span" role="none" size="xs" tone="muted">
            {translate('noChannel')}
          </InlineMessage>
        )}
        <PublishingContentBoardStatus column={column} item={item} />
        {column === 'attention' ? null : <CardTime item={item} />}
        <CardOutcome item={item} />
        {isOpenColumn ? <CardChannelIssue item={item} /> : null}
        {item.format ? (
          <Badge>{formatPublishingContentFormat(item.format)}</Badge>
        ) : null}
        <div
          className={cn(
            'ml-auto flex items-center gap-1 rounded-md bg-card pl-1',
            '[@media(hover:hover)]:absolute [@media(hover:hover)]:right-2 [@media(hover:hover)]:bottom-2',
            hoverRevealClassName(),
            '[@media(hover:hover)]:has-[[data-state=open]]:opacity-100',
          )}
        >
          {item.release ? (
            <Checkbox
              aria-label={translate('selectPost', { title: item.title })}
              isChecked={isSelected}
              onCheckedChange={() => onToggleSelected(item.id)}
            />
          ) : null}
          {actions}
        </div>
      </div>
    </Card>
  );
}
