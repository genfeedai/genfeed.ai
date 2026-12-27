import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { RecordActivityInput } from '@api/services/activity-recording/activity-recording.types';
import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import { PublishApprovalStatus } from '@genfeedai/contracts';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  SCHEDULED_POST_MISSED_AFTER_SECONDS,
  SCHEDULED_POST_MISSED_CODE,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import { readPostString } from '@workers/services/scheduled-post.utils';

/**
 * Whether a due post is long overdue: too much time passed since it came due
 * and since it was last tried. A retry or a rate limit dates the last try, so
 * a post that is still being worked on is not overdue. A post without a date
 * was asked for right now, so it cannot be overdue.
 */
export function isLongOverdue(
  post: Pick<PostEntity, 'nextScheduledDate' | 'scheduledDate'>,
  lastTriedAt: Date | null | undefined,
  now: Date,
): boolean {
  const due = [post.scheduledDate, post.nextScheduledDate]
    .flatMap((date) => (date ? [new Date(date).getTime()] : []))
    .filter((time) => time <= now.getTime());
  if (due.length === 0) return false;
  const since = Math.max(
    ...due,
    lastTriedAt ? new Date(lastTriedAt).getTime() : 0,
  );
  return now.getTime() - since > SCHEDULED_POST_MISSED_AFTER_SECONDS * 1000;
}

/**
 * Posts whose group never had a release were once refused without a trace and
 * can be long overdue. None may go out by itself now: the owner is told and
 * decides whether to send, reschedule or delete it.
 */
export const isScheduledTimeMissed = traced(
  'isScheduledTimeMissed',
  async (
    prisma: Pick<PrismaService, 'postGroup'>,
    post: PostEntity,
    lastTriedAt: Date | null | undefined = post.lastAttemptAt,
    now = new Date(),
  ): Promise<boolean> => {
    // A published approval never sends again, and its post may be live.
    if (post.publishApproval?.status === PublishApprovalStatus.PUBLISHED)
      return false;
    const groupId = readPostString(post, ['groupId']);
    if (!groupId || !isLongOverdue(post, lastTriedAt, now)) return false;
    // tenant-scope-ignore: only asks whether any release has this id; a release of another organization is refused when publishing starts.
    const release = await prisma.postGroup.findUnique({
      select: { id: true },
      where: { id: groupId },
    });
    return !release;
  },
);

/**
 * What is stored on a post that fails before it reached the provider. An
 * overdue post can stop on something unrelated first, such as an approval an
 * earlier run still holds. Its owner reads that it missed its time.
 */
export const describeTerminalFailure = traced(
  'describeTerminalFailure',
  async (
    prisma: Pick<PrismaService, 'postGroup'>,
    post: PostEntity,
    error: unknown,
  ): Promise<{ code: string; message: string }> =>
    (await isScheduledTimeMissed(prisma, post))
      ? {
          code: SCHEDULED_POST_MISSED_CODE,
          message: SCHEDULED_POST_MISSED_MESSAGE,
        }
      : {
          code: 'publish_validation_failed',
          message: getErrorMessage(error, {
            fallback: () => 'Publish validation failed',
            messageSource: 'error-instance',
          }),
        },
);

/**
 * Tells the owner in the app only: many missed posts can be found at once, and
 * each would otherwise send its own email and push.
 */
export function createScheduledTimeMissedActivity(
  post: PostEntity,
): RecordActivityInput {
  const activity = createPublishFailedActivity(
    post,
    SCHEDULED_POST_MISSED_MESSAGE,
  );
  return { ...activity, alert: { ...activity.alert, channels: ['in_app'] } };
}
