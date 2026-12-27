/**
 * Post Scheduler API Contract
 *
 * Type-safe request schemas and inferred types for the scheduler domain:
 * release groups, channel targets, recurrence, and per-platform attachments
 * (comments / threads / signatures). This is the shared request-side contract
 * every surface uses — web app composer, calendar, workers, public API, MCP,
 * and CLI — paired with the serialized response interfaces in
 * `@genfeedai/contracts/interfaces` (`IReleaseGroup`, `IChannelTarget`, ...).
 *
 * Foundation for epic #1123 (Post Scheduler Loop), issue #1124.
 *
 * ---------------------------------------------------------------------------
 * Migration path from the legacy per-post schedule shape
 * ---------------------------------------------------------------------------
 * Today, scheduling lives as flat fields on the `Post` model (scheduledDate,
 * timezone, repeat*, externalId, ...). The scheduler contract promotes those to
 * a durable release-group + channel-target model:
 *
 *   - Each existing scheduled `Post` becomes one channel target under a release
 *     group. Posts sharing a `groupId` collapse into a single release group.
 *   - `Post.description` / `Post.label` seed the release `baseContent` / `title`.
 *   - `Post.repeat*` fields become an embedded {@link RecurrenceInput}.
 *   - `Post.externalId` / `externalShortcode` / `url` become target provider IDs.
 *
 * Create, update, and query accept `targetExecutionState` and `visibility`
 * only. Do not send or read a combined `Post.status` on those paths.
 */

import { z } from 'zod';
import {
  CredentialPlatform,
  formatPlatformLabel,
  PostFrequency,
  PostStatus,
  PostVisibility,
  ReleaseAttachmentKind,
  ReleaseStatus,
  TargetExecutionState,
  TargetValidationState,
} from '../..';
import {
  dateStringSchema,
  daysOfWeekSchema,
  nonEmptyStringSchema,
  nonNegativeIntSchema,
  optionalStringSchema,
  timezoneSchema,
} from '../helpers/common-schemas';
import { publishingProviderReadinessSchema } from './publishing-readiness.contract';

/** Entity identifier accepted by scheduler contracts. */
const idSchema = nonEmptyStringSchema({ max: 255 });

/** Idempotency key bounded to a safe header/column length. */
const idempotencyKeySchema = z.string().min(1).max(255);

/**
 * Provider-specific channel settings. Kept as an open, string-keyed map so the
 * shared contract stays platform-agnostic; channel-capabilities.contract narrows
 * and validates these per platform. `unknown`, never `any`.
 */
export const channelTargetSettingsSchema = z.record(z.string(), z.unknown());

/** Media asset referenced by a release's base content. */
export const releaseMediaReferenceSchema = z.object({
  assetId: idSchema,
  kind: optionalStringSchema,
  order: nonNegativeIntSchema.optional(),
});

/** Recurrence rule for evergreen / repeating releases. */
export const recurrenceInputSchema = z
  .object({
    endDate: dateStringSchema.optional(),
    frequency: z.enum(PostFrequency),
    interval: z.number().int().positive(),
    maxRepeats: z.number().int().positive().optional(),
    weekdays: daysOfWeekSchema.optional(),
  })
  .refine((recurrence) => recurrence.frequency !== PostFrequency.NEVER, {
    message: 'A recurrence frequency must repeat.',
    path: ['frequency'],
  })
  .refine(
    (recurrence) =>
      recurrence.maxRepeats !== undefined || Boolean(recurrence.endDate),
    {
      message: 'A recurrence requires maxRepeats or endDate.',
      path: ['maxRepeats'],
    },
  )
  .refine(
    (recurrence) =>
      recurrence.frequency !== PostFrequency.WEEKLY ||
      Boolean(recurrence.weekdays?.length),
    {
      message: 'Weekly recurrence requires at least one weekday.',
      path: ['weekdays'],
    },
  )
  .refine(
    (recurrence) =>
      recurrence.frequency !== PostFrequency.WEEKLY ||
      recurrence.weekdays === undefined ||
      new Set(recurrence.weekdays).size === recurrence.weekdays.length,
    {
      message: 'Weekly recurrence weekdays must be unique.',
      path: ['weekdays'],
    },
  )
  .refine(
    (recurrence) =>
      recurrence.frequency === PostFrequency.WEEKLY ||
      recurrence.weekdays === undefined,
    {
      message: 'Weekdays are only valid for weekly recurrence.',
      path: ['weekdays'],
    },
  );

/** First comment / thread segment / signature attached to a release or target. */
export const releaseAttachmentInputSchema = z.object({
  body: z.string().min(1),
  kind: z.nativeEnum(ReleaseAttachmentKind),
  order: nonNegativeIntSchema.optional(),
  /** Platform scope; omit for a release-wide attachment (e.g. global signature). */
  platform: z.nativeEnum(CredentialPlatform).optional(),
});

/** Only automatic scheduling refusals belong in lists of posts needing attention. */
export function isRefusedSchedule(state: unknown, error: unknown): boolean {
  return (
    state === TargetExecutionState.PAUSED &&
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error.code === 'schedule_approval_refused' ||
      error.code === 'media_conversion_failed')
  );
}

/** The schedule a recovery button was rendered for. A retry must not replace a newer one. */
export const scheduleRecoveryFromSchema = z.object({
  state: z.nativeEnum(TargetExecutionState),
  scheduledDate: dateStringSchema.nullable(),
});
export type ScheduleRecoveryFrom = z.infer<typeof scheduleRecoveryFromSchema>;

export const SCHEDULED_POST_MISSED_AFTER_SECONDS = 60 * 60;

type ScheduleTimes = {
  scheduledDate?: Date | string | null;
  nextScheduledDate?: Date | string | null;
  lastAttemptAt?: Date | string | null;
};

/** A repeat that just came due or a recent delivery attempt restarts the worker's grace period. */
export function isScheduleOverdue(post: ScheduleTimes, now: number): boolean {
  const due = [post.scheduledDate, post.nextScheduledDate]
    .flatMap((date) => (date ? [new Date(date).getTime()] : []))
    .filter((time) => time <= now);
  if (!due.length) return false;
  const since = Math.max(
    ...due,
    post.lastAttemptAt ? new Date(post.lastAttemptAt).getTime() : 0,
  );
  return now - since > SCHEDULED_POST_MISSED_AFTER_SECONDS * 1000;
}

export function needsScheduleRecovery(
  post: ScheduleTimes & {
    targetExecutionState?: unknown;
    targetError?: unknown;
  },
  now: number,
): boolean {
  const state = post.targetExecutionState;
  return (
    isRefusedSchedule(state, post.targetError) ||
    (!!post.scheduledDate &&
      (state === TargetExecutionState.FAILED ||
        (state === TargetExecutionState.SCHEDULED &&
          isScheduleOverdue(post, now))))
  );
}

/** Structured provider failure detail recorded against a channel target. */
export const channelTargetErrorSchema = z.object({
  code: z.string().min(1),
  failedAt: dateStringSchema.optional(),
  isRetryable: z.boolean(),
  message: z.string().min(1),
  providerDetail: z.unknown().optional(),
});

const YOUTUBE_AUDIENCE_MISMATCH =
  'YouTube visibility and settings.privacyStatus must match.';

const POST_VISIBILITY_AUDIENCE_RANK: Record<PostVisibility, number> = {
  [PostVisibility.PRIVATE]: 0,
  [PostVisibility.UNLISTED]: 1,
  [PostVisibility.PUBLIC]: 2,
};

/** A PostVisibility value, or undefined when the stored string is not one. */
export function parseKnownPostVisibility(
  value: unknown,
): PostVisibility | undefined {
  const parsed = z.nativeEnum(PostVisibility).safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** private is narrower than unlisted, which is narrower than public. */
export function narrowerPostVisibility(
  left: PostVisibility,
  right: PostVisibility,
): PostVisibility {
  return POST_VISIBILITY_AUDIENCE_RANK[left] <=
    POST_VISIBILITY_AUDIENCE_RANK[right]
    ? left
    : right;
}

/**
 * Audience a YouTube upload will request. Unknown canonical values fail closed
 * to public, then an explicit settings privacy can only narrow that audience.
 */
export function resolveYouTubeUploadVisibility(
  canonical: string | null | undefined,
  settingsPrivacy: unknown,
): PostVisibility {
  const canonicalVisibility = resolvePostVisibility(canonical);
  const settingsVisibility = parseKnownPostVisibility(settingsPrivacy);
  if (!settingsVisibility) {
    return canonicalVisibility;
  }
  return narrowerPostVisibility(canonicalVisibility, settingsVisibility);
}

/** Shown when a YouTube image or carousel post is not set to Public. */
export const YOUTUBE_IMAGE_POST_PUBLIC_ONLY =
  'YouTube image and carousel posts are always public. Set the privacy to Public, or post a video instead.';

/**
 * Whether a YouTube image or carousel post may go out. YouTube publishes these
 * to everyone and takes no privacy value, so an audience that is narrower,
 * missing or unknown must stop the post instead of widening it.
 */
export function isYouTubeImagePostAudiencePublic(
  canonical: string | null | undefined,
  settingsPrivacy: unknown,
): boolean {
  return (
    parseKnownPostVisibility(settingsPrivacy) === PostVisibility.PUBLIC &&
    (canonical == null ||
      parseKnownPostVisibility(canonical) === PostVisibility.PUBLIC)
  );
}

/**
 * Audience the YouTube editor shows. Unknown values stay unset so the control
 * can require a choice instead of inheriting the public upload default.
 */
export function displayedYouTubeAudience(
  canonical: unknown,
  settingsPrivacy: unknown,
): PostVisibility | undefined {
  const canonicalVisibility = parseKnownPostVisibility(canonical);
  const settingsVisibility = parseKnownPostVisibility(settingsPrivacy);
  if (canonicalVisibility && settingsVisibility) {
    return narrowerPostVisibility(canonicalVisibility, settingsVisibility);
  }
  return canonicalVisibility ?? settingsVisibility;
}

type AudienceAlignmentInput = {
  platform?: CredentialPlatform;
  settings?: Record<string, unknown>;
  visibility?: PostVisibility;
};

function providerPrivacy(
  target: AudienceAlignmentInput,
): PostVisibility | undefined {
  if (
    target.platform !== undefined &&
    target.platform !== CredentialPlatform.YOUTUBE
  ) {
    return undefined;
  }
  return parseKnownPostVisibility(target.settings?.privacyStatus);
}

function enforceYouTubeAudienceAgreement(
  target: AudienceAlignmentInput,
  ctx: z.RefinementCtx,
): void {
  const privacy = providerPrivacy(target);
  if (
    privacy !== undefined &&
    target.visibility !== undefined &&
    privacy !== target.visibility
  ) {
    ctx.addIssue({
      code: 'custom',
      message: YOUTUBE_AUDIENCE_MISMATCH,
      path: ['settings', 'privacyStatus'],
    });
  }
}

function alignChannelAudience<T extends AudienceAlignmentInput>(
  target: T,
  options: { defaultVisibility: boolean },
): T {
  const privacy = providerPrivacy(target);
  const visibilityWasSet = target.visibility !== undefined;
  let visibility = target.visibility;
  if (!visibilityWasSet && privacy) {
    visibility = privacy;
  } else if (!visibilityWasSet && options.defaultVisibility) {
    visibility = PostVisibility.PUBLIC;
  }

  const settings =
    target.platform === CredentialPlatform.YOUTUBE &&
    visibilityWasSet &&
    privacy === undefined
      ? { ...target.settings, privacyStatus: target.visibility }
      : target.settings;

  return { ...target, settings, visibility };
}

/** A single channel destination within a create-release request. */
const channelTargetInputObjectSchema = z.object({
  attachments: z.array(releaseAttachmentInputSchema).optional(),
  /** Per-target caption override; omit to inherit the release `baseContent`. */
  caption: z.string().optional(),
  credentialId: idSchema,
  order: nonNegativeIntSchema.optional(),
  platform: z.nativeEnum(CredentialPlatform),
  scheduledDate: dateStringSchema.optional(),
  settings: channelTargetSettingsSchema.optional(),
  timezone: timezoneSchema.optional(),
  visibility: z.nativeEnum(PostVisibility).optional(),
});

export const channelTargetInputSchema = channelTargetInputObjectSchema
  .superRefine(enforceYouTubeAudienceAgreement)
  .transform((target) => {
    const aligned = alignChannelAudience(target, { defaultVisibility: true });
    return {
      ...aligned,
      visibility: aligned.visibility ?? PostVisibility.PUBLIC,
    };
  });

/** Create a release group and its channel targets in one call. */
export const createReleaseGroupSchema = z.object({
  attachments: z.array(releaseAttachmentInputSchema).optional(),
  baseContent: z.string().min(1),
  brandId: idSchema.optional(),
  campaignId: idSchema.optional(),
  /** A saved draft this release replaces; it is retired when the release is created. */
  draftPostId: idSchema.optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
  media: z.array(releaseMediaReferenceSchema).optional(),
  postingSetId: idSchema.optional(),
  recurrence: recurrenceInputSchema.optional(),
  rssFeedItemId: idSchema.optional(),
  rssSourceId: idSchema.optional(),
  scheduledDate: dateStringSchema.optional(),
  status: z.nativeEnum(ReleaseStatus).optional(),
  targets: z.array(channelTargetInputSchema).min(1),
  timezone: timezoneSchema,
  title: z.string().min(1),
});

/**
 * Partial update of a release group's shared fields. Channel targets are
 * mutated through their own update path ({@link updateChannelTargetSchema}).
 */
export const updateReleaseGroupSchema = z.object({
  attachments: z.array(releaseAttachmentInputSchema).optional(),
  baseContent: z.string().min(1).optional(),
  brandId: idSchema.optional(),
  campaignId: idSchema.nullable().optional(),
  media: z.array(releaseMediaReferenceSchema).optional(),
  recurrence: recurrenceInputSchema.nullable().optional(),
  scheduledDate: dateStringSchema.optional(),
  status: z.nativeEnum(ReleaseStatus).optional(),
  timezone: timezoneSchema.optional(),
  title: z.string().min(1).optional(),
});

/** Edit only future occurrences in an existing evergreen series. */
export const updateRecurrenceSeriesSchema = z
  .object({
    recurrence: recurrenceInputSchema.optional(),
    scheduledDate: dateStringSchema.optional(),
    timezone: timezoneSchema.optional(),
  })
  .refine(
    (input) =>
      input.recurrence !== undefined ||
      input.scheduledDate !== undefined ||
      input.timezone !== undefined,
    {
      message:
        'A future-series edit requires recurrence, scheduledDate, or timezone.',
    },
  );

/**
 * Update a single channel target. Shaped for both operator edits (reschedule,
 * settings) and worker execution-state writes (execution/validation state,
 * provider IDs, error, retry accounting) — the "update target state without
 * guessing post semantics" user story from #1124.
 */
const updateChannelTargetObjectSchema = z.object({
  /** The channel's own replies, replaced as a whole; `[]` clears them. */
  attachments: z.array(releaseAttachmentInputSchema).optional(),
  error: channelTargetErrorSchema.nullable().optional(),
  executionState: z.nativeEnum(TargetExecutionState).optional(),
  externalProviderId: optionalStringSchema,
  externalShortcode: optionalStringSchema,
  idempotencyKey: idempotencyKeySchema.optional(),
  lastAttemptAt: dateStringSchema.optional(),
  order: nonNegativeIntSchema.optional(),
  publishedAt: dateStringSchema.optional(),
  readiness: publishingProviderReadinessSchema.nullable().optional(),
  retryCount: nonNegativeIntSchema.optional(),
  scheduledDate: dateStringSchema.optional(),
  settings: channelTargetSettingsSchema.optional(),
  timezone: timezoneSchema.optional(),
  url: optionalStringSchema,
  validationIssues: z.array(z.string()).optional(),
  validationState: z.nativeEnum(TargetValidationState).optional(),
  visibility: z.nativeEnum(PostVisibility).optional(),
});

export const updateChannelTargetSchema = updateChannelTargetObjectSchema
  .superRefine(enforceYouTubeAudienceAgreement)
  .transform(
    (target): z.output<typeof updateChannelTargetObjectSchema> =>
      alignChannelAudience(target, { defaultVisibility: false }),
  );

export type ReleaseMediaReferenceInput = z.infer<
  typeof releaseMediaReferenceSchema
>;
export type RecurrenceInput = z.infer<typeof recurrenceInputSchema>;
export type ReleaseAttachmentInput = z.infer<
  typeof releaseAttachmentInputSchema
>;
export type ChannelTargetErrorInput = z.infer<typeof channelTargetErrorSchema>;
export type ChannelTargetInput = z.infer<typeof channelTargetInputSchema>;
export type CreateReleaseGroupInput = z.infer<typeof createReleaseGroupSchema>;
export type UpdateReleaseGroupInput = z.infer<typeof updateReleaseGroupSchema>;
export type UpdateRecurrenceSeriesInput = z.infer<
  typeof updateRecurrenceSeriesSchema
>;
export type UpdateChannelTargetInput = z.infer<
  typeof updateChannelTargetSchema
>;

/**
 * Whether a release status is terminal (no further automatic transitions).
 */
export function isTerminalReleaseStatus(status: ReleaseStatus): boolean {
  return (
    status === ReleaseStatus.PUBLISHED ||
    status === ReleaseStatus.CANCELLED ||
    status === ReleaseStatus.FAILED ||
    status === ReleaseStatus.PARTIALLY_PUBLISHED
  );
}

/**
 * Whether a channel target's execution state is terminal.
 */
export function isTerminalTargetExecutionState(
  state: TargetExecutionState,
): boolean {
  return (
    state === TargetExecutionState.PUBLISHED ||
    state === TargetExecutionState.CANCELLED ||
    state === TargetExecutionState.FAILED ||
    state === TargetExecutionState.SKIPPED
  );
}

/**
 * Who moves a post between execution states. An `editor` is a person (or an API
 * key) changing the post through the app or the API. The `system` is the
 * publisher, the retry and the automation that run the post.
 */
export type PostExecutionActor = 'editor' | 'system';

const EDITOR_OR_SYSTEM: readonly PostExecutionActor[] = ['editor', 'system'];
const SYSTEM_ONLY: readonly PostExecutionActor[] = ['system'];

/**
 * Every move a post's execution state may make, and who may make it. This is
 * the one table: the update route, `PostsService.patch` and the publish state
 * machine test read it, so a state cannot be reached by one path that another
 * refuses (#11692).
 *
 * `publishing`, `published` and `failed` are the publisher's to set. An edit
 * that did the same would mark content that was never sent as published, pay
 * out the first-post reward and hide a post that still has to go out.
 */
export const POST_EXECUTION_TRANSITIONS: Readonly<
  Record<
    TargetExecutionState,
    Readonly<
      Partial<Record<TargetExecutionState, readonly PostExecutionActor[]>>
    >
  >
> = {
  [TargetExecutionState.DRAFT]: {
    [TargetExecutionState.CANCELLED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.FAILED]: SYSTEM_ONLY,
    [TargetExecutionState.PUBLISHED]: SYSTEM_ONLY,
    [TargetExecutionState.PUBLISHING]: SYSTEM_ONLY,
    [TargetExecutionState.SCHEDULED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.SKIPPED]: SYSTEM_ONLY,
  },
  [TargetExecutionState.SCHEDULED]: {
    [TargetExecutionState.CANCELLED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.DRAFT]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.FAILED]: SYSTEM_ONLY,
    [TargetExecutionState.PAUSED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.PUBLISHED]: SYSTEM_ONLY,
    [TargetExecutionState.PUBLISHING]: SYSTEM_ONLY,
    [TargetExecutionState.SKIPPED]: SYSTEM_ONLY,
  },
  [TargetExecutionState.PAUSED]: {
    [TargetExecutionState.CANCELLED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.DRAFT]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.SCHEDULED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.SKIPPED]: SYSTEM_ONLY,
  },
  [TargetExecutionState.CANCELLED]: {
    [TargetExecutionState.DRAFT]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.SCHEDULED]: EDITOR_OR_SYSTEM,
  },
  [TargetExecutionState.PUBLISHING]: {
    [TargetExecutionState.FAILED]: SYSTEM_ONLY,
    [TargetExecutionState.PUBLISHED]: SYSTEM_ONLY,
  },
  [TargetExecutionState.PUBLISHED]: {},
  [TargetExecutionState.FAILED]: {
    [TargetExecutionState.CANCELLED]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.DRAFT]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.PUBLISHING]: SYSTEM_ONLY,
    [TargetExecutionState.SCHEDULED]: EDITOR_OR_SYSTEM,
  },
  [TargetExecutionState.SKIPPED]: {
    [TargetExecutionState.DRAFT]: EDITOR_OR_SYSTEM,
    [TargetExecutionState.SCHEDULED]: EDITOR_OR_SYSTEM,
  },
};

/**
 * Whether `actor` may move a post from one execution state to another.
 * Staying in the same state is not a move, so saving other fields of a post
 * that sends its current state back is always fine.
 */
export function canTransitionPostExecutionState(
  from: TargetExecutionState,
  to: TargetExecutionState,
  actor: PostExecutionActor,
): boolean {
  if (from === to) {
    return true;
  }
  return POST_EXECUTION_TRANSITIONS[from]?.[to]?.includes(actor) ?? false;
}

/** The states a person or API key may create a post in. */
export function canCreatePostInExecutionState(
  state: TargetExecutionState,
): boolean {
  return (
    state === TargetExecutionState.DRAFT ||
    state === TargetExecutionState.SCHEDULED
  );
}

/** Wording every non-web surface (MCP, agent) uses for a provider draft. */
export function describeProviderDraft(platform?: string | null): string {
  if (platform === CredentialPlatform.TIKTOK) {
    return 'Delivered to TikTok Inbox';
  }
  return `Draft on ${formatPlatformLabel(platform) ?? 'provider'}, not published`;
}

/** The columns that tell a draft held by the provider from a live post. */
export interface ProviderDraftSignal {
  externalId?: string | null;
  publicationDate?: Date | string | null;
  publishedAt?: Date | string | null;
  targetExecutionState?: string | null;
}

/**
 * A delivery the provider holds as a draft (a DEV draft, a TikTok Inbox upload)
 * ends the target as `published`, so nothing delivers it again, but with no
 * publication date and no `publishedAt`: every live publish records one. This is
 * the one definition of "delivered as a draft, not live". A provider may return
 * a link to its draft, so a URL proves nothing. The API serializes it as
 * `isProviderDraft`; the SQL and Prisma filters in the API restate the same rule
 * and are tested against this function.
 */
export function isProviderDraftDelivered(post: ProviderDraftSignal): boolean {
  return (
    post.targetExecutionState === TargetExecutionState.PUBLISHED &&
    Boolean(post.externalId) &&
    !post.publicationDate &&
    !post.publishedAt
  );
}

/**
 * The state a release roll-up counts a target as. A provider draft is not a live
 * post, so a release that only holds one rolls up as `draft`, the creator's to
 * finish on the provider, and never as `published`. The persisted target state
 * is left alone.
 */
export function releaseRollupTargetState<Target extends ProviderDraftSignal>(
  target: Target,
): Target['targetExecutionState'] | TargetExecutionState.DRAFT {
  return isProviderDraftDelivered(target)
    ? TargetExecutionState.DRAFT
    : target.targetExecutionState;
}

/**
 * Derive the release-level status from the execution states of its targets.
 * Encapsulates the aggregate rules so composer, calendar, workers, and API all
 * report the same roll-up:
 *   - no targets                    -> DRAFT
 *   - any still publishing          -> PUBLISHING
 *   - all published                 -> PUBLISHED
 *   - all cancelled/skipped         -> CANCELLED
 *   - all paused                    -> PAUSED
 *   - some published, some not      -> PARTIALLY_PUBLISHED
 *   - all failed/cancelled/skipped  -> FAILED
 *   - otherwise (still queued)      -> SCHEDULED
 *
 * `SKIPPED` is a terminal, benign non-publish — a target intentionally
 * excluded from the run (e.g. a disabled credential), never an error (see the
 * {@link TargetExecutionState} doc and {@link isTerminalTargetExecutionState}).
 * `ReleaseStatus` has no `skipped` value, so at the roll-up level a skipped
 * target behaves like a cancelled one: it did not publish, did not fail, and is
 * done. Folding skipped into cancelled keeps every terminal combination landing
 * on a real terminal status instead of falling through to `SCHEDULED`.
 */
export type ReleaseStatusDerivationDiagnostic = {
  code: 'empty-target-set' | 'invalid-target-state';
  invalidTargetIndexes: number[];
  targetCount: number;
  validTargetCount: number;
};

export type ReleaseStatusProjection = {
  diagnostics: ReleaseStatusDerivationDiagnostic[];
  status: ReleaseStatus;
};

type TargetStateCounts = Record<TargetExecutionState, number>;

type ReleaseStatusAggregationRule = {
  matches: (counts: TargetStateCounts, total: number) => boolean;
  status: ReleaseStatus;
};

const TARGET_EXECUTION_STATES = new Set<string>(
  Object.values(TargetExecutionState),
);

function isTargetExecutionState(value: unknown): value is TargetExecutionState {
  return typeof value === 'string' && TARGET_EXECUTION_STATES.has(value);
}

/**
 * Ordered, exhaustive aggregation table for every valid non-empty target set.
 * The first matching row wins. Published work remains visible as partial unless
 * another target is actively publishing, while queued work remains scheduled.
 */
const RELEASE_STATUS_AGGREGATION_TABLE: readonly ReleaseStatusAggregationRule[] =
  [
    {
      matches: (counts) => counts[TargetExecutionState.PUBLISHING] > 0,
      status: ReleaseStatus.PUBLISHING,
    },
    {
      matches: (counts, total) => counts[TargetExecutionState.DRAFT] === total,
      status: ReleaseStatus.DRAFT,
    },
    {
      matches: (counts, total) =>
        counts[TargetExecutionState.PUBLISHED] === total,
      status: ReleaseStatus.PUBLISHED,
    },
    {
      matches: (counts, total) =>
        counts[TargetExecutionState.CANCELLED] +
          counts[TargetExecutionState.SKIPPED] ===
        total,
      status: ReleaseStatus.CANCELLED,
    },
    {
      matches: (counts, total) => counts[TargetExecutionState.PAUSED] === total,
      status: ReleaseStatus.PAUSED,
    },
    {
      matches: (counts) => counts[TargetExecutionState.PUBLISHED] > 0,
      status: ReleaseStatus.PARTIALLY_PUBLISHED,
    },
    {
      matches: (counts, total) =>
        counts[TargetExecutionState.FAILED] +
          counts[TargetExecutionState.CANCELLED] +
          counts[TargetExecutionState.SKIPPED] ===
        total,
      status: ReleaseStatus.FAILED,
    },
    {
      matches: () => true,
      status: ReleaseStatus.SCHEDULED,
    },
  ];

/**
 * Canonical release projection, including fail-closed diagnostics for callers
 * that need to log malformed persisted data. A malformed non-empty set reports
 * `FAILED`; an empty set remains `DRAFT`. Neither path can claim publication.
 */
export function deriveReleaseStatusProjectionFromTargets(
  targetStates: readonly unknown[],
): ReleaseStatusProjection {
  if (targetStates.length === 0) {
    return {
      diagnostics: [
        {
          code: 'empty-target-set',
          invalidTargetIndexes: [],
          targetCount: 0,
          validTargetCount: 0,
        },
      ],
      status: ReleaseStatus.DRAFT,
    };
  }

  const counts: TargetStateCounts = {
    [TargetExecutionState.CANCELLED]: 0,
    [TargetExecutionState.DRAFT]: 0,
    [TargetExecutionState.FAILED]: 0,
    [TargetExecutionState.PAUSED]: 0,
    [TargetExecutionState.PUBLISHED]: 0,
    [TargetExecutionState.PUBLISHING]: 0,
    [TargetExecutionState.SCHEDULED]: 0,
    [TargetExecutionState.SKIPPED]: 0,
  };
  const invalidTargetIndexes: number[] = [];

  for (const [index, state] of targetStates.entries()) {
    if (!isTargetExecutionState(state)) {
      invalidTargetIndexes.push(index);
      continue;
    }
    counts[state] += 1;
  }

  const validTargetCount = targetStates.length - invalidTargetIndexes.length;
  if (invalidTargetIndexes.length > 0) {
    return {
      diagnostics: [
        {
          code: 'invalid-target-state',
          invalidTargetIndexes,
          targetCount: targetStates.length,
          validTargetCount,
        },
      ],
      status: ReleaseStatus.FAILED,
    };
  }

  const rule = RELEASE_STATUS_AGGREGATION_TABLE.find(({ matches }) =>
    matches(counts, validTargetCount),
  );
  return {
    diagnostics: [],
    status: rule?.status ?? ReleaseStatus.FAILED,
  };
}

export function deriveReleaseStatusFromTargets(
  targetStates: readonly TargetExecutionState[],
): ReleaseStatus {
  return deriveReleaseStatusProjectionFromTargets(targetStates).status;
}

/**
 * Resolve stored visibility. Unknown or unset values fail closed to public
 * instead of leaking provider data.
 */
export function resolvePostVisibility(
  visibility: string | null | undefined,
): PostVisibility {
  const parsed = z.nativeEnum(PostVisibility).safeParse(visibility);
  return parsed.success ? parsed.data : PostVisibility.PUBLIC;
}

/**
 * Compatibility projection for classic Post consumers. Canonical writes never
 * persist this value; #2642 owns retiring the projection after rollout.
 */
export function projectLegacyPostStatus(
  executionState: TargetExecutionState,
  visibility: PostVisibility,
): PostStatus {
  switch (executionState) {
    case TargetExecutionState.DRAFT:
      return PostStatus.DRAFT;
    case TargetExecutionState.PUBLISHING:
      return PostStatus.PROCESSING;
    case TargetExecutionState.PUBLISHED:
      switch (visibility) {
        case PostVisibility.PRIVATE:
          return PostStatus.PRIVATE;
        case PostVisibility.UNLISTED:
          return PostStatus.UNLISTED;
        case PostVisibility.PUBLIC:
          return PostStatus.PUBLIC;
      }
      return PostStatus.PUBLIC;
    case TargetExecutionState.FAILED:
      return PostStatus.FAILED;
    case TargetExecutionState.CANCELLED:
    case TargetExecutionState.PAUSED:
    case TargetExecutionState.SCHEDULED:
    case TargetExecutionState.SKIPPED:
      return PostStatus.SCHEDULED;
  }
}

/**
 * Inverse of {@link projectLegacyPostStatus} for write and list-filter clients
 * that still speak the projected `Post.status` vocabulary.
 */
export function mapPostStatusToCanonicalWrite(
  status: string | PostStatus | undefined,
): {
  targetExecutionState?: TargetExecutionState;
  visibility?: PostVisibility;
} {
  switch (status) {
    case PostStatus.DRAFT:
      return { targetExecutionState: TargetExecutionState.DRAFT };
    case PostStatus.SCHEDULED:
      return { targetExecutionState: TargetExecutionState.SCHEDULED };
    case PostStatus.FAILED:
      return { targetExecutionState: TargetExecutionState.FAILED };
    case PostStatus.PENDING:
    case PostStatus.PROCESSING:
      return { targetExecutionState: TargetExecutionState.PUBLISHING };
    case PostStatus.PUBLIC:
      return {
        targetExecutionState: TargetExecutionState.PUBLISHED,
        visibility: PostVisibility.PUBLIC,
      };
    case PostStatus.PRIVATE:
      return {
        targetExecutionState: TargetExecutionState.PUBLISHED,
        visibility: PostVisibility.PRIVATE,
      };
    case PostStatus.UNLISTED:
      return {
        targetExecutionState: TargetExecutionState.PUBLISHED,
        visibility: PostVisibility.UNLISTED,
      };
    default:
      return {};
  }
}

/**
 * Create-path default when `targetExecutionState` is omitted. A leftover
 * `status` field must not silently schedule — that is rejected at the DTO
 * boundary. An explicit scheduled date is the only omitted-state signal that
 * means "schedule this".
 */
export function resolveDefaultTargetExecutionState(input: {
  scheduledDate?: Date | string | null;
  targetExecutionState?: TargetExecutionState;
}): TargetExecutionState {
  if (input.targetExecutionState) {
    return input.targetExecutionState;
  }

  return input.scheduledDate
    ? TargetExecutionState.SCHEDULED
    : TargetExecutionState.DRAFT;
}

/** Read filter for canonical target execution state. */
/**
 * How far behind its post a scheduled comment may sit.
 *
 * Seven days covers the longest follow-up creators actually schedule and keeps
 * a mistyped delay from parking a comment for a year.
 */
export const MAX_THREAD_DELAY_MINUTES = 7 * 24 * 60;

/**
 * Read a stored or submitted comment delay as whole minutes within bounds.
 * Anything absent, negative or not a number publishes with the parent.
 */
export function normalizeThreadDelayMinutes(
  value: number | null | undefined,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }

  return Math.min(Math.trunc(value), MAX_THREAD_DELAY_MINUTES);
}

export function postExecutionStateReadFilter(
  states: TargetExecutionState | readonly TargetExecutionState[],
): Record<string, unknown> {
  const requested: readonly TargetExecutionState[] =
    typeof states === 'string' ? [states] : states;

  return requested.length === 1
    ? { targetExecutionState: requested[0] }
    : { targetExecutionState: { in: requested } };
}

/** Read filter for the audience visibility axis. */
export function postVisibilityReadFilter(
  visibility: PostVisibility,
): Record<string, unknown> {
  return { visibility };
}
