import { scopedWhere } from '@api/tenancy/scoped-where';
import { TargetExecutionState } from '@genfeedai/contracts';
import { postExecutionStateReadFilter } from '@genfeedai/contracts/api-types/contracts';
import { Prisma } from '@genfeedai/prisma';
import type { PrismaService } from '@libs/prisma/prisma.service';
import { traced } from '@libs/tracing/traced';

/**
 * A parent that fails also fails its thread children (`parent_failed`), and
 * only SCHEDULED children are delivered after the parent publishes. Put those
 * replies back once the parent is scheduled again, whichever way it got there,
 * or the thread posts without them.
 *
 * Only a reply that failed with its parent qualifies: one that was published,
 * cancelled, deleted, or failed on its own keeps its state and its error, so
 * a reply that may have reached the provider is never sent again.
 */
export const rearmChildrenFailedWithParent = traced(
  'rearmChildrenFailedWithParent',
  async (
    prisma: Pick<PrismaService, 'post'>,
    parentId: string,
    organizationId: string,
  ): Promise<void> => {
    await prisma.post.updateMany({
      data: {
        targetError: Prisma.JsonNull,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      },
      where: scopedWhere(organizationId, {
        externalId: null,
        isDeleted: false,
        parent: {
          is: scopedWhere(organizationId, {
            isDeleted: false,
            parentId: null,
            ...postExecutionStateReadFilter([
              TargetExecutionState.SCHEDULED,
              TargetExecutionState.PUBLISHING,
            ]),
          }),
        },
        parentId,
        targetError: { equals: 'parent_failed', path: ['code'] },
        targetExecutionState: TargetExecutionState.FAILED,
      }),
    });
  },
);
