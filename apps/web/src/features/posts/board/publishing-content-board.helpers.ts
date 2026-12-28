import {
  ReleaseStatus,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { isRefusedSchedule } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import {
  isPublishingItemAttention,
  type PublishingContentLibraryItem,
} from '@/features/posts/library/publishing-content-library.helpers';
import type { PublishingBoardColumnId } from '@/features/posts/props/publishing-content-board.props';
import { releaseOutcomeSummary } from '@/features/posts/rail/release-rail-row.helpers';
import {
  hasLivePublishedTarget,
  isPastScheduleInstant,
  isReleaseDraggable,
  isReleaseReschedulable,
  releaseScheduledInstant,
  releaseTargets,
} from '@/features/posts/shared/release-status.helpers';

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

/**
 * Whether the board can change this post at all. The API lists a post without
 * a release as one under the post's own id, and has no release to change there.
 */
export function isPublishingBoardMovable(
  item: PublishingContentLibraryItem,
): boolean {
  return (
    item.release !== undefined &&
    !releaseTargets(item.release).some(({ id }) => id === item.release?.id)
  );
}

type PublishingBoardRefusal =
  | 'dropBlocked'
  | 'dropMissingSchedule'
  | 'dropNeedsDate'
  | 'dropNeedsReview';

/** Why a post cannot be dropped on Scheduled, or `null` when it can. */
export function publishingBoardDropRefusal({
  isAwaitingReview,
  release,
}: PublishingContentLibraryItem): PublishingBoardRefusal | null {
  if (!release || !isReleaseDraggable(release)) {
    return 'dropBlocked';
  }
  const isLive = hasLivePublishedTarget(release);
  // Scheduling approves a post, so one that waits for review never moves.
  if (isAwaitingReview && !isLive) {
    return 'dropNeedsReview';
  }
  const scheduledDate = releaseScheduledInstant(release);
  if (!scheduledDate) {
    return 'dropMissingSchedule';
  }
  // A drop keeps the date. A failed post needs another one to go out again,
  // and a draft whose date has passed would go out at once.
  if (
    release.status === ReleaseStatus.FAILED ||
    (release.status === ReleaseStatus.DRAFT &&
      isPastScheduleInstant(scheduledDate))
  ) {
    return 'dropNeedsDate';
  }
  return null;
}

/** Why a post cannot take its next free slot, or `null` when it can. */
export function publishingBoardSlotRefusal({
  isAwaitingReview,
  release,
}: PublishingContentLibraryItem): PublishingBoardRefusal | null {
  if (!release || !isReleaseReschedulable(release)) {
    return 'dropBlocked';
  }
  return isAwaitingReview ? 'dropNeedsReview' : null;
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

export type PublishingBoardChannelState = 'failed' | 'invalid' | 'warning';

/**
 * The channels of a post that failed or whose settings need a look, by account
 * and by platform, because a card shows accounts only when it knows them.
 */
export function publishingBoardChannelStates(
  item: PublishingContentLibraryItem,
): Map<string, { platform: string; state: PublishingBoardChannelState }> {
  const states = new Map<
    string,
    { platform: string; state: PublishingBoardChannelState }
  >();
  for (const target of releaseTargets(item.release)) {
    const state =
      target.executionState === TargetExecutionState.FAILED
        ? 'failed'
        : target.executionState === TargetExecutionState.PUBLISHED ||
            target.executionState === TargetExecutionState.CANCELLED
          ? null
          : target.validationState === TargetValidationState.INVALID
            ? 'invalid'
            : target.validationState === TargetValidationState.WARNING
              ? 'warning'
              : null;
    if (!state) {
      continue;
    }
    for (const key of [target.credentialId, target.platform]) {
      if (key && states.get(key)?.state !== 'failed') {
        states.set(key, { platform: target.platform, state });
      }
    }
  }
  return states;
}

/**
 * How many channels are live, failed or still to go, once they ended
 * differently. `null` while they all agree: the column says it then.
 */
export function publishingBoardOutcome(item: PublishingContentLibraryItem) {
  if (!item.release) {
    return null;
  }
  const outcome = releaseOutcomeSummary(item.release);
  const { failed, pending, published } = outcome;
  return [failed, pending, published].filter((count) => count > 0).length > 1
    ? outcome
    : null;
}

const TITLE_CUT_PATTERN = /(?:\.{3}|…)$/;
const LEADING_WORD_PATTERN = /^[\p{L}\p{N}'’_-]+/u;
const LEADING_GAP_PATTERN = /^[\s.,:;!?…–—-]+/;

/**
 * The text of a post below its title, for screens without a hover preview.
 * Many titles are the start of the text, so that part is not said twice.
 */
export function publishingBoardPreviewLine({
  summary,
  title,
}: Pick<PublishingContentLibraryItem, 'summary' | 'title'>): string {
  const text = summary?.trim() ?? '';
  const start = title.replace(TITLE_CUT_PATTERN, '').trim();
  if (!start || !text.startsWith(start)) {
    return text;
  }
  const rest = text.slice(start.length);
  const isCutInsideWord = LEADING_WORD_PATTERN.test(rest);
  if (isCutInsideWord && !TITLE_CUT_PATTERN.test(title)) {
    return text;
  }
  return rest
    .replace(LEADING_WORD_PATTERN, '')
    .replace(LEADING_GAP_PATTERN, '');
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
