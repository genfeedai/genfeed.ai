import { scopedWhere } from '@api/index';
import type { TurboRunItemFull } from '@api/services/turbo-run/turbo-run.types';
import {
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

/**
 * A draft that comes due while its reviewer decides still goes out at once.
 * Must stay well under the hour after which the publisher gives up on a post.
 */
const DUE_WHILE_DECIDING_MS = 5 * 60 * 1000;

/**
 * Settles when the drafts about to be approved go out. An approval schedules
 * its post, and the publisher fails a post whose time passed long ago, so a
 * late draft is only approved together with a new date.
 */
export const settleApprovalSchedule = traced(
  'settleApprovalSchedule',
  async (input: {
    itemIdSet: ReadonlySet<string>;
    orgId: string;
    scheduledDate?: string;
    transaction: Prisma.TransactionClient;
    turboRunItems: TurboRunItemFull[];
  }): Promise<void> => {
    const { itemIdSet, orgId, scheduledDate, transaction } = input;
    const earliest = Date.now() - DUE_WHILE_DECIDING_MS;
    const isLate = (date: Date | string) => new Date(date).getTime() < earliest;
    const items = input.turboRunItems.filter(
      (item) =>
        itemIdSet.has(item.id) &&
        item.status === TurboRunItemStatus.COMPLETED &&
        item.reviewDecision !== ReviewDecision.APPROVED,
    );

    if (scheduledDate) {
      if (isLate(scheduledDate)) {
        throw new BadRequestException('Pick a date that has not passed yet.');
      }
      const postIds = items.flatMap((item) =>
        item.postId ? [item.postId] : [],
      );
      if (postIds.length > 0) {
        await transaction.post.updateMany({
          data: { scheduledDate: new Date(scheduledDate) },
          where: scopedWhere(orgId, {
            // The later parts of a thread carry the date of the first one.
            OR: [{ id: { in: postIds } }, { parentId: { in: postIds } }],
            targetExecutionState: TargetExecutionState.DRAFT,
          }),
        });
      }
      const newDate = new Date(scheduledDate).toISOString();
      for (const item of items) item.scheduledDate = newDate;
      return;
    }

    const overduePostIds = items.flatMap((item) =>
      item.postId && item.scheduledDate && isLate(item.scheduledDate)
        ? [item.postId]
        : [],
    );
    if (overduePostIds.length === 0) return;
    // The post may have been given a new date since the draft was written.
    const posts = await transaction.post.findMany({
      select: { id: true, scheduledDate: true },
      where: scopedWhere(orgId, { id: { in: overduePostIds } }),
    });
    const movedPostIds = new Set(
      posts.flatMap((post) =>
        post.scheduledDate && !isLate(post.scheduledDate) ? [post.id] : [],
      ),
    );
    if (overduePostIds.some((postId) => !movedPostIds.has(postId))) {
      throw new BadRequestException(
        'The planned time of this draft has passed. Open it in Approvals to pick a new date.',
      );
    }
  },
);
