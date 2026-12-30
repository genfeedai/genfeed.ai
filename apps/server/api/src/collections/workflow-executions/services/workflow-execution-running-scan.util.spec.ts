import { forEachRunningExecution } from '@api/collections/workflow-executions/services/workflow-execution-running-scan.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it } from 'vitest';

type Row = { createdAt: Date; id: string; isOrganizationDeleted: boolean };

type Where = {
  OR?: [
    { createdAt: { gt: Date } },
    { AND: [{ createdAt: Date }, { id: { gt: string } }] },
  ];
  organization?: { isDeleted: boolean };
};

/** A table that answers the scan's `where` and `take`, oldest row first. */
function runningExecutions(rows: Row[]): PrismaService {
  return asPrismaService({
    workflowExecution: {
      findMany: async ({ take, where }: { take: number; where: Where }) =>
        rows
          .filter(
            (row) =>
              where.organization?.isDeleted !== false ||
              !row.isOrganizationDeleted,
          )
          .filter((row) => {
            if (!where.OR) return true;
            const [later, tied] = where.OR;
            return (
              row.createdAt > later.createdAt.gt ||
              (row.createdAt.getTime() === tied.AND[0].createdAt.getTime() &&
                row.id > tied.AND[1].id.gt)
            );
          })
          .slice(0, take),
    },
  });
}

describe('forEachRunningExecution', () => {
  it('visits every run of a live organization across pages (#15101)', async () => {
    // Three rows share each timestamp, so a page ends between equal ones.
    const rows = Array.from({ length: 250 }, (_, index) => ({
      createdAt: new Date(Math.floor(index / 3) * 1000),
      id: `execution-${String(index).padStart(3, '0')}`,
      isOrganizationDeleted: index % 10 === 0,
    }));
    const visited: string[] = [];

    await forEachRunningExecution(runningExecutions(rows), ({ id }) =>
      visited.push(id),
    );

    expect(visited).toEqual(
      rows.filter((row) => !row.isOrganizationDeleted).map(({ id }) => id),
    );
  });
});
