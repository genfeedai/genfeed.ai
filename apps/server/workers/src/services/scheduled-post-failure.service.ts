import { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import { isManualPostErrorCode } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import type { IChannelTargetError } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { SentryReportThrottle } from '@libs/logger/sentry-error-reporter';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  createManualPostActivity,
  toManualPostSubject,
} from '@workers/crons/posts/manual-post-activity.util';
import {
  createChannelTargetError,
  createPublishUnverifiedActivity,
  isOwnerActionablePublishCode,
  readPublishCauseCategory,
} from '@workers/crons/posts/post-publish-error.util';
import { SCHEDULED_POST_MISSED_CODE } from '@workers/services/scheduled-post.constants';
import { readPostString } from '@workers/services/scheduled-post.utils';
import { createScheduledTimeMissedActivity } from '@workers/services/scheduled-post-missed.util';
import { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';

const PUBLISH_RETRIES_EXHAUSTED_CODE = 'publish_retries_exhausted';

/**
 * Owner-facing side effects of a terminal delivery failure (#5187):
 * telling the owner a target FAILED, and failing the thread children a
 * failed parent can no longer carry. Split out of
 * `ScheduledPostDeliveryService` so that service stays focused on the
 * publish pipeline itself.
 */
@Injectable()
export class ScheduledPostFailureService {
  private readonly constructorName: string = String(this.constructor.name);
  private readonly sentryThrottle = new SentryReportThrottle();

  constructor(
    private readonly logger: LoggerService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly schedulerPublishStateService: SchedulerPublishStateService,
  ) {}

  /**
   * The target is already FAILED when this runs, so a notification error is
   * logged instead of thrown: rethrowing would reach `handlePublishError`,
   * whose retry path moves the target back to SCHEDULED.
   */
  async notifyPublishFailed(
    post: PostEntity,
    activity: RecordActivityInput,
  ): Promise<void> {
    try {
      await this.activityRecorder.record(activity);
    } catch (error: unknown) {
      this.logger.error(
        `${this.constructorName} failed to record publish failure activity`,
        {
          error: getErrorMessage(error, {
            fallback: () => undefined,
            messageSource: 'error-instance',
          }),
          postId: post.id.toString(),
        },
      );
    }
  }

  /**
   * Tells the owner the provider never confirmed a publish. The activity is
   * keyed on the attempt, so the hourly re-verification that follows finds the
   * alert already recorded and tells the owner nothing new.
   */
  async notifyPublishUnverified(
    post: PostEntity,
    attemptStartedAt: Date,
  ): Promise<void> {
    await this.notifyPublishFailed(
      post,
      createPublishUnverifiedActivity(post, attemptStartedAt),
    );
  }

  /**
   * Tells the owner a target FAILED for good. A refused X quote (an Enterprise
   * API plan feature) asks them to post it by hand; anything else is the
   * generic failure alert.
   */
  async notifyTerminalFailure(
    post: PostEntity,
    errorCode: string,
    errorMessage: string,
  ): Promise<void> {
    const isManualPost = isManualPostErrorCode(errorCode);
    if (errorCode === SCHEDULED_POST_MISSED_CODE) {
      await this.notifyPublishFailed(
        post,
        createScheduledTimeMissedActivity(post),
      );
      return;
    }
    await this.notifyPublishFailed(
      post,
      isManualPost
        ? createManualPostActivity(toManualPostSubject(post), 0)
        : createPublishFailedActivity(post, errorMessage),
    );
    // A publish that ended FAILED is persisted on the post, so nothing rethrows
    // it to Sentry's global handlers: report it once here. Content the owner
    // must fix (validation, a duplicate X post) and a quote X refused (the
    // person posts it by hand) stay out; provider and credential failures are
    // the signal, including an exhausted provider balance.
    if (
      isManualPost ||
      errorCode === 'publish_validation_failed' ||
      isOwnerActionablePublishCode(errorCode)
    ) {
      return;
    }
    // Spent retries say nothing by themselves, so the report names their cause
    // and groups by it. The owner's message can quote the provider; this cannot.
    const cause =
      errorCode === PUBLISH_RETRIES_EXHAUSTED_CODE
        ? readPublishCauseCategory(post)
        : undefined;
    const fingerprint = [
      'scheduled-post-publish-failed',
      errorCode,
      ...(cause ? [cause] : []),
    ];
    if (!this.sentryThrottle.shouldReport(fingerprint, Date.now())) {
      return;
    }
    const reportMessage = cause
      ? `Provider publish retries exhausted (${cause})`
      : errorMessage;
    Sentry.captureException(new Error(reportMessage), {
      extra: {
        organizationId: readPostString(post, ['organizationId']),
        postId: post.id.toString(),
        retryCount: post.retryCount || 0,
      },
      fingerprint,
      level: 'error',
      tags: {
        ...(cause ? { 'publish.cause': cause } : {}),
        'publish.error_code': errorCode,
        'publish.platform': readPostString(post, ['platform']) ?? 'unknown',
      },
    });
  }

  /**
   * Leaves a post that has not started publishing scheduled, with the reason it
   * waits. False when another run or a person has changed it since.
   */
  async keepScheduled(
    post: PostEntity,
    error: IChannelTargetError,
    lastAttemptAt: Date,
  ): Promise<boolean> {
    return this.schedulerPublishStateService.transitionPost(
      post,
      {
        error,
        executionState: TargetExecutionState.SCHEDULED,
        lastAttemptAt,
      },
      error.message,
      {
        expectedUpdatedAt: post.updatedAt,
        priorExecutionStates: [TargetExecutionState.SCHEDULED],
      },
    );
  }

  /**
   * Moves still-pending thread children to FAILED. The prior-state guard
   * leaves a child the provider already delivered untouched.
   */
  async failChildren(
    post: PostEntity,
    code: string,
    reason: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const children = (post.children || []) as unknown as PostDocument[];

    if (children.length === 0) {
      return;
    }

    this.logger.log(`${url} failing ${children.length} children`, {
      childrenCount: children.length,
      parentPostId: post.id.toString(),
      reason,
    });

    for (const child of children) {
      try {
        await this.schedulerPublishStateService.transitionPost(
          {
            groupId: child.groupId,
            id: child.id,
            organizationId: post.organizationId,
          },
          {
            error: createChannelTargetError(code, reason, false),
            executionState: TargetExecutionState.FAILED,
          },
          reason,
          {
            priorExecutionStates: [
              TargetExecutionState.SCHEDULED,
              TargetExecutionState.PUBLISHING,
            ],
          },
        );
      } catch (error: unknown) {
        this.logger.error(`${url} failed to mark child as failed`, {
          childPostId: child.id.toString(),
          error: getErrorMessage(error, {
            fallback: () => undefined,
            messageSource: 'error-instance',
          }),
          parentPostId: post.id.toString(),
        });
      }
    }
  }
}
