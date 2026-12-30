import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionStatus } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const RUNNING_SCAN_PAGE_SIZE = 100;

export type RunningExecutionRow = {
  createdAt: Date;
  id: string;
  organizationId: string;
  result: unknown;
  workflowId: string;
};

/**
 * Visit every RUNNING execution, oldest first, a page at a time. Paused and
 * stuck runs accumulate, so a single bounded read would never reach the newest.
 */
export const forEachRunningExecution = traced(
  'forEachRunningExecution',
  async (
    prisma: PrismaService,
    visit: (row: RunningExecutionRow) => void,
  ): Promise<void> => {
    let cursor: RunningExecutionRow | undefined;

    do {
      // tenant-scope-ignore: cross-organization scheduled sweep for review-gate timeouts; each gate is resolved with its row's own organizationId
      const rows = (await prisma.workflowExecution.findMany({
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          createdAt: true,
          id: true,
          organizationId: true,
          result: true,
          workflowId: true,
        },
        take: RUNNING_SCAN_PAGE_SIZE,
        where: {
          isDeleted: false,
          // A deleted organization has no tenant to resolve its gates as.
          organization: { isDeleted: false },
          status: WorkflowExecutionStatus.RUNNING,
          // A keyset, not a Prisma cursor: the last row can leave RUNNING
          // between two pages.
          ...(cursor
            ? {
                OR: [
                  { createdAt: { gt: cursor.createdAt } },
                  {
                    AND: [
                      { createdAt: cursor.createdAt },
                      { id: { gt: cursor.id } },
                    ],
                  },
                ],
              }
            : {}),
        },
      })) as RunningExecutionRow[];

      for (const row of rows) {
        visit(row);
      }

      cursor = rows.length === RUNNING_SCAN_PAGE_SIZE ? rows.at(-1) : undefined;
    } while (cursor);
  },
);
