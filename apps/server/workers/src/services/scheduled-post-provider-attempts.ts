import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import { type PublishResult, scopedWhere } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { createFailedPublishResult } from '@workers/crons/posts/post-publish-error.util';
import { readPostString } from '@workers/services/scheduled-post.utils';
import type { PreparedPostDelivery } from '@workers/services/scheduled-post-delivery.types';
import {
  acceptProviderPublishAttempt,
  claimProviderPublishAttempt,
  inspectProviderPublishAttempt,
  markProviderPublishAttemptUncertain,
  markProviderReceiptPersisted,
  PROVIDER_PUBLISH_LEASE_RENEWAL_MS,
  type ProviderPublishAttempt,
  type ProviderPublishAttemptRef,
  type ProviderPublishAttemptState,
  ProviderPublishInFlightError,
  releaseProviderPublishAttempt,
  renewProviderPublishAttempt,
  reserveProviderPublishAttempt,
} from '@workers/services/scheduled-post-provider-receipt.util';

/** Receipt owner recorded while a terminal failure holds the occurrence. */
const TERMINAL_VALIDATION_EXECUTION_ID = 'terminal-validation';

export type TerminalFailureHold =
  | { kind: 'held'; attempt: ProviderPublishAttemptRef }
  | { kind: 'kept'; result: PublishResult };

/**
 * Provider-attempt lifecycle of a scheduled delivery, on top of the receipt
 * helpers: verification of unconfirmed attempts, the lease around the provider
 * call, and logged settlement writes that never mask the delivery outcome.
 */
export class ScheduledPostProviderAttempts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  /** The occurrence's recorded attempt, without reserving or changing it. */
  inspect(post: PostEntity): Promise<ProviderPublishAttemptState> {
    return inspectProviderPublishAttempt(this.prisma, post);
  }

  /**
   * An already-published claim does not link the post to this run, and the
   * transition that applies a recorded result is guarded by the run id: link
   * it first, while the post still has no provider id.
   */
  async linkRecordedPublish(
    post: PostEntity,
    attempt: Extract<ProviderPublishAttemptState, { kind: 'replay' }>,
    workflowExecutionId: string,
  ): Promise<void> {
    await this.prisma.post.updateMany({
      data: { workflowExecutionId },
      where: scopedWhere(readPostString(post, ['organizationId']) ?? '', {
        externalId: null,
        id: post.id.toString(),
        isDeleted: false,
      }),
    });
    this.logger.warn('Applying a recorded provider publish to its post', {
      externalId: attempt.result.externalId,
      postId: post.id.toString(),
      receiptId: attempt.receiptId,
    });
  }

  reserve(
    post: PostEntity,
    workflowExecutionId: string,
  ): Promise<ProviderPublishAttempt> {
    return reserveProviderPublishAttempt(
      this.prisma,
      post,
      workflowExecutionId,
    );
  }

  /**
   * Hold the occurrence while a terminal failure is written, so no delivery
   * can reserve it and reach the provider in between. An occurrence that is
   * accepted, in flight elsewhere or never confirmed may already be published:
   * it is kept PUBLISHING instead, never failed.
   */
  async holdForTerminalFailure(
    post: PostEntity,
    errorMessage: string,
  ): Promise<TerminalFailureHold> {
    let attempt: ProviderPublishAttempt | ProviderPublishAttemptState;
    try {
      attempt = await this.reserve(post, TERMINAL_VALIDATION_EXECUTION_ID);
    } catch (error: unknown) {
      if (!(error instanceof ProviderPublishInFlightError)) throw error;
      attempt = await inspectProviderPublishAttempt(this.prisma, post);
      if (attempt.kind === 'none' || attempt.kind === 'released') throw error;
    }
    if (attempt.kind === 'publish') return { kind: 'held', attempt };
    this.logger.warn('Kept provider publish attempt for replay', {
      attempt: attempt.kind,
      error: errorMessage,
      postId: post.id,
      receiptId: attempt.receiptId,
    });
    return {
      kind: 'kept',
      result:
        attempt.kind === 'replay'
          ? {
              ...attempt.result,
              executionState: TargetExecutionState.PUBLISHING,
            }
          : {
              ...createFailedPublishResult('', errorMessage),
              executionState: TargetExecutionState.PUBLISHING,
            },
    };
  }

  /**
   * Resolve an earlier attempt whose provider outcome was never confirmed.
   * Publishers that can verify report whether it landed; a confirmed absence
   * takes the attempt over for a retry. A publisher without verification can
   * only retry blind, so it is allowed to while `isBlindRetryAllowed`; once
   * the retry budget is spent the attempt stays unconfirmed and never reaches
   * the provider again, or repeated timeouts would publish duplicates.
   */
  async resolveUnconfirmed(
    post: PostEntity,
    prepared: PreparedPostDelivery,
    attempt: Extract<ProviderPublishAttempt, { kind: 'unconfirmed' }>,
    workflowExecutionId: string,
    url: string,
    isBlindRetryAllowed: boolean,
  ): Promise<ProviderPublishAttempt> {
    const verify = prepared.publisher.verifyPublished?.bind(prepared.publisher);
    if (verify) {
      let found: PublishResult | null;
      try {
        found = await verify(
          {
            ...prepared.context,
            hasThreadChildren: (post.children?.length ?? 0) > 0,
          },
          attempt.attemptStartedAt,
        );
      } catch (error: unknown) {
        this.logger.warn(`${url} provider publish verification unavailable`, {
          error: getErrorMessage(error),
          postId: post.id.toString(),
          receiptId: attempt.receiptId,
        });
        return attempt;
      }
      if (found?.success) {
        this.logger.warn(`${url} verified an unconfirmed provider publish`, {
          externalId: found.externalId,
          postId: post.id.toString(),
          receiptId: attempt.receiptId,
        });
        await acceptProviderPublishAttempt(this.prisma, post, attempt, found);
        return { ...attempt, kind: 'replay', result: found };
      }
    }
    if (!verify && !isBlindRetryAllowed) return attempt;
    const claimed = await claimProviderPublishAttempt(
      this.prisma,
      post,
      attempt,
      workflowExecutionId,
    );
    if (!claimed) return { ...attempt, kind: 'in_flight' };
    this.logger.warn(`${url} retrying an unconfirmed provider publish`, {
      isVerified: Boolean(verify),
      postId: post.id.toString(),
      receiptId: attempt.receiptId,
    });
    return { kind: 'publish', ...claimed };
  }

  /**
   * A holder that stalled past its lease may have been taken over: confirm
   * the attempt is still ours right before the provider call.
   */
  confirmOwnership(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
  ): Promise<boolean> {
    return renewProviderPublishAttempt(this.prisma, post, attempt, true);
  }

  /**
   * Call the provider while renewing the attempt's lease, so no other
   * delivery can take the attempt over while this call may still land.
   */
  async publishUnderLease(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
    url: string,
    publish: () => Promise<PublishResult>,
  ): Promise<PublishResult> {
    const renewal = setInterval(() => {
      renewProviderPublishAttempt(this.prisma, post, attempt, false)
        .then((isOwned) => {
          if (!isOwned) {
            this.logger.error(`${url} provider publish lease lost`, {
              postId: post.id.toString(),
              receiptId: attempt.receiptId,
            });
          }
        })
        .catch((error: unknown) =>
          this.logger.warn(`${url} provider publish lease not renewed`, {
            error: getErrorMessage(error),
            postId: post.id.toString(),
            receiptId: attempt.receiptId,
          }),
        );
    }, PROVIDER_PUBLISH_LEASE_RENEWAL_MS);
    renewal.unref?.();
    try {
      return await publish();
    } finally {
      clearInterval(renewal);
    }
  }

  async accept(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
    result: PublishResult,
    url: string,
  ): Promise<void> {
    // If this write fails the attempt stays unconfirmed, and the next
    // delivery verifies it with the provider before publishing again.
    await acceptProviderPublishAttempt(
      this.prisma,
      post,
      attempt,
      result,
    ).catch((error: unknown) =>
      this.logger.error(`${url} provider publish receipt not recorded`, {
        error: getErrorMessage(error),
        externalId: result.externalId,
        postId: post.id.toString(),
        receiptId: attempt.receiptId,
      }),
    );
  }

  async settle(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
    outcome: 'uncertain' | 'released',
    url: string,
  ): Promise<void> {
    const settle =
      outcome === 'uncertain'
        ? markProviderPublishAttemptUncertain
        : releaseProviderPublishAttempt;
    await settle(this.prisma, post, attempt).catch((error: unknown) =>
      this.logger.error(`${url} provider publish attempt not settled`, {
        error: getErrorMessage(error),
        outcome,
        postId: post.id.toString(),
        receiptId: attempt.receiptId,
      }),
    );
  }

  async markPersisted(
    post: PostEntity,
    attempt: ProviderPublishAttemptRef,
    result: PublishResult,
    url: string,
  ): Promise<void> {
    await markProviderReceiptPersisted(
      this.prisma,
      post,
      attempt,
      result,
    ).catch((error: unknown) =>
      this.logger.warn(`${url} provider receipt persistence not marked`, {
        error: getErrorMessage(error),
        postId: post.id.toString(),
        receiptId: attempt.receiptId,
      }),
    );
  }
}
