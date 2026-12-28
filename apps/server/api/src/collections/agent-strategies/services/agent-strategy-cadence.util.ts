import {
  buildArtifactContentDigest,
  projectPostArtifactMaterial,
  readArtifactRecord,
} from '@api/agent-artifacts/agent-artifact-material.util';
import type { AgentStrategyOpportunityDocument } from '@api/collections/agent-strategies/schemas/agent-strategy-opportunity.schema';
import type {
  CadenceDraftGenerator,
  FinalizeOpportunityInput,
} from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import type { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import type { PostsService } from '@api/collections/posts/services/posts.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  PersistedReviewDecision,
  Platform,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  MAX_AGENT_VIDEOS_PER_DAY,
  resolveAgentPostsPerDay,
} from '@genfeedai/contracts/constants';
import type { AgentStrategyCadenceStatus } from '@genfeedai/contracts/interfaces';
import { toPrismaJson } from '@genfeedai/prisma';
import { DateTime } from 'luxon';

export type StrategyCadenceConfiguration = {
  postsPerWeek?: number;
  publishingCeilingPerWeek?: number;
  readyDraftReserve?: number;
  videosPerDay?: number;
};

export type StrategyCadencePolicy = {
  separate: boolean;
  target: number;
  ceiling: number;
  reserve: number;
};

export class CadenceGenerationUnavailableError extends Error {}

/** Default X cadence: two posts a day once autopilot runs the strategy. */
const DEFAULT_X_POSTS_PER_WEEK = 14;

/**
 * Weekly target for a strategy without a separate cadence policy. An explicit
 * `postsPerWeek` always wins, including 0. Otherwise a strategy that targets X,
 * or names no platform (X is the default platform), posts twice a day.
 */
export function resolveEffectivePostsPerWeek(config: {
  platforms?: readonly string[];
  postsPerWeek?: number | null;
}): number {
  if (typeof config.postsPerWeek === 'number') return config.postsPerWeek;
  const platforms = config.platforms ?? [];
  return platforms.length === 0 || platforms.includes(Platform.TWITTER)
    ? DEFAULT_X_POSTS_PER_WEEK
    : 0;
}

/** Videos the daily plan asks for; 0 when the strategy has no daily plan. */
export function resolveVideosPerDay(
  config: Pick<StrategyCadenceConfiguration, 'videosPerDay'>,
): number {
  const videosPerDay = config.videosPerDay ?? 0;
  if (
    !Number.isInteger(videosPerDay) ||
    videosPerDay < 0 ||
    videosPerDay > MAX_AGENT_VIDEOS_PER_DAY
  )
    throw new RangeError(
      `Videos per day must be a whole number from 0 to ${MAX_AGENT_VIDEOS_PER_DAY}.`,
    );
  return videosPerDay;
}

export function resolveCadencePolicy(
  config: StrategyCadenceConfiguration,
): StrategyCadencePolicy {
  const videosPerDay = resolveVideosPerDay(config);
  const separate =
    videosPerDay > 0 ||
    config.publishingCeilingPerWeek !== undefined ||
    config.readyDraftReserve !== undefined;
  const target =
    videosPerDay > 0 ? videosPerDay * 7 : (config.postsPerWeek ?? 0);
  const configuredCeiling = config.publishingCeilingPerWeek ?? target;
  // A ceiling saved for the weekly cadence must not block a larger video plan.
  const ceiling =
    videosPerDay > 0 ? Math.max(target, configuredCeiling) : configuredCeiling;
  const reserve = config.readyDraftReserve ?? 0;
  if (
    separate &&
    (!Number.isInteger(target) ||
      target < 1 ||
      target > 100 ||
      !Number.isInteger(ceiling) ||
      ceiling < target ||
      ceiling > 1000 ||
      !Number.isInteger(reserve) ||
      reserve < 0 ||
      reserve > 100)
  )
    throw new RangeError(
      'Cadence requires a weekly target of 1–100, a ceiling from the target to 1000, and a draft reserve of 0–100.',
    );
  return { separate, target, ceiling, reserve };
}

/**
 * The most posts an agent may make. The week is `postsPerWeek`; the day is its
 * even share, so 7 a week is 1 a day. Null when the agent has no weekly number,
 * or a separate cadence whose publishing ceiling already limits it.
 */
export function resolveAgentPostLimits(
  config: StrategyCadenceConfiguration,
): { perDay: number; perWeek: number } | null {
  if (typeof config.postsPerWeek !== 'number') return null;
  if (resolveCadencePolicy(config).separate) return null;
  return {
    perDay: resolveAgentPostsPerDay(config.postsPerWeek),
    perWeek: config.postsPerWeek,
  };
}

export function getCadenceWeek(
  timezone: string,
  date = new Date(),
): { start: Date; end: Date } {
  const local = DateTime.fromJSDate(date, { zone: timezone || 'UTC' });
  if (!local.isValid)
    throw new RangeError(
      'A valid cadence timezone and scheduling date are required.',
    );
  const start = local.startOf('week');
  return {
    start: start.toUTC().toJSDate(),
    end: start.plus({ weeks: 1 }).toUTC().toJSDate(),
  };
}

/** Midnight today in the strategy's own timezone. */
export function getCadenceDayStart(timezone: string, date = new Date()): Date {
  return DateTime.fromJSDate(date, { zone: timezone || 'UTC' })
    .startOf('day')
    .toUTC()
    .toJSDate();
}

/**
 * Videos the plan may still create now: the rest of today's count, and nothing
 * once a week of videos is waiting for a person to review.
 */
export function getDailyVideoSlots(
  videosPerDay: number,
  counts: { createdToday: number; waitingForReview: number },
): number {
  return Math.max(
    0,
    Math.min(
      videosPerDay - counts.createdToday,
      videosPerDay * 7 - counts.waitingForReview,
    ),
  );
}

export function getCadenceDemand(
  policy: StrategyCadencePolicy,
  counts: Pick<
    AgentStrategyCadenceStatus,
    'week' | 'readyDrafts' | 'pendingDrafts'
  >,
) {
  const publicationSlots = Math.max(0, policy.ceiling - counts.week);
  const postingGap = Math.min(
    publicationSlots,
    Math.max(0, policy.target - counts.week),
  );
  const available = counts.readyDrafts + counts.pendingDrafts;
  const posting = Math.max(0, postingGap - available);
  const reserve = Math.max(
    0,
    policy.reserve - Math.max(0, available - postingGap),
  );
  return { posting, reserve, generation: posting + reserve, publicationSlots };
}

export function cadencePublicationDate(
  row: Readonly<Record<string, unknown>>,
  now = new Date(),
): Date | null {
  if (row.targetExecutionState === TargetExecutionState.PUBLISHING) return now;
  const value = row.publishedAt ?? row.scheduledDate;
  return value instanceof Date
    ? value
    : typeof value === 'string'
      ? new Date(value)
      : null;
}

export function bindCadenceQualityEvaluator(
  opportunities: Pick<AgentStrategyOpportunitiesService, 'updateStatus'>,
  opportunity: AgentStrategyOpportunityDocument,
  organizationId: string,
  evaluate: Awaited<ReturnType<CadenceDraftGenerator>>['evaluateQuality'],
): Awaited<ReturnType<CadenceDraftGenerator>>['evaluateQuality'] {
  if (!evaluate) return undefined;
  return async (content, platform) => {
    const result = await evaluate(content, platform);
    opportunity.estimatedCreditCost += result.creditsUsed;
    await opportunities.updateStatus(
      opportunity.id,
      organizationId,
      'generating',
      { estimatedCreditCost: opportunity.estimatedCreditCost },
    );
    return result;
  };
}

// Inbox linkage and this receipt are bookkeeping, not evaluated content.
// Keep all other canonical material, including generation settings and media.
export function buildReadyDraftReceipt(
  draft: Readonly<Record<string, unknown>>,
): string {
  const settings = readArtifactRecord(draft.targetSettings);
  const generation = readArtifactRecord(settings.generation);
  const metadata = { ...readArtifactRecord(generation.metadata) };
  for (const key of [
    'cadenceQualityReceipt',
    'reviewTurboRunId',
    'reviewItemId',
    'reviewPostId',
  ])
    delete metadata[key];
  return buildArtifactContentDigest(
    projectPostArtifactMaterial({
      ...draft,
      targetSettings: { ...settings, generation: { ...generation, metadata } },
    }),
  );
}

export function isReadyCadenceDraft(
  draft: Readonly<Record<string, unknown>>,
): boolean {
  if (
    draft.isDeleted ||
    draft.parentId ||
    draft.scheduledDate ||
    draft.targetExecutionState !== TargetExecutionState.DRAFT ||
    draft.reviewDecision === PersistedReviewDecision.REJECTED ||
    draft.reviewDecision === PersistedReviewDecision.REQUEST_CHANGES
  )
    return false;
  const metadata = readArtifactRecord(
    readArtifactRecord(readArtifactRecord(draft.targetSettings).generation)
      .metadata,
  );
  return (
    typeof metadata.cadenceQualityReceipt === 'string' &&
    metadata.cadenceQualityReceipt === buildReadyDraftReceipt(draft)
  );
}

export async function recordReadyDraftReceipt(
  posts: Pick<PostsService, 'findOne' | 'patch'>,
  input: Pick<
    FinalizeOpportunityInput,
    'draft' | 'organizationId' | 'evaluatedReceipt'
  >,
): Promise<void> {
  const { organizationId, evaluatedReceipt } = input;
  if (!evaluatedReceipt) return;
  const id = input.draft.id;
  const current = await posts.findOne(scopedWhere(organizationId, { id }));
  if (!current) return;
  const row = current as unknown as Record<string, unknown>;
  const settings = readArtifactRecord(row.targetSettings);
  const generation = readArtifactRecord(settings.generation);
  await posts.patch(id, {
    targetSettings: toPrismaJson({
      ...settings,
      generation: {
        ...generation,
        metadata: {
          ...readArtifactRecord(generation.metadata),
          cadenceQualityReceipt: evaluatedReceipt,
        },
      },
    }),
  });
}

export function buildEvaluatedDraftReceipt(
  draft: Readonly<Record<string, unknown>>,
  metadata: Readonly<Record<string, unknown>>,
): string {
  const settings = readArtifactRecord(draft.targetSettings);
  const generation = readArtifactRecord(settings.generation);
  return buildReadyDraftReceipt({
    ...draft,
    targetSettings: { ...settings, generation: { ...generation, metadata } },
  });
}
