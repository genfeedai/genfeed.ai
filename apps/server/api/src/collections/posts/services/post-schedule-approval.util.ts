import type { ScheduledPostWorkflowInput } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { ScheduledPostWorkflowQueueService } from '@api/collections/posts/services/scheduled-post-workflow-queue.service';
import type { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import type { PostLifecycleService } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BadRequestException } from '@nestjs/common';
import {
  describeScheduleRefusal,
  reportScheduleRefusals,
  type ScheduleRefusal,
  scheduleRefusalError,
} from './post-schedule-refusal.util';

const PUBLISHABLE_EXECUTION_STATES = new Set<string>([
  TargetExecutionState.SCHEDULED,
  TargetExecutionState.PUBLISHING,
]);

type ScheduledPublishPost = {
  id: string;
  organizationId: string;
  parentId?: string | null;
  scheduledDate?: Date | string | null;
  targetExecutionState?: string | null;
  userId?: string | null;
};

type ScheduledPublishApprovalContext = {
  actorUserId?: string | null;
  post: ScheduledPublishPost;
  provenanceSurface?: string;
  publishApprovalsService?: Pick<
    PublishApprovalsService,
    'createForCurrentPost'
  >;
};

type ScheduledPublishBatchContext = Omit<
  ScheduledPublishApprovalContext,
  'post'
> & {
  logger: Pick<LoggerService, 'error'>;
  postLifecycleService: Pick<PostLifecycleService, 'transition'>;
  posts: readonly ScheduledPublishPost[];
  scheduledPostWorkflowQueue?: Pick<
    ScheduledPostWorkflowQueueService,
    'enqueue'
  >;
};

export function needsScheduledPublishApproval(
  executionState: string | null | undefined,
): boolean {
  return PUBLISHABLE_EXECUTION_STATES.has(String(executionState ?? ''));
}

export function isScheduledPublishDueNow(
  scheduledDate: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!scheduledDate) {
    return true;
  }
  const resolved = new Date(scheduledDate);
  return (
    !Number.isNaN(resolved.getTime()) && resolved.getTime() <= now.getTime()
  );
}

/**
 * Every SCHEDULED / PUBLISHING write must mint a version-bound approval. This
 * approves posts whose schedule is already committed, so a refused post is
 * paused with the reason: left SCHEDULED without an approval it would look
 * planned and never publish. The other posts keep their approval, and the
 * first refusal is rethrown. Due-now posts are enqueued immediately; future
 * slots wait for the sweep.
 */
export const bindScheduledPublishApprovals = traced(
  'bindScheduledPublishApprovals',
  async (context: ScheduledPublishBatchContext): Promise<void> => {
    const { posts, scheduledPostWorkflowQueue, ...approval } = context;
    const settled = await Promise.allSettled(
      posts.map((post) =>
        prepareScheduledPublishApproval({ ...approval, post }),
      ),
    );
    const refusals: ScheduleRefusal[] = [];
    for (const [index, result] of settled.entries()) {
      if (result.status === 'fulfilled') continue;
      refusals.push({ targetId: posts[index].id, error: result.reason });
      await pauseRefusedPost(context, posts[index], result.reason);
    }
    for (const result of settled) {
      if (result.status === 'fulfilled' && result.value)
        await scheduledPostWorkflowQueue?.enqueue(result.value);
    }
    reportScheduleRefusals(refusals);
  },
);

/** A failed pause is logged: the refusal is the error the caller must see. */
const pauseRefusedPost = traced(
  'pauseRefusedPost',
  async (
    context: ScheduledPublishBatchContext,
    post: ScheduledPublishPost,
    refusal: unknown,
  ): Promise<void> => {
    const reason = `Scheduling was refused: ${describeScheduleRefusal(refusal)}`;
    try {
      await context.postLifecycleService.transition({
        actorId: context.actorUserId,
        error: scheduleRefusalError(refusal),
        notifyFailure: true,
        guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
        nextState: TargetExecutionState.PAUSED,
        organizationId: post.organizationId,
        postId: post.id,
        reason,
      });
    } catch (error: unknown) {
      context.logger.error('Failed to pause a post refused at scheduling', {
        error: getErrorMessage(error),
        organizationId: post.organizationId,
        postId: post.id,
      });
    }
  },
);

/** Persist approval alongside the schedule. Dispatch only after commit. */
export const prepareScheduledPublishApproval = traced(
  'prepareScheduledPublishApproval',
  async (
    context: ScheduledPublishApprovalContext,
    transaction?: Prisma.TransactionClient,
  ): Promise<ScheduledPostWorkflowInput | undefined> => {
    const { post } = context;
    if (post.parentId) {
      return;
    }
    if (!needsScheduledPublishApproval(post.targetExecutionState)) {
      return;
    }
    if (!context.publishApprovalsService) {
      throw new BadRequestException(
        'Scheduling a post requires the publish approval service.',
      );
    }
    const actorUserId = context.actorUserId || post.userId;
    if (!actorUserId) {
      throw new BadRequestException(
        'Scheduling a post requires an actor user id.',
      );
    }
    if (!post.organizationId) {
      throw new BadRequestException(
        'Scheduling a post requires an organization id.',
      );
    }

    const isDueNow = isScheduledPublishDueNow(post.scheduledDate);
    const approval = await context.publishApprovalsService.createForCurrentPost(
      {
        ...(transaction ? { transaction } : {}),
        actorUserId,
        mode: isDueNow ? 'immediate' : 'scheduled',
        organizationId: post.organizationId,
        postId: String(post.id),
        provenance: {
          surface: context.provenanceSurface ?? 'posts-service',
        },
      },
    );

    if (!isDueNow) {
      return;
    }

    return {
      approvalId: approval.id,
      operationId: approval.operationId,
      organizationId: post.organizationId,
      postId: String(post.id),
      source: 'publish_now',
      userId: actorUserId,
      versionPinId: approval.artifactVersionPinId,
    };
  },
);
