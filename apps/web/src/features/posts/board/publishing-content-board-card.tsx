'use client';

import { CardGap, CardPadding, CardVariant } from '@genfeedai/contracts';
import { useViewerTimeZone } from '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone';
import { cn } from '@helpers/formatting/cn/cn.util';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import Link from 'next/link';
import { useFormatter, useTranslations } from 'next-intl';
import {
  hasPublishingChannel,
  publishingBoardChannelStates,
  publishingBoardOutcome,
  publishingBoardPreviewLine,
  publishingBoardStatus,
} from '@/features/posts/board/publishing-content-board.helpers';
import PublishingContentBoardStatus from '@/features/posts/board/publishing-content-board-status';
import { usePublishingContentTime } from '@/features/posts/hooks/use-publishing-content-time/use-publishing-content-time';
import PublishingContentChannels from '@/features/posts/library/publishing-content-channels';
import {
  formatPublishingContentChannel,
  formatPublishingContentFormat,
  type PublishingContentLibraryItem,
  sharedPlatform,
} from '@/features/posts/library/publishing-content-library.helpers';
import PublishingContentThumbnail from '@/features/posts/library/publishing-content-thumbnail';
import PublishingPostHoverPreview from '@/features/posts/library/publishing-post-hover-preview';
import type { PublishingContentBoardCardProps } from '@/features/posts/props/publishing-content-board.props';
import type { PublishingContentChannelIssue } from '@/features/posts/props/publishing-content-entry.props';
import RemovedPostBadge from '@/features/posts/shared/RemovedPostBadge';
import { isReleaseDraggable } from '@/features/posts/shared/release-status.helpers';
import UnreachablePostBadge from '@/features/posts/shared/UnreachablePostBadge';

/** Further away than this, a date in another year says its year. */
const NEARBY_MS = 180 * 24 * 60 * 60 * 1000;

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
  const now = new Date();
  const needsYear =
    time.date.getFullYear() !== now.getFullYear() &&
    Math.abs(time.date.getTime() - now.getTime()) > NEARBY_MS;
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
          hour: 'numeric',
          minute: '2-digit',
          month: 'short',
          timeZone,
          ...(needsYear ? { year: 'numeric' } : {}),
        })}
      </time>
    </SimpleTooltip>
  );
}

/** Channels of one release that ended differently: "2 published · 1 failed". */
function CardOutcome({ item }: { item: PublishingContentLibraryItem }) {
  const translate = useTranslations('pages.posts.list.rail.outcome');
  const outcome = publishingBoardOutcome(item);
  if (!outcome) {
    return null;
  }
  const { failed, pending, published } = outcome;
  return (
    <Badge variant="outline">
      {[
        published > 0 && translate('published', { count: published }),
        failed > 0 && translate('failed', { count: failed }),
        pending > 0 && translate('pending', { count: pending }),
      ]
        .filter(Boolean)
        .join(' · ')}
    </Badge>
  );
}

export default function PublishingContentBoardCard({
  actions,
  column,
  isDragging,
  isMovable,
  isSelected,
  item,
  onDragEnd,
  onDragStart,
  onToggleSelected,
  post,
  titleHref,
}: PublishingContentBoardCardProps) {
  const translate = useTranslations('pages.posts.board');
  const isDraggable =
    isMovable && item.release !== undefined && isReleaseDraggable(item.release);
  const channels = item.channels ?? [item.channel];
  const channelStates = publishingBoardChannelStates(item);
  const issues = new Map(
    [...channelStates].map(
      ([key, { platform, state }]): [string, PublishingContentChannelIssue] => {
        const channel = formatPublishingContentChannel(platform);
        return [
          key,
          {
            label: translate(
              state === 'failed' ? 'channelFailed' : 'channelCheck',
              { channel },
            ),
            tone: state === 'warning' ? 'warning' : 'destructive',
          },
        ];
      },
    ),
  );
  // A failed channel has its own words on the card; the badge names the ones
  // whose settings need a look.
  const unchecked = [...channelStates.values()].filter(
    ({ state }) => state !== 'failed',
  );
  const uncheckedNames = new Set(
    unchecked.map(({ platform }) => formatPublishingContentChannel(platform)),
  );
  const previewLine = publishingBoardPreviewLine(item);
  const titleClassName =
    'line-clamp-2 break-words text-sm leading-snug font-medium text-foreground outline-hidden';

  return (
    <Card
      as="article"
      className={cn(
        // The browser copies the card for the pointer before the fade starts.
        'group transition-[border-color,opacity] hover:border-border-strong',
        'has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring has-[a:focus-visible]:ring-offset-2 has-[a:focus-visible]:ring-offset-background',
        isDraggable && 'cursor-grab',
        isDragging && 'opacity-40',
      )}
      draggable={isDraggable}
      gap={CardGap.SM}
      isSelected={isSelected}
      onDragEnd={onDragEnd}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', item.id);
        onDragStart(item.id);
      }}
      padding={CardPadding.SM}
      variant={CardVariant.RAISED}
    >
      {item.release?.firstTagColor ? (
        <span
          aria-hidden="true"
          className="absolute inset-y-2 left-1 w-0.5 rounded-full"
          style={{ backgroundColor: item.release.firstTagColor }}
        />
      ) : null}
      <PublishingPostHoverPreview isBeside post={post} release={item.release}>
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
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
            {/* Without a pointer there is no preview to read the text in. */}
            {previewLine ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground [@media(hover:hover)]:hidden">
                {previewLine}
              </p>
            ) : null}
          </div>
          {item.media ? (
            <PublishingContentThumbnail media={item.media} size="sm" />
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
      <div className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1">
        {hasPublishingChannel(item) ? (
          <PublishingContentChannels
            accounts={item.accounts}
            channels={channels}
            issues={channels.length > 1 ? issues : undefined}
            size="sm"
          />
        ) : (
          <InlineMessage as="span" role="none" size="xs" tone="muted">
            {translate('noChannel')}
          </InlineMessage>
        )}
        {column === 'attention' ? null : <CardTime item={item} />}
        <PublishingContentBoardStatus column={column} item={item} />
        <CardOutcome item={item} />
        {uncheckedNames.size > 0 ? (
          <Badge
            variant={
              unchecked.some(({ state }) => state === 'invalid')
                ? 'destructive'
                : 'warning'
            }
          >
            {translate('channelIssue', {
              channels: [...uncheckedNames].join(', '),
            })}
          </Badge>
        ) : null}
        {item.format ? (
          <Badge variant="outline">
            {formatPublishingContentFormat(item.format)}
          </Badge>
        ) : null}
        <div
          className={cn(
            'ml-auto flex items-center gap-1',
            '[@media(hover:hover)]:absolute [@media(hover:hover)]:-top-3 [@media(hover:hover)]:right-2 [@media(hover:hover)]:rounded-md [@media(hover:hover)]:bg-popover [@media(hover:hover)]:px-1 [@media(hover:hover)]:shadow-dropdown',
            hoverRevealClassName({ isOpen: isSelected }),
            '[@media(hover:hover)]:has-[[data-state=open]]:opacity-100',
            isDragging && 'invisible',
          )}
        >
          {isMovable ? (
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
