import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';
import {
  SCHEDULED_POST_MISSED_AFTER_SECONDS,
  SCHEDULED_POST_MISSED_MESSAGE,
} from '@workers/services/scheduled-post.constants';
import { readPostString } from '@workers/services/scheduled-post.utils';

/**
 * The time a post came due, when it is long past and no delivery was tried
 * since. A post without a date was asked for right now, so it cannot be missed.
 */
export function readMissedTime(
  post: Pick<
    PostEntity,
    'lastAttemptAt' | 'nextScheduledDate' | 'scheduledDate'
  >,
  now: Date,
): Date | null {
  const due = [post.scheduledDate, post.nextScheduledDate]
    .flatMap((date) => (date ? [new Date(date)] : []))
    .filter((date) => date <= now)
    .sort((a, b) => b.getTime() - a.getTime())[0];
  if (
    !due ||
    now.getTime() - due.getTime() <= SCHEDULED_POST_MISSED_AFTER_SECONDS * 1000
  )
    return null;
  return post.lastAttemptAt && new Date(post.lastAttemptAt) >= due ? null : due;
}

/**
 * Posts whose group never had a release used to be refused without a trace, so
 * some are long overdue. None may go out by itself now: the owner is told and
 * decides whether to send, reschedule or delete it.
 */
export const assertScheduledTimeNotMissed = traced(
  'assertScheduledTimeNotMissed',
  async (
    prisma: Pick<PrismaService, 'postGroup'>,
    post: PostEntity,
    now = new Date(),
  ): Promise<void> => {
    const groupId = readPostString(post, ['groupId']);
    if (!groupId || !readMissedTime(post, now)) return;
    // tenant-scope-ignore: only asks whether any release has this id; a release of another organization is refused when publishing starts.
    const release = await prisma.postGroup.findUnique({
      select: { id: true },
      where: { id: groupId },
    });
    if (!release) throw new Error(SCHEDULED_POST_MISSED_MESSAGE);
  },
);
