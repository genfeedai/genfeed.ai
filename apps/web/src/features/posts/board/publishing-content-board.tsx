'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  CardVariant,
} from '@genfeedai/contracts';
import { APP_ROUTES, ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { SkeletonCard } from '@ui/display/skeleton/skeleton';
import { ErrorFallback } from '@ui/error/ErrorFallback';
import SelectionToolbar from '@ui/lists/selection-toolbar/SelectionToolbar';
import { Button } from '@ui/primitives/button';
import { ClipboardCheck } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { groupPublishingBoardItems } from '@/features/posts/board/publishing-content-board.helpers';
import PublishingContentBoardCard from '@/features/posts/board/publishing-content-board-card';
import { usePublishingBoardMoves } from '@/features/posts/board/use-publishing-board-moves';
import { sortPublishingContentLibraryItems } from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingContentBoardProps } from '@/features/posts/props/publishing-content-board.props';
import CalendarRepublishDialog, {
  CALENDAR_REPUBLISH_ACTION,
} from '@/features/posts/shared/calendar-republish-dialog';

/**
 * The one Posts board, on the Posts page and on a campaign's content page.
 * Its five columns are always there, so an empty one says so in words; a
 * phone swipes between them.
 */
export default function PublishingContentBoard({
  getTitleHref,
  hasError,
  isLoading,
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
          onClick={() => void moves.cancelSelected()}
          size={ButtonSize.SM}
          variant={ButtonVariant.DESTRUCTIVE}
        >
          {translate('bulk.cancel')}
        </Button>
      </SelectionToolbar>
      <div className="flex snap-x snap-mandatory items-stretch gap-3 overflow-x-auto pb-4 @5xl:snap-none">
        {[...columns].map(([column, group]) => {
          const title = translate(`columns.${column}`);
          const limit = limits[column] ?? ITEMS_PER_PAGE;
          const cards =
            column === 'scheduled' && sortBySchedule
              ? sortPublishingContentLibraryItems(group, 'scheduled-earliest')
              : group;
          return (
            <Card
              aria-label={title}
              as="section"
              className="min-h-80 w-[82%] shrink-0 snap-start @lg:w-60 @5xl:w-auto @5xl:min-w-44 @5xl:flex-1 @5xl:basis-0"
              gap={CardGap.SM}
              key={column}
              onDragOver={(event) => {
                if (moves.isDragging) {
                  event.preventDefault();
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                moves.drop(column);
              }}
              padding={CardPadding.SM}
              variant={CardVariant.BORDERED}
            >
              <div className="flex min-h-8 items-center gap-2">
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
                  isSelected={moves.selectedIds.has(item.id)}
                  item={item}
                  key={`${item.type}:${item.id}`}
                  onDragEnd={moves.endDrag}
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
            </Card>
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
