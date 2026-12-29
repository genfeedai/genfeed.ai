'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES, ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { cn } from '@helpers/formatting/cn/cn.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import { StatusIcon } from '@ui/issues/StatusIcon';
import SelectionToolbar from '@ui/lists/selection-toolbar/SelectionToolbar';
import { Button } from '@ui/primitives/button';
import { ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  groupPublishingBoardItems,
  isPublishingBoardMovable,
} from '@/features/posts/board/publishing-content-board.helpers';
import PublishingContentBoardCard from '@/features/posts/board/publishing-content-board-card';
import { usePublishingBoardMoves } from '@/features/posts/board/use-publishing-board-moves';
import { sortPublishingContentLibraryItems } from '@/features/posts/library/publishing-content-library.helpers';
import type {
  PublishingBoardColumnId,
  PublishingContentBoardProps,
} from '@/features/posts/props/publishing-content-board.props';
import CalendarRepublishDialog, {
  CALENDAR_REPUBLISH_ACTION,
} from '@/features/posts/shared/calendar-republish-dialog';

/** The shared status whose icon and colour a column wears. */
const COLUMN_STATUS: Record<PublishingBoardColumnId, string> = {
  attention: 'failed',
  cancelled: 'cancelled',
  draft: 'planned',
  other: 'archived',
  published: 'done',
  review: 'in_review',
  scheduled: 'pending',
};

/**
 * The one Posts board, on the Posts page and on a campaign's content page.
 * Its five columns are always there, so an empty one says so in words. On
 * a wide screen each scrolls its own cards; a phone swipes between them.
 */
export default function PublishingContentBoard({
  getTitleHref,
  hasError,
  isLoading,
  isMoveDisabled = false,
  items,
  onReleaseChanged,
  onRetry,
  postsById,
  renderActions,
  sortBySchedule,
}: PublishingContentBoardProps) {
  const translate = useTranslations('pages.posts.board');
  const { href } = useOrgUrl();
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [overColumn, setOverColumn] = useState<PublishingBoardColumnId | null>(
    null,
  );
  const moves = usePublishingBoardMoves({ items, onReleaseChanged });
  const columns = useMemo(() => groupPublishingBoardItems(items), [items]);

  if (hasError && items.length === 0) {
    return (
      <ErrorFallback
        title={translate('loadError')}
        resetErrorBoundary={async () => {
          await onRetry();
        }}
      />
    );
  }

  const isPending = isLoading && items.length === 0;

  return (
    <div className="@container flex flex-col gap-3">
      {hasError ? (
        <ErrorFallback
          compact
          title={translate('loadError')}
          resetErrorBoundary={async () => {
            await onRetry();
          }}
        />
      ) : null}
      <SelectionToolbar
        clearLabel={translate('bulk.clearSelection')}
        count={moves.selectedCount}
        label={translate('bulk.selectedCount', { count: moves.selectedCount })}
        onClear={moves.clearSelection}
      >
        <Button
          isDisabled={moves.isBusy}
          onClick={() => void moves.scheduleSelectedAtNextSlot()}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
        >
          {translate('bulk.scheduleNextSlot')}
        </Button>
        <Button
          isDisabled={moves.isBusy}
          onClick={() => moves.cancelSelected()}
          size={ButtonSize.SM}
          variant={ButtonVariant.DESTRUCTIVE}
        >
          {translate('bulk.cancel')}
        </Button>
      </SelectionToolbar>
      <div className="flex snap-x snap-mandatory items-stretch gap-2 overflow-x-auto @lg:h-[calc(100dvh-12rem)] @lg:min-h-96 @5xl:snap-none">
        {[...columns].map(([column, group]) => {
          const title = translate(`columns.${column}`);
          const limit = limits[column] ?? ITEMS_PER_PAGE;
          const cards =
            column === 'scheduled' && sortBySchedule
              ? sortPublishingContentLibraryItems(group, 'scheduled-earliest')
              : group;
          const isDropTarget = moves.canDropOn(column);
          return (
            <section
              aria-label={title}
              className={cn(
                'flex min-h-80 w-[82%] shrink-0 snap-start flex-col rounded-card bg-muted transition-[background-color,box-shadow] duration-150 @lg:min-h-0 @lg:w-60 @5xl:w-auto @5xl:min-w-48 @5xl:flex-1 @5xl:basis-0',
                isDropTarget && 'ring-1 ring-border-strong ring-inset',
                isDropTarget && overColumn === column && 'bg-accent',
              )}
              key={column}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(event.relatedTarget as Node)
                ) {
                  setOverColumn(null);
                }
              }}
              onDragOver={(event) => {
                if (moves.draggingId) {
                  event.preventDefault();
                  setOverColumn(column);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setOverColumn(null);
                moves.drop(column);
              }}
            >
              <div className="relative flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
                {/* The title says it in the reader's language. */}
                <span aria-hidden="true" className="flex">
                  <StatusIcon status={COLUMN_STATUS[column]} />
                </span>
                <h2 className="truncate text-sm font-medium">{title}</h2>
                {isPending ? null : (
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {cards.length}
                  </span>
                )}
                {column === 'review' ? (
                  <Button
                    asChild
                    className="ml-auto"
                    size={ButtonSize.ICON}
                    tooltip={translate('columns.reviewLink')}
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    <Link
                      aria-label={translate('columns.reviewLink')}
                      href={href(APP_ROUTES.PUBLISHING.APPROVALS)}
                    >
                      <ClipboardCheck aria-hidden="true" className="size-4" />
                    </Link>
                  </Button>
                ) : null}
              </div>
              {/* The room on top is for the actions that float over a card. */}
              <div className="flex -mt-2 min-h-0 flex-1 flex-col gap-1.5 px-1.5 pt-3 pb-1.5 @lg:overflow-y-auto">
                {isPending ? (
                  <SkeletonCard
                    label={translate('loading')}
                    showActions={false}
                    showImage={false}
                  />
                ) : cards.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    {translate(`empty.${column}`)}
                  </p>
                ) : null}
                {cards.slice(0, limit).map((item) => (
                  <PublishingContentBoardCard
                    actions={renderActions(item)}
                    column={column}
                    isDragging={moves.draggingId === item.id}
                    isMovable={
                      !isMoveDisabled && isPublishingBoardMovable(item)
                    }
                    isSelected={moves.selectedIds.has(item.id)}
                    item={item}
                    key={`${item.type}:${item.id}`}
                    onDragEnd={() => {
                      setOverColumn(null);
                      moves.endDrag();
                    }}
                    onDragStart={moves.startDrag}
                    onToggleSelected={moves.toggleSelected}
                    post={postsById.get(item.id)}
                    titleHref={getTitleHref(item)}
                  />
                ))}
                {cards.length > limit ? (
                  <Button
                    className="w-full"
                    onClick={() =>
                      setLimits((current) => ({
                        ...current,
                        [column]: limit + ITEMS_PER_PAGE,
                      }))
                    }
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    {translate('showMore')}
                  </Button>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
      <CalendarRepublishDialog
        isOpen={moves.isRepublishOpen}
        onCancel={moves.cancelRepublish}
        onChooseRepublish={() => void moves.confirmRepublish()}
        pendingAction={
          moves.republishAction === CALENDAR_REPUBLISH_ACTION
            ? CALENDAR_REPUBLISH_ACTION
            : null
        }
      />
    </div>
  );
}
