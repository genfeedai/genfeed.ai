import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import type {
  SchedulerPostGroup,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import { placedAtOrBeforePublish } from '@api/collections/post-groups/services/post-group-release-placement.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import {
  isProviderDraftDelivered,
  releaseRollupTargetState,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type {
  IReleaseTargetSummary,
  IScheduleStatusTransition,
} from '@genfeedai/contracts/interfaces';
import { stripHtmlToPlainText } from '@genfeedai/helpers';
import type { Prisma } from '@genfeedai/prisma';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

const RELEASE_TITLE_MAX_LENGTH = 80;
const UNTITLED_RELEASE = 'Untitled post';

function toPlainTitleText(value?: string | null): string {
  return stripHtmlToPlainText(value)
    .replace(WHITESPACE_RUNS_PATTERN, ' ')
    .trim();
}

/**
 * A release title is operator-facing plain text: the post label, else the
 * start of its content. Post content is stored as editor HTML, so it is
 * flattened first — never persist or project raw markup as a title.
 */
export function deriveReleaseTitle(
  label: string | null | undefined,
  content: string | null | undefined,
): string {
  const labelTitle = toPlainTitleText(label);
  if (labelTitle) {
    return labelTitle;
  }
  const contentTitle = toPlainTitleText(content);
  if (!contentTitle) {
    return UNTITLED_RELEASE;
  }
  return contentTitle.length > RELEASE_TITLE_MAX_LENGTH
    ? `${contentTitle.slice(0, RELEASE_TITLE_MAX_LENGTH - 3).trimEnd()}...`
    : contentTitle;
}

export function toSyntheticReleaseGroup(
  target: SchedulerPostTarget,
  organizationId: string,
): SchedulerPostGroup | null {
  if (
    target.organizationId !== organizationId ||
    !target.userId ||
    target.description === undefined
  ) {
    return null;
  }

  return {
    attachments: [],
    baseContent: target.description,
    brandId: target.brandId,
    createdAt: target.createdAt,
    id: target.id,
    campaignId: target.campaignId,
    idempotencyKey: null,
    isDeleted: target.isDeleted,
    media: [],
    organizationId,
    ownerId: target.userId,
    postingSetId: null,
    publishedAt: target.publishedAt,
    recurrence: null,
    rssFeedItemId: null,
    rssSourceId: null,
    scheduledAt: placedAtOrBeforePublish(
      target.scheduledDate,
      target.publishedAt,
    ),
    status: target.targetExecutionState,
    statusTransitions: [],
    timezone: target.timezone,
    title: deriveReleaseTitle(target.label, target.description),
    updatedAt: target.updatedAt,
  };
}

export function summarizeReleaseTargets(
  targets: readonly SchedulerPostTarget[],
): IReleaseTargetSummary {
  const summary: IReleaseTargetSummary = { total: targets.length };
  for (const target of targets) {
    const state = releaseRollupTargetState(target) as TargetExecutionState;
    summary[state] = (summary[state] ?? 0) + 1;
  }
  return summary;
}

/**
 * A release whose only finished targets are provider drafts has nothing live,
 * whatever time an earlier rollup stamped on it.
 */
export function releasePublishedAt(
  group: SchedulerPostGroup,
  targets: readonly SchedulerPostTarget[],
): Date | null {
  const isHeldAsDraft =
    targets.some(isProviderDraftDelivered) &&
    !targets.some(
      (target) =>
        releaseRollupTargetState(target) === TargetExecutionState.PUBLISHED,
    );
  return isHeldAsDraft ? null : group.publishedAt;
}

/**
 * Refuses a caller outside the Genfeed app any action on a release that holds
 * a YouTube target. Reads drop those targets instead (`toReleaseGroup`).
 */
export function assertTargetsAvailable(
  targets: readonly Pick<SchedulerPostTarget, 'platform'>[],
): void {
  for (const target of targets) {
    assertPlatformAvailable(target.platform);
  }
}

function isTransition(value: unknown): value is IScheduleStatusTransition {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).to === 'string' &&
    typeof (value as Record<string, unknown>).at === 'string'
  );
}

/** The stored status history, without entries that are not transitions. */
export function readReleaseTransitions(
  value: Prisma.JsonValue,
): IScheduleStatusTransition[] {
  const entries: unknown[] = Array.isArray(value) ? value : [];
  return entries.filter(isTransition);
}
