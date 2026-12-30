import { resolvePublishRetry } from '@api/collections/posts/services/assert-publish-retry';
import {
  assertValidChannelTargetSchedule,
  correctedCategoryForLinkedMedia,
  type SchedulableChannelTargetFields,
  toValidationMediaFromIngredients,
} from '@api/collections/posts/services/channel-target-schedule-validation.util';
import {
  flattenPostIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import { assertPublishIntentAdmission } from '@api/collections/posts/services/post-publishing-payment-admission.util';
import { isScheduledPublishDueNow } from '@api/collections/posts/services/post-schedule-approval.util';
import {
  assertBookableChannelTarget,
  changesBooking,
} from '@api/collections/posts/services/tiktok-booking-check.util';
import { moveChildPosts } from '@api/post-lifecycle/child-posts.util';
import { recordReleasePause } from '@api/post-lifecycle/release-pause.util';
import {
  SERVER_TOKENS,
  type ServerLogger,
  type ServerPrisma,
} from '@api/server.dependencies';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { recordActivityInTransaction } from '@api/services/activity-recording/activity-recording.core';
import type { RecordingCommit } from '@api/services/activity-recording/activity-recording.types';
import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  ActivityKey,
  ActivitySource,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { isManualPostErrorCode } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import type { IChannelTargetError } from '@genfeedai/contracts/interfaces';
import { type Post, Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';

const MAX_SERIALIZABLE_ATTEMPTS = 3;
// Post has no statusTransitions column. The lifecycle child explicitly forbids
// a schema/visibility change, so target history uses the existing tenant-scoped
// Activity audit store in the same transaction as the Post mutation.

export const POST_LIFECYCLE_TRANSITIONS: Readonly<
  Record<TargetExecutionState, ReadonlySet<TargetExecutionState>>
> = {
  // A cancelled target reopens as a draft, so cancelling by mistake is undone on
  // the same row instead of by making a second post.
  [TargetExecutionState.CANCELLED]: new Set([TargetExecutionState.DRAFT]),
  [TargetExecutionState.DRAFT]: new Set([
    TargetExecutionState.CANCELLED,
    TargetExecutionState.FAILED,
    // Compatibility for legacy standalone Posts whose canonical scheduler
    // state was never backfilled from the draft column default.
    TargetExecutionState.PUBLISHING,
    TargetExecutionState.SCHEDULED,
  ]),
  [TargetExecutionState.FAILED]: new Set([
    TargetExecutionState.CANCELLED,
    TargetExecutionState.DRAFT,
    TargetExecutionState.SCHEDULED,
  ]),
  [TargetExecutionState.PAUSED]: new Set([
    TargetExecutionState.CANCELLED,
    TargetExecutionState.DRAFT,
    TargetExecutionState.SCHEDULED,
  ]),
  [TargetExecutionState.PUBLISHED]: new Set(),
  [TargetExecutionState.PUBLISHING]: new Set([
    TargetExecutionState.CANCELLED,
    TargetExecutionState.FAILED,
    TargetExecutionState.PUBLISHED,
    TargetExecutionState.SCHEDULED,
  ]),
  [TargetExecutionState.SCHEDULED]: new Set([
    TargetExecutionState.CANCELLED,
    TargetExecutionState.DRAFT,
    TargetExecutionState.FAILED,
    TargetExecutionState.PAUSED,
    TargetExecutionState.PUBLISHING,
  ]),
  [TargetExecutionState.SKIPPED]: new Set(),
};

/**
 * A FAILED target the person was asked to post by hand (X refused the quote)
 * closes as published or skipped. Every other FAILED target stays terminal
 * until it is retried, so this never opens a path from a real failure.
 */
function isManualPostResolution(
  target: Pick<Post, 'targetError'>,
  from: TargetExecutionState,
  to: TargetExecutionState,
): boolean {
  if (
    from !== TargetExecutionState.FAILED ||
    (to !== TargetExecutionState.PUBLISHED &&
      to !== TargetExecutionState.SKIPPED)
  ) {
    return false;
  }
  const error = target.targetError;
  return (
    error !== null &&
    typeof error === 'object' &&
    !Array.isArray(error) &&
    isManualPostErrorCode(
      typeof error.code === 'string' ? error.code : undefined,
    )
  );
}

export function canTransitionPostLifecycle(
  from: TargetExecutionState,
  to: TargetExecutionState,
): boolean {
  return from === to || POST_LIFECYCLE_TRANSITIONS[from].has(to);
}

function isAllowedTransition(
  target: Pick<Post, 'targetError'>,
  from: TargetExecutionState,
  to: TargetExecutionState,
): boolean {
  return (
    canTransitionPostLifecycle(from, to) ||
    isManualPostResolution(target, from, to)
  );
}

// Unchecked so callers can assign FK scalars (e.g. `reviewVersionPinId`)
// directly instead of nested relation writes.
export type PostLifecycleMutation = Omit<
  Prisma.PostUncheckedUpdateManyInput,
  'organizationId' | 'status' | 'targetExecutionState' | 'visibility'
>;

export interface PostLifecycleTransitionGuard {
  expectedUpdatedAt?: Date;
  expectedWorkflowExecutionId?: string;
  priorExecutionStates?: readonly TargetExecutionState[];
}

export interface PostLifecycleTransitionInput {
  actorId?: string | null;
  error?: IChannelTargetError | null;
  groupId?: string;
  guard?: PostLifecycleTransitionGuard;
  mutation?: PostLifecycleMutation;
  /** Only a system refusal of a committed schedule asks to notify its owner. */
  notifyFailure?: boolean;
  nextState: TargetExecutionState;
  organizationId: string;
  postId: string;
  reason?: string;
  visibility?: PostVisibility;
}

export type PostLifecycleTransitionResult =
  | { kind: 'idempotent'; target: Post; alertCommit?: RecordingCommit }
  | { kind: 'stale' }
  | {
      kind: 'transitioned';
      target: Post;
      transitionId?: string;
      alertCommit?: RecordingCommit;
    };

export type PostLifecycleTransaction = Prisma.TransactionClient;

class PostLifecycleTargetNotFoundException extends HttpException {
  constructor(postId: string) {
    const detail = `Post with identifier '${postId}' not found`;
    super(
      {
        detail,
        source: { parameter: postId },
        title: 'Resource Not Found',
      },
      HttpStatus.NOT_FOUND,
    );
    this.message = detail;
  }
}

@Traced()
@Injectable()
export class PostLifecycleService {
  constructor(
    @Inject(SERVER_TOKENS.prisma)
    private readonly prisma: Pick<
      ServerPrisma,
      '$transaction' | 'activity' | 'post'
    >,
    @Inject(SERVER_TOKENS.logger)
    private readonly logger: ServerLogger,
    @Inject(SERVER_TOKENS.activityRecorder)
    private readonly recorder?: Pick<
      ActivityRecorderService,
      'afterCommit' | 'recordInTransaction'
    >,
  ) {}

  async afterCommit(commit: RecordingCommit): Promise<void> {
    await this.recorder?.afterCommit(commit);
  }

  private async transitionWithAlert(
    transaction: PostLifecycleTransaction,
    input: PostLifecycleTransitionInput,
  ): Promise<PostLifecycleTransitionResult> {
    const result = await this.persistTransition(transaction, input);
    if (
      !input.notifyFailure ||
      !input.error ||
      result.kind === 'stale' ||
      !this.recorder
    )
      return result;
    const alert = await this.recorder.recordInTransaction(
      transaction,
      createPublishFailedActivity(result.target, input.error.message, {
        // A replay cannot transition the same scheduled row twice. Rescheduling
        // produces a new transition even for the same date and failure.
        attemptId:
          result.kind === 'transitioned'
            ? result.transitionId
            : input.error.failedAt,
      }),
    );
    return { ...result, alertCommit: alert.commit };
  }

  async transition(
    input: PostLifecycleTransitionInput,
    transaction?: PostLifecycleTransaction,
  ): Promise<PostLifecycleTransitionResult> {
    if (transaction) {
      return this.transitionWithAlert(transaction, input);
    }

    for (let attempt = 1; attempt <= MAX_SERIALIZABLE_ATTEMPTS; attempt++) {
      try {
        const result = await this.prisma.$transaction(
          (tx) => this.transitionWithAlert(tx, input),
          { isolationLevel: 'Serializable' },
        );
        if (result.kind !== 'stale' && result.alertCommit)
          await this.afterCommit(result.alertCommit);
        return result;
      } catch (error: unknown) {
        if (
          !this.isSerializationFailure(error) ||
          attempt === MAX_SERIALIZABLE_ATTEMPTS
        ) {
          throw error;
        }
        this.logger.warn('Retrying concurrent Post lifecycle transition', {
          attempt,
          organizationId: input.organizationId,
          postId: input.postId,
          requestedState: input.nextState,
        });
      }
    }

    throw new ConflictException('Post lifecycle transition did not converge.');
  }

  private guardMismatch(
    input: PostLifecycleTransitionInput,
    target: Post,
    currentState: TargetExecutionState,
  ): string | undefined {
    if (
      input.guard?.expectedUpdatedAt &&
      target.updatedAt.getTime() !== input.guard.expectedUpdatedAt.getTime()
    ) {
      return 'updated_at_mismatch';
    }
    if (
      input.guard?.expectedWorkflowExecutionId &&
      target.workflowExecutionId !== input.guard.expectedWorkflowExecutionId
    ) {
      return 'workflow_execution_mismatch';
    }

    // A replay of an automatic pause must not claim a member's own pause.
    if (
      (input.notifyFailure || currentState !== input.nextState) &&
      input.guard?.priorExecutionStates?.length &&
      !input.guard.priorExecutionStates.includes(currentState)
    )
      return 'prior_state_mismatch';
    return undefined;
  }

  private async persistTransition(
    transaction: PostLifecycleTransaction,
    requestedInput: PostLifecycleTransitionInput,
  ): Promise<PostLifecycleTransitionResult> {
    let input = requestedInput;
    const target = await transaction.post.findFirst({
      where: scopedWhere(input.organizationId, {
        ...(input.groupId ? { groupId: input.groupId } : {}),
        id: input.postId,
      }),
    });
    if (!target) {
      const tombstone =
        input.nextState === TargetExecutionState.CANCELLED
          ? await transaction.post.findFirst({
              where: {
                ...(input.groupId ? { groupId: input.groupId } : {}),
                id: input.postId,
                isDeleted: true,
                organizationId: input.organizationId,
                targetExecutionState: TargetExecutionState.CANCELLED,
              },
            })
          : null;
      if (tombstone) {
        return { kind: 'idempotent', target: tombstone };
      }
      this.logger.warn('Denied unavailable Post lifecycle transition', {
        organizationId: input.organizationId,
        postId: input.postId,
        requestedState: input.nextState,
      });
      throw new PostLifecycleTargetNotFoundException(input.postId);
    }

    const currentState = this.parseState(target.targetExecutionState);
    const mismatch = this.guardMismatch(input, target, currentState);
    if (mismatch) return this.stale(input, currentState, mismatch);

    input = this.withPublishedAtWrittenOnce(target, input);
    input = await this.applyScheduleValidation(transaction, target, input);
    if (
      input.nextState === TargetExecutionState.SCHEDULED ||
      input.nextState === TargetExecutionState.PUBLISHING
    ) {
      await assertPublishIntentAdmission(transaction, currentState, {
        ...target,
        ...input.mutation,
        targetExecutionState: input.nextState,
      });
    }

    if (currentState === input.nextState) {
      const updated = await this.updateIdempotentTarget(
        transaction,
        target,
        input,
      );
      return updated
        ? { kind: 'idempotent', target: updated }
        : { kind: 'stale' };
    }

    resolvePublishRetry(target, input.nextState);
    if (!isAllowedTransition(target, currentState, input.nextState)) {
      this.logger.warn('Rejected invalid Post lifecycle transition', {
        currentState,
        organizationId: input.organizationId,
        postId: input.postId,
        requestedState: input.nextState,
      });
      throw new ConflictException(
        `Post lifecycle cannot transition from ${currentState} to ${input.nextState}.`,
      );
    }

    const at = new Date();
    const updated = await transaction.post.updateMany({
      data: {
        ...input.mutation,
        ...(input.error !== undefined && {
          targetError: input.error ? this.toJson(input.error) : Prisma.JsonNull,
        }),
        targetExecutionState: input.nextState,
        ...(input.visibility !== undefined && {
          visibility: input.visibility,
        }),
      },
      where: scopedWhere(input.organizationId, {
        ...(input.groupId ? { groupId: input.groupId } : {}),
        id: input.postId,
        targetExecutionState: currentState,
        updatedAt: target.updatedAt,
        ...(input.guard?.expectedWorkflowExecutionId
          ? {
              workflowExecutionId: input.guard.expectedWorkflowExecutionId,
            }
          : {}),
      }),
    });
    if (updated.count !== 1) {
      return this.stale(input, currentState, 'concurrent_mutation');
    }

    // Audit history only: the key raises no alert, so nothing runs after commit.
    const { activity } = await recordActivityInTransaction(transaction, {
      brandId: target.brandId,
      data: {
        actorId: input.actorId ?? null,
        at: at.toISOString(),
        ...(input.error !== undefined ? { error: input.error } : {}),
        from: currentState,
        ...(input.reason ? { reason: input.reason } : {}),
        to: input.nextState,
      },
      entityId: target.id,
      entityModel: 'post',
      key: ActivityKey.POST_LIFECYCLE_TRANSITION,
      organizationId: input.organizationId,
      source: ActivitySource.POST_LIFECYCLE,
      userId: input.actorId ?? null,
    });

    const persisted = await this.readPersistedTarget(
      transaction,
      target,
      input,
    );
    if (!persisted) {
      throw new PostLifecycleTargetNotFoundException(input.postId);
    }
    // A delivery that is tried again already holds its comments.
    if (currentState !== TargetExecutionState.PUBLISHING)
      await moveChildPosts(transaction, persisted);
    if (input.nextState === TargetExecutionState.PAUSED)
      await recordReleasePause(transaction, persisted, input);
    return {
      kind: 'transitioned',
      target: persisted,
      ...(input.error ? { transitionId: activity.id } : {}),
    };
  }

  /**
   * `publishedAt` is the provider's confirmation and is written once: a later
   * sync or status poll never moves it. A row that reaches PUBLISHED with a
   * publication date and no `publishedAt` takes the date, so a published row
   * is never left without one. A receipt that publishes nothing (a provider
   * draft) carries neither field and stays without.
   */
  private withPublishedAtWrittenOnce(
    target: Post,
    input: PostLifecycleTransitionInput,
  ): PostLifecycleTransitionInput {
    const mutation = input.mutation;
    if (!mutation) return input;
    if (target.publishedAt) {
      if (!('publishedAt' in mutation)) return input;
      return {
        ...input,
        mutation: Object.fromEntries(
          Object.entries(mutation).filter(([key]) => key !== 'publishedAt'),
        ),
      };
    }
    const { publicationDate, publishedAt } = mutation;
    if (
      input.nextState === TargetExecutionState.PUBLISHED &&
      publishedAt === undefined &&
      publicationDate instanceof Date
    ) {
      return {
        ...input,
        mutation: { ...mutation, publishedAt: publicationDate },
      };
    }
    return input;
  }

  private async updateIdempotentTarget(
    transaction: PostLifecycleTransaction,
    target: Post,
    input: PostLifecycleTransitionInput,
  ): Promise<Post | null> {
    const hasMutation =
      input.error !== undefined ||
      input.visibility !== undefined ||
      Boolean(input.mutation && Object.keys(input.mutation).length > 0);
    if (!hasMutation) {
      return target;
    }

    const updated = await transaction.post.updateMany({
      data: {
        ...input.mutation,
        ...(input.error !== undefined && {
          targetError: input.error ? this.toJson(input.error) : Prisma.JsonNull,
        }),
        ...(input.visibility !== undefined && {
          visibility: input.visibility,
        }),
      },
      where: scopedWhere(input.organizationId, {
        ...(input.groupId ? { groupId: input.groupId } : {}),
        id: input.postId,
        targetExecutionState: input.nextState,
        updatedAt: target.updatedAt,
        ...(input.guard?.expectedWorkflowExecutionId
          ? {
              workflowExecutionId: input.guard.expectedWorkflowExecutionId,
            }
          : {}),
      }),
    });
    if (updated.count !== 1) {
      return null;
    }

    const persisted = await this.readPersistedTarget(
      transaction,
      target,
      input,
    );
    if (persisted && input.nextState === TargetExecutionState.SCHEDULED)
      await moveChildPosts(transaction, persisted);
    return persisted;
  }

  private readPersistedTarget(
    transaction: PostLifecycleTransaction,
    target: Post,
    input: PostLifecycleTransitionInput,
  ): Promise<Post | null> {
    const deletion = input.mutation?.isDeleted;
    const isDeleted =
      typeof deletion === 'boolean'
        ? deletion
        : (deletion?.set ?? target.isDeleted);
    // Read only the exact state just committed by the tenant-scoped CAS,
    // including its tombstone when cancellation soft-deletes the target.
    return transaction.post.findFirst({
      where: {
        ...(input.groupId ? { groupId: input.groupId } : {}),
        id: input.postId,
        isDeleted,
        organizationId: input.organizationId,
        targetExecutionState: input.nextState,
      },
    });
  }

  /**
   * Single choke point for #5193: every path that moves — or keeps — a Post
   * at SCHEDULED runs through `transition()`, directly or through a caller
   * that ends up here, so validating the channel contract here instead of at
   * each caller's own boundary is what makes it impossible to bypass. Runs
   * for both a real state change and an idempotent re-apply (editing
   * media/credential/settings on an already-scheduled target), since both
   * reach this point with `nextState === SCHEDULED`.
   *
   * A legacy target whose category misreports its linked media (a release
   * video persisted as TEXT) is corrected in the same write, so publish-time
   * validation and the publisher read the kind scheduling validated.
   */
  private async applyScheduleValidation(
    transaction: PostLifecycleTransaction,
    target: Post,
    input: PostLifecycleTransitionInput,
  ): Promise<PostLifecycleTransitionInput> {
    if (input.nextState !== TargetExecutionState.SCHEDULED) {
      return input;
    }
    const derived = await this.assertScheduleTargetIsValid(
      transaction,
      target,
      input,
    );
    return Object.keys(derived).length > 0
      ? { ...input, mutation: { ...input.mutation, ...derived } }
      : input;
  }

  /**
   * Merge the pending mutation over the persisted row and validate against
   * the channel contract. `PostLifecycleMutation` carries plain scalar
   * overrides (never Prisma's `{ set: ... }` operation envelopes) in every
   * caller this repo has today, so reading string/object fields directly is
   * sufficient. Ingredients aren't part of the mutation (a relation write,
   * not a scalar column), so they're read fresh from the row — which already
   * reflects any connect/set the caller issued earlier in the same
   * transaction.
   */
  private async assertScheduleTargetIsValid(
    transaction: PostLifecycleTransaction,
    target: Post,
    input: PostLifecycleTransitionInput,
  ): Promise<PostLifecycleMutation> {
    const mutation = (input.mutation ?? {}) as Record<string, unknown>;
    const platform = this.mergedString(mutation.platform, target.platform);
    if (!platform) {
      // No channel chosen yet: nothing to validate against. Existing
      // credential/platform-presence checks at the caller's own boundary
      // still gate this before it ever reaches SCHEDULED.
      return {};
    }

    const ingredientLinks = await transaction.post.findFirst({
      select: {
        ingredientLinks: orderedPostIngredientLinks({
          select: { category: true, id: true },
        }),
      },
      where: scopedWhere(input.organizationId, { id: target.id }),
    });
    const ingredientRow = ingredientLinks
      ? flattenPostIngredients(ingredientLinks)
      : null;

    const fields = {
      brandId: target.brandId,
      caption: this.mergedString(mutation.description, target.description),
      category: target.category,
      credentialId: this.mergedString(
        mutation.credentialId,
        target.credentialId,
      ),
      media: toValidationMediaFromIngredients(
        ingredientRow?.ingredients ?? [],
        target.category,
      ),
      platform,
      // Publishing now also goes through SCHEDULED. A provider draft may be
      // made now but not at a later time, so the two are told apart by date.
      publishMode: isScheduledPublishDueNow(
        (mutation.scheduledDate as Date | undefined) ?? target.scheduledDate,
      )
        ? 'publish_now'
        : 'scheduled',
      settings: this.mergedRecord(
        mutation.targetSettings,
        target.targetSettings,
      ),
      visibility: input.visibility ?? target.visibility ?? undefined,
    } satisfies SchedulableChannelTargetFields & { brandId: string | null };
    let booked: PostLifecycleMutation = {};
    if (this.isBooking(target, mutation)) {
      booked = await assertBookableChannelTarget(
        transaction,
        input.organizationId,
        fields,
      );
    } else {
      assertValidChannelTargetSchedule(fields);
    }

    const category = correctedCategoryForLinkedMedia(
      this.mergedString(mutation.category, target.category),
      (ingredientRow?.ingredients ?? []).map(
        (ingredient) => ingredient.category,
      ),
    );
    return { ...booked, ...(category && { category }) };
  }

  /**
   * Whether this puts the post in a slot. A delivery the publisher tries again
   * and a caption or media edit keep the booking the person already has.
   */
  private isBooking(target: Post, mutation: Record<string, unknown>): boolean {
    return (
      target.targetExecutionState !== TargetExecutionState.PUBLISHING &&
      (target.targetExecutionState !== TargetExecutionState.SCHEDULED ||
        changesBooking(mutation))
    );
  }

  private mergedString(value: unknown, fallback: string | null): string | null {
    return typeof value === 'string' ? value : fallback;
  }

  private mergedRecord(
    value: unknown,
    fallback: Prisma.JsonValue,
  ): Record<string, unknown> {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
    return fallback && typeof fallback === 'object' && !Array.isArray(fallback)
      ? (fallback as Record<string, unknown>)
      : {};
  }

  private parseState(value: string): TargetExecutionState {
    const state = Object.values(TargetExecutionState).find(
      (candidate) => candidate === value,
    );
    if (!state) {
      throw new ConflictException(
        `Post lifecycle contains unsupported state '${value}'.`,
      );
    }
    return state;
  }

  private stale(
    input: PostLifecycleTransitionInput,
    currentState: TargetExecutionState,
    reason: string,
  ): PostLifecycleTransitionResult {
    this.logger.warn('Ignored stale Post lifecycle transition', {
      currentState,
      organizationId: input.organizationId,
      postId: input.postId,
      reason,
      requestedState: input.nextState,
    });
    return { kind: 'stale' };
  }

  private isSerializationFailure(error: unknown): boolean {
    return (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2034'
    );
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return value as Prisma.InputJsonValue;
  }
}
