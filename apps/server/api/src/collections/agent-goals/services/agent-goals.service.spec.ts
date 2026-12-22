import { AgentGoalsService } from '@api/collections/agent-goals/services/agent-goals.service';
import type { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';

const ORGANIZATION_ID = 'org_1';
const GOAL_ID = 'goal_1';

function guard(operation: string, args: unknown): void {
  assertTenantScopedQuery({
    args,
    isCloud: true,
    model: 'AgentGoal',
    operation,
    tenantModelNames: new Set(['AgentGoal']),
  });
}

describe('AgentGoalsService', () => {
  const goalRow = {
    brandId: null as string | null,
    config: { metric: 'views', targetValue: 100 },
    id: GOAL_ID,
    isDeleted: false,
    label: 'Reach',
    organizationId: ORGANIZATION_ID,
  };
  const agentGoal = {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  };
  const analyticsService = {
    getOverview: vi.fn(),
  };
  const loggerService = createMockLogger();
  const service = new AgentGoalsService(
    asPrismaService({ agentGoal }),
    analyticsService as unknown as AnalyticsService,
    loggerService,
  );

  type GoalRow = typeof goalRow;
  type GoalWhere = {
    id?: string;
    isDeleted?: boolean;
    organizationId?: string;
  };
  let storedGoal: GoalRow;

  // Behaves like the table: only the live goal of the queried organization
  // is found or updated.
  function isStoredGoal(where: GoalWhere): boolean {
    return (
      where.id === storedGoal.id &&
      where.organizationId === storedGoal.organizationId &&
      where.isDeleted === false
    );
  }

  beforeEach(() => {
    vi.clearAllMocks();
    storedGoal = { ...goalRow };
    agentGoal.findFirst.mockImplementation(
      async (args: { where: GoalWhere }) => {
        guard('findFirst', args);
        return isStoredGoal(args.where) ? storedGoal : null;
      },
    );
    agentGoal.update.mockImplementation(
      async (args: { data: Partial<GoalRow>; where: GoalWhere }) => {
        guard('update', args);
        if (!isStoredGoal(args.where)) {
          throw new Error('Record to update not found.');
        }
        storedGoal = { ...storedGoal, ...args.data };
        return storedGoal;
      },
    );
    analyticsService.getOverview.mockResolvedValue({
      avgEngagementRate: 0,
      totalPosts: 0,
      totalViews: 40,
    });
  });

  it('refreshes progress and re-reads the goal inside the request organization (CLOUD tenant guard)', async () => {
    const result = await runWithTenantContext(
      { organizationId: ORGANIZATION_ID },
      () => service.refreshProgress(GOAL_ID, ORGANIZATION_ID),
    );

    expect(result).toMatchObject({
      config: { currentValue: 40, progressPercent: 40 },
      id: GOAL_ID,
    });
    expect(agentGoal.findUnique).not.toHaveBeenCalled();
  });

  it('does not return a goal that lives in another organization', async () => {
    storedGoal = { ...goalRow, organizationId: 'org_other' };

    await expect(
      runWithTenantContext({ organizationId: ORGANIZATION_ID }, () =>
        service.refreshProgress(GOAL_ID, ORGANIZATION_ID),
      ),
    ).rejects.toThrow();
    expect(storedGoal.config).toEqual(goalRow.config);
  });

  describe('for a member held to some brands', () => {
    const limited = <T>(work: () => Promise<T>) =>
      runWithBrandLimit(['brand-a'], () =>
        runWithTenantContext({ organizationId: ORGANIZATION_ID }, work),
      );

    it('neither reads nor saves the progress of an organization-wide goal', async () => {
      await expect(
        limited(() => service.refreshProgress(GOAL_ID, ORGANIZATION_ID)),
      ).rejects.toThrow('covers the whole organization');
      await expect(
        limited(() =>
          service.update(GOAL_ID, { targetValue: 10 }, ORGANIZATION_ID),
        ),
      ).rejects.toThrow('covers the whole organization');
      await expect(
        limited(() =>
          service.create(
            { label: 'Reach', metric: 'views', targetValue: 10 },
            ORGANIZATION_ID,
            'user-1',
          ),
        ),
      ).rejects.toThrow('covers the whole organization');
      expect(storedGoal).toEqual(goalRow);
      expect(agentGoal.create).not.toHaveBeenCalled();
    });

    it('lists only goals of a brand', async () => {
      agentGoal.findMany.mockResolvedValue([
        goalRow,
        { ...goalRow, brandId: 'brand-a', id: 'goal_brand' },
      ]);

      await expect(
        limited(() => service.list(ORGANIZATION_ID)),
      ).resolves.toEqual([expect.objectContaining({ id: 'goal_brand' })]);
    });

    it('refreshes a goal of one of their brands', async () => {
      storedGoal = { ...goalRow, brandId: 'brand-a' };

      await expect(
        limited(() => service.refreshProgress(GOAL_ID, ORGANIZATION_ID)),
      ).resolves.toMatchObject({ currentValue: 40 });
    });
  });
});
