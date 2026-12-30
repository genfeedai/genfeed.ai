import { StreaksService } from '@api/collections/streaks/services/streaks.service';
import type { SystemWorkflowActionExecutor } from '@api/collections/workflows/system-workflow-runner.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { CronStreaksService } from '@workers/crons/streaks/cron.streaks.service';
import {
  buildStreakOrganizationWorkflowDefinition,
  buildStreakRecordWorkflowDefinition,
  buildStreakSweepWorkflowDefinition,
  STREAK_MAINTENANCE_ACTION_IDS,
} from '@workers/crons/streaks/streak-maintenance-workflow-definition';
import {
  nextPageNodes,
  runSweepPages,
} from '@workers/crons/sweep-pages.fixture';

describe('streak maintenance workflows', () => {
  it('uses organization and record fan-out', () => {
    expect(
      buildStreakSweepWorkflowDefinition().definition.nodes[1]?.data.config
        .actionId,
    ).toBe('workflow.for-each-tenant');
    expect(
      buildStreakOrganizationWorkflowDefinition().definition.nodes[1]?.data
        .config.actionId,
    ).toBe('workflow.for-each');
  });

  it('ends maintenance at the freeze or break without dispatching cards', () => {
    const { nodes, edges } = buildStreakRecordWorkflowDefinition().definition;
    expect(nodes.flatMap((node) => node.data.config.actionId ?? [])).toEqual([
      'streak.record.evaluate',
      'streak.record.apply-freeze',
      'streak.record.break',
    ]);
    expect(
      edges
        .filter((edge) => edge.sourceHandle === 'true')
        .map((edge) => edge.target),
    ).toEqual(['apply-freeze', 'break-streak']);
  });
});

describe('streak maintenance paging (#15101)', () => {
  type Row = {
    deletedOrganization?: boolean;
    id: string;
    organizationId: string;
  };
  type After = { gt: string };

  const pad = (index: number) => String(index).padStart(4, '0');
  const referenceDate = '2026-09-10T00:00:00.000Z';

  function registerActions(rows: Row[]) {
    const streak = {
      findMany: vi.fn(
        async ({
          take,
          where,
        }: {
          take: number;
          where: { id?: After; organizationId: string };
        }) =>
          rows
            .filter(
              (row) =>
                row.organizationId === where.organizationId &&
                (!where.id || row.id > where.id.gt),
            )
            .slice(0, take)
            .map((row) => ({ ...row, data: {}, userId: 'user-1' })),
      ),
      groupBy: vi.fn(
        async ({
          take,
          where,
        }: {
          take: number;
          where: {
            organization?: { isDeleted: boolean };
            organizationId?: After;
          };
        }) => {
          const ids = rows
            .filter((row) => !where.organization || !row.deletedOrganization)
            .map((row) => row.organizationId)
            .filter(
              (id) => !where.organizationId || id > where.organizationId.gt,
            );
          return [...new Set(ids)]
            .sort()
            .slice(0, take)
            .map((organizationId) => ({ organizationId }));
        },
      ),
    };
    const actions = new Map<string, SystemWorkflowActionExecutor>();
    new CronStreaksService(
      new StreaksService(
        asPrismaService({ streak }),
        createMockLogger(),
        {} as never,
      ),
      {
        registerAction: (id: string, executor: SystemWorkflowActionExecutor) =>
          actions.set(id, executor),
        registerWorkflow: vi.fn(),
      } as never,
      {} as never,
    ).onModuleInit();
    return (actionId: string, firstRequest: Record<string, unknown>) =>
      runSweepPages(
        actionId,
        async (request) =>
          actions.get(actionId)?.({ input: { request } } as never),
        firstRequest,
      );
  }

  it('discovers every organization with a live tenant in pages', async () => {
    const rows = Array.from({ length: 1201 }, (_, index) => ({
      id: `streak-${pad(index)}`,
      organizationId: `org-${pad(index)}`,
    }));
    const sweep = registerActions([
      ...rows,
      {
        deletedOrganization: true,
        id: 'streak-gone',
        organizationId: 'org-gone',
      },
    ]);

    const pages = await sweep(
      STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_ORGANIZATIONS,
      { referenceDate },
    );

    expect(pages.map((page) => page.length)).toEqual([500, 500, 201]);
    expect(pages.flat()).toEqual(
      rows.map(({ organizationId }) => ({ organizationId, referenceDate })),
    );
  });

  it("discovers every one of an organization's streaks in pages", async () => {
    const rows = Array.from({ length: 1001 }, (_, index) => ({
      id: `streak-${pad(index)}`,
      organizationId: 'org-1',
    }));
    const sweep = registerActions(rows);

    const pages = await sweep(STREAK_MAINTENANCE_ACTION_IDS.DISCOVER_RECORDS, {
      organizationId: 'org-1',
      referenceDate,
    });

    expect(pages.map((page) => page.length)).toEqual([500, 500, 1]);
    expect(
      pages.flat().map((item) => (item as { streakId: string }).streakId),
    ).toEqual(rows.map(({ id }) => id));
  });

  it('queues each next page and keeps going past a failed item', () => {
    for (const workflow of [
      buildStreakSweepWorkflowDefinition(),
      buildStreakOrganizationWorkflowDefinition(),
    ]) {
      expect(nextPageNodes(workflow)).toEqual([
        expect.objectContaining({
          parameters: expect.objectContaining({
            childWorkflowId: workflow.canonicalId,
            mode: 'scheduled',
          }),
        }),
      ]);
      expect(workflow.definition.nodes[1]?.data.config).toMatchObject({
        parameters: { failureMode: 'collect' },
      });
    }
  });
});
