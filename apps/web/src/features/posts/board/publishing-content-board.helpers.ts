import { TargetExecutionState } from '@genfeedai/contracts';
import { isRefusedSchedule } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import {
  isPublishingItemAttention,
  type PublishingContentLibraryItem,
} from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingBoardColumnId } from '@/features/posts/props/publishing-content-board.props';
import { releaseTargets } from '@/features/posts/shared/release-status.helpers';

const PUBLISHING_BOARD_COLUMNS: readonly PublishingBoardColumnId[] = [
  'attention',
  'draft',
  'review',
  'scheduled',
  'published',
  'cancelled',
  'other',
];

const OPTIONAL_COLUMNS: ReadonlySet<PublishingBoardColumnId> = new Set([
  'cancelled',
  'other',
]);

const COLUMN_BY_STATUS: ReadonlyMap<string, PublishingBoardColumnId> = new Map([
  ['failed', 'attention'],
  ['draft', 'draft'],
  ['proposed', 'draft'],
  ['ready_for_review', 'review'],
  ['approved', 'review'],
  ['scheduled', 'scheduled'],
  ['paused', 'scheduled'],
  ['pending', 'scheduled'],
  ['queued', 'scheduled'],
  ['processing', 'scheduled'],
  ['publishing', 'scheduled'],
  ['published', 'published'],
  ['partially-published', 'published'],
  ['private', 'published'],
  ['unlisted', 'published'],
  ['cancelled', 'cancelled'],
]);

/** The status a column already says, so a card there does not repeat it. */
const OWN_STATUS: Partial<Record<PublishingBoardColumnId, string>> = {
  cancelled: 'cancelled',
  draft: 'draft',
  published: 'published',
  scheduled: 'scheduled',
};

/**
 * A lone post keeps `draft` as its status while its delivery is paused or
 * cancelled, so the delivery state is what says where it is.
 */
export function publishingBoardStatus(
  item: PublishingContentLibraryItem,
): string {
  if (item.status !== 'draft' || item.isProviderDraft) {
    return item.status;
  }
  if (
    item.targetExecutionState === TargetExecutionState.PAUSED ||
    item.targetExecutionState === TargetExecutionState.CANCELLED
  ) {
    return item.targetExecutionState;
  }
  return item.isAwaitingReview ? 'ready_for_review' : item.status;
}

/** Where a post sits on the board. A status nobody mapped goes to `other`. */
export function publishingBoardColumn(
  item: PublishingContentLibraryItem,
): PublishingBoardColumnId {
  if (isPublishingItemAttention(item)) {
    return 'attention';
  }
  if (item.isProviderDraft) {
    return 'draft';
  }
  return COLUMN_BY_STATUS.get(publishingBoardStatus(item)) ?? 'other';
}

/** The status a card has to spell out, or `null` when its column says it. */
export function publishingBoardCardStatus(
  item: PublishingContentLibraryItem,
  column: PublishingBoardColumnId,
): string | null {
  const status = publishingBoardStatus(item);
  return OWN_STATUS[column] === status ? null : status;
}

export function groupPublishingBoardItems(
  items: readonly PublishingContentLibraryItem[],
): Map<PublishingBoardColumnId, PublishingContentLibraryItem[]> {
  const groups = new Map<
    PublishingBoardColumnId,
    PublishingContentLibraryItem[]
  >(PUBLISHING_BOARD_COLUMNS.map((column) => [column, []]));
  for (const item of items) {
    groups.get(publishingBoardColumn(item))?.push(item);
  }
  for (const column of OPTIONAL_COLUMNS) {
    if (groups.get(column)?.length === 0) {
      groups.delete(column);
    }
  }
  return groups;
}

interface PublishingBoardFailure {
  message?: string;
  platform: string;
  recovery: ReturnType<typeof publishRecovery>;
}

/** Why a post needs its owner: the first channel that failed or was refused. */
export function publishingBoardFailure(
  item: PublishingContentLibraryItem,
): PublishingBoardFailure {
  const target = releaseTargets(item.release).find(
    ({ error, executionState }) =>
      executionState === TargetExecutionState.FAILED ||
      isRefusedSchedule(executionState, error),
  );
  const error = target ? target.error : item.targetError;
  return {
    message: error?.message?.trim() || undefined,
    platform: target?.platform ?? item.channel,
    recovery: publishRecovery(error),
  };
}

/** Whether the post names no channel at all, only the generic placeholder. */
export function hasPublishingChannel(
  item: PublishingContentLibraryItem,
): boolean {
  return (
    Boolean(item.accounts?.length) ||
    (item.channels ?? [item.channel]).some((channel) => channel !== 'social')
  );
}
