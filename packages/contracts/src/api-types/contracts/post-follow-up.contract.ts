/**
 * Follow-ups that publish after a source post is live: a quote, a repost, a
 * reshare, or a Story promotion.
 *
 * A follow-up is planned together with its source and never names a provider
 * id of its own. The id is read from the source once it has published, so the
 * follow-up cannot depend on an id that does not exist yet.
 */

import { CredentialPlatform, TargetExecutionState } from '../..';
import { isProviderDraftDelivered } from './scheduler.contract';
import { buildXQuoteIntentUrl } from './x-quote-post.contract';

export enum PostFollowUpAction {
  /** X quote post: the source plus the person's own commentary. */
  QUOTE = 'quote',
  /** Native X repost with no commentary. */
  REPOST = 'repost',
  /** LinkedIn reshare with commentary (`reshareContext.parent`). */
  RESHARE = 'reshare',
  /**
   * The source's own media published again as an Instagram Story. The API has
   * no native "share this feed post to Story", so this is a new Story.
   */
  STORY_PROMOTION = 'story_promotion',
}

export enum PostFollowUpStatus {
  /** Planned but not reviewed; nothing is sent. */
  AWAITING_APPROVAL = 'awaiting_approval',
  /** Approved and waiting for the source to publish and the time to come. */
  SCHEDULED = 'scheduled',
  PUBLISHING = 'publishing',
  PUBLISHED = 'published',
  /** Not sent, with a readable reason: the source failed or the time passed. */
  HELD = 'held',
  FAILED = 'failed',
  CANCELLED = 'cancelled',
  /**
   * The API cannot send this follow-up. The person posts it by hand from the
   * prepared copy. It is never published automatically.
   */
  MANUAL_TASK = 'manual_task',
}

export enum PostFollowUpMissedTimePolicy {
  /** Do not send late; hold for the person to decide. */
  HOLD = 'hold',
  /** Send late, but only inside `missedTimeWindowMinutes`. */
  PUBLISH_LATE = 'publish_late',
  /** Drop it when the time has passed. */
  SKIP = 'skip',
}

export enum PostFollowUpSupport {
  SUPPORTED = 'supported',
  UNSUPPORTED = 'unsupported',
  /** The provider may refuse; only a real attempt tells. */
  UNVERIFIED = 'unverified',
}

/** How a follow-up is delivered at its time. */
export type PostFollowUpDelivery = 'api' | 'api_attempt' | 'manual';

export interface PostFollowUpSupportResult {
  support: PostFollowUpSupport;
  delivery: PostFollowUpDelivery;
  /** Plain words shown beside the choice and on a hold. */
  reason: string;
}

/**
 * What the X developer app is entitled to, from evidence: `true` after an API
 * quote published, `false` after X refused one, `null` when neither happened.
 * It is never inferred from the source being the account's own post.
 */
export type XQuoteEntitlement = boolean | null;

export interface PostFollowUpSupportInput {
  action: PostFollowUpAction;
  sourcePlatform: CredentialPlatform | string;
  destinationPlatform: CredentialPlatform | string;
  /** Media items on the source. A Story takes exactly one. */
  sourceMediaCount?: number;
  xQuoteEntitlement?: XQuoteEntitlement;
}

const MANUAL = (reason: string): PostFollowUpSupportResult => ({
  delivery: 'manual',
  reason,
  support: PostFollowUpSupport.UNSUPPORTED,
});

/**
 * Whether an action can be sent through the API for a source and a
 * destination, and how it is delivered when it cannot.
 */
export function resolvePostFollowUpSupport(
  input: PostFollowUpSupportInput,
): PostFollowUpSupportResult {
  const { action, sourcePlatform, destinationPlatform } = input;

  if (sourcePlatform !== destinationPlatform) {
    return MANUAL(
      'A follow-up acts on a post on the same network. Post it by hand to cross networks.',
    );
  }

  switch (action) {
    case PostFollowUpAction.REPOST:
      return destinationPlatform === CredentialPlatform.TWITTER
        ? {
            delivery: 'api',
            reason: 'X reposts the source with no commentary.',
            support: PostFollowUpSupport.SUPPORTED,
          }
        : MANUAL('Repost is built for X only.');
    case PostFollowUpAction.QUOTE: {
      if (destinationPlatform !== CredentialPlatform.TWITTER) {
        return MANUAL('Quote posts are built for X only.');
      }
      if (input.xQuoteEntitlement === true) {
        return {
          delivery: 'api',
          reason: 'An API quote post has published before.',
          support: PostFollowUpSupport.SUPPORTED,
        };
      }
      if (input.xQuoteEntitlement === false) {
        return MANUAL(
          'X refused an API quote post. X documents quote posts as Enterprise-API-only, so this one is posted by hand.',
        );
      }
      return {
        delivery: 'api_attempt',
        reason:
          'X documents quote posts as Enterprise-API-only and no quote has published through the API yet. It is tried at the time, and posted by hand if X refuses.',
        support: PostFollowUpSupport.UNVERIFIED,
      };
    }
    case PostFollowUpAction.RESHARE:
      return destinationPlatform === CredentialPlatform.LINKEDIN
        ? {
            delivery: 'api',
            reason:
              'LinkedIn reshares the source with your commentary. LinkedIn refuses it when the author turned resharing off.',
            support: PostFollowUpSupport.SUPPORTED,
          }
        : MANUAL('Reshare is built for LinkedIn only.');
    case PostFollowUpAction.STORY_PROMOTION: {
      if (destinationPlatform !== CredentialPlatform.INSTAGRAM) {
        return MANUAL('Story promotion is built for Instagram only.');
      }
      if ((input.sourceMediaCount ?? 0) !== 1) {
        return MANUAL(
          'A Story is one image or one video. Pick a source with a single media item.',
        );
      }
      return {
        delivery: 'api',
        reason:
          "Instagram has no native share to Story through the API, so the source's media is published as a new Story.",
        support: PostFollowUpSupport.SUPPORTED,
      };
    }
  }
}

/** Whether the action carries the person's own words. */
export function postFollowUpTakesCommentary(
  action: PostFollowUpAction,
): boolean {
  return (
    action === PostFollowUpAction.QUOTE || action === PostFollowUpAction.RESHARE
  );
}

export interface PostFollowUpTimingInput {
  /** The reviewed time. Wins over a delay. */
  scheduledAt?: Date | null;
  /** Minutes after the source goes live. */
  delayMinutes?: number | null;
}

/** An issue with how a follow-up is described, or `undefined` when it is sound. */
export function validatePostFollowUpPlan(input: {
  action: PostFollowUpAction;
  commentary?: string | null;
  missedTimePolicy?: PostFollowUpMissedTimePolicy | null;
  missedTimeWindowMinutes?: number | null;
  timing: PostFollowUpTimingInput;
}): string | undefined {
  const commentary = input.commentary?.trim() ?? '';
  if (
    input.action === PostFollowUpAction.REPOST ||
    input.action === PostFollowUpAction.STORY_PROMOTION
  ) {
    if (commentary) {
      return input.action === PostFollowUpAction.REPOST
        ? 'A repost carries no commentary. Use a quote to add your words.'
        : 'A Story carries no caption through the API.';
    }
  } else if (!commentary) {
    return 'Add the commentary that goes with it.';
  }
  const { delayMinutes, scheduledAt } = input.timing;
  if (!scheduledAt && (delayMinutes === null || delayMinutes === undefined)) {
    return 'Choose a time or a delay after the source publishes.';
  }
  if (delayMinutes !== null && delayMinutes !== undefined) {
    if (!Number.isInteger(delayMinutes) || delayMinutes < 0) {
      return 'The delay is a whole number of minutes, zero or more.';
    }
  }
  if (
    input.missedTimePolicy === PostFollowUpMissedTimePolicy.PUBLISH_LATE &&
    !(
      Number.isInteger(input.missedTimeWindowMinutes) &&
      (input.missedTimeWindowMinutes ?? 0) > 0
    )
  ) {
    return 'Name how late it may still go out, in minutes.';
  }
  return undefined;
}

/**
 * The time a follow-up is due: the reviewed time when there is one, otherwise
 * the delay counted from when the source went live. `null` while a delay still
 * waits for the source.
 */
export function resolvePostFollowUpDueAt(
  timing: PostFollowUpTimingInput,
  sourcePublishedAt: Date | null | undefined,
): Date | null {
  if (timing.scheduledAt) {
    return timing.scheduledAt;
  }
  if (
    timing.delayMinutes === null ||
    timing.delayMinutes === undefined ||
    !sourcePublishedAt
  ) {
    return null;
  }
  return new Date(sourcePublishedAt.getTime() + timing.delayMinutes * 60_000);
}

export type PostFollowUpTimeDecision =
  | { kind: 'wait' }
  | { kind: 'deliver'; isLate: boolean }
  | { kind: 'hold'; reason: string }
  | { kind: 'skip'; reason: string };

/**
 * What to do with an approved follow-up at `now`, given its due time and the
 * reviewed missed-time policy. A follow-up never goes out late unless the
 * person said how late is acceptable.
 */
export function decidePostFollowUpTime(input: {
  dueAt: Date;
  now: Date;
  missedTimePolicy: PostFollowUpMissedTimePolicy;
  missedTimeWindowMinutes?: number | null;
  /** How long past due still counts as on time: one sweep interval. */
  graceMinutes?: number;
}): PostFollowUpTimeDecision {
  const lateByMs = input.now.getTime() - input.dueAt.getTime();
  if (lateByMs < 0) {
    return { kind: 'wait' };
  }
  const graceMs = (input.graceMinutes ?? 5) * 60_000;
  if (lateByMs <= graceMs) {
    return { isLate: false, kind: 'deliver' };
  }
  switch (input.missedTimePolicy) {
    case PostFollowUpMissedTimePolicy.PUBLISH_LATE: {
      const windowMs = (input.missedTimeWindowMinutes ?? 0) * 60_000;
      return windowMs > 0 && lateByMs <= windowMs
        ? { isLate: true, kind: 'deliver' }
        : {
            kind: 'hold',
            reason:
              'The time passed by more than the late window you allowed, so it was not sent.',
          };
    }
    case PostFollowUpMissedTimePolicy.SKIP:
      return {
        kind: 'skip',
        reason: 'The time passed and the plan says to skip it.',
      };
    default:
      return {
        kind: 'hold',
        reason:
          'The time passed before it could be sent, and the plan says to hold. Reschedule or cancel it.',
      };
  }
}

export interface PostFollowUpApprovalInput {
  sourcePostId: string;
  destinationCredentialId: string;
  action: PostFollowUpAction;
  commentary: string;
  scheduledAt: Date | null;
  delayMinutes: number | null;
  missedTimePolicy: PostFollowUpMissedTimePolicy;
  missedTimeWindowMinutes: number | null;
}

/**
 * What the person approves, as one stable string. The server hashes it. Any
 * change to it makes the stored approval stop matching.
 */
export function buildPostFollowUpApprovalPayload(
  input: PostFollowUpApprovalInput,
): string {
  return JSON.stringify([
    input.sourcePostId,
    input.destinationCredentialId,
    input.action,
    input.commentary.trim(),
    input.scheduledAt ? input.scheduledAt.toISOString() : null,
    input.delayMinutes,
    input.missedTimePolicy,
    input.missedTimePolicy === PostFollowUpMissedTimePolicy.PUBLISH_LATE
      ? input.missedTimeWindowMinutes
      : null,
  ]);
}

/** Error code on a follow-up whose source never obtained a provider id. */
export const POST_FOLLOW_UP_SOURCE_NOT_PUBLISHED_CODE =
  'post_follow_up_source_not_published';

/** Statuses a follow-up can still be edited or cancelled in. */
export const POST_FOLLOW_UP_OPEN_STATUSES: readonly PostFollowUpStatus[] = [
  PostFollowUpStatus.AWAITING_APPROVAL,
  PostFollowUpStatus.SCHEDULED,
  PostFollowUpStatus.HELD,
  PostFollowUpStatus.MANUAL_TASK,
];

export type PostFollowUpSourceState =
  /** Live with a provider id: the follow-up can act on it. */
  | { kind: 'live'; publishedAt: Date | null }
  /** Not published yet, or held by the provider as a draft: the follow-up waits. */
  | { kind: 'pending' }
  /** Never going to publish, or published without an id: the follow-up is held. */
  | { kind: 'dead'; reason: string };

/**
 * Where the source stands for a follow-up. A follow-up acts only on a source
 * that is published and has the provider's id, so a source that failed, was
 * cancelled, was deleted or never obtained an id holds it. A draft the provider
 * holds is not out yet, so the follow-up waits for it.
 */
export function evaluatePostFollowUpSource(source: {
  executionState: TargetExecutionState | string | null | undefined;
  externalId: string | null | undefined;
  isDeleted: boolean;
  publicationDate: Date | null | undefined;
  publishedAt: Date | null | undefined;
}): PostFollowUpSourceState {
  if (source.isDeleted) {
    return { kind: 'dead', reason: 'The source post was deleted.' };
  }
  if (
    isProviderDraftDelivered({
      ...source,
      targetExecutionState: source.executionState,
    })
  ) {
    return { kind: 'pending' };
  }
  switch (source.executionState) {
    case TargetExecutionState.PUBLISHED:
      return source.externalId
        ? {
            kind: 'live',
            publishedAt: source.publishedAt ?? source.publicationDate ?? null,
          }
        : {
            kind: 'dead',
            reason:
              'The source post published without a provider id, so there is nothing to act on.',
          };
    case TargetExecutionState.FAILED:
      return { kind: 'dead', reason: 'The source post failed to publish.' };
    case TargetExecutionState.CANCELLED:
    case TargetExecutionState.SKIPPED:
      return {
        kind: 'dead',
        reason: 'The source post was cancelled and will not publish.',
      };
    default:
      return { kind: 'pending' };
  }
}

/** What a person needs to post a follow-up by hand. It is not sent for them. */
export interface PostFollowUpManualTask {
  /** The words to post, ready to paste. */
  copy: string;
  /** Plain words: what to do and why it is not automatic. */
  instruction: string;
  /** The source post to act on. */
  sourceUrl: string | null;
  /** A link that opens the network's own composer prefilled, when it has one. */
  composeUrl: string | null;
  /** The source's media to reuse, for a Story. */
  mediaCount: number;
}

/**
 * The prepared copy, source link and media for a follow-up the API cannot
 * send. A person posts it from their own session; Genfeed never sends it.
 */
export function buildPostFollowUpManualTask(input: {
  action: PostFollowUpAction;
  commentary: string;
  reason: string;
  sourceExternalId: string;
  sourceMediaCount: number;
  sourcePlatform: CredentialPlatform | string;
  sourceUrl: string | null;
}): PostFollowUpManualTask {
  const isXQuote =
    input.action === PostFollowUpAction.QUOTE &&
    input.sourcePlatform === CredentialPlatform.TWITTER;
  return {
    composeUrl: isXQuote
      ? buildXQuoteIntentUrl(input.commentary, input.sourceExternalId)
      : null,
    copy: input.commentary,
    instruction: `Post this by hand. ${input.reason}`,
    mediaCount: input.sourceMediaCount,
    sourceUrl: input.sourceUrl,
  };
}
