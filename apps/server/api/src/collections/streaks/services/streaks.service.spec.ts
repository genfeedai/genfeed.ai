import { StreaksService } from '@api/collections/streaks/services/streaks.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { expectCloudGuardPasses } from '@api/shared/testing/cloud-guard-assertions';
import type { LoggerService } from '@libs/logger/logger.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';

describe('StreaksService tenant-scoped maintenance', () => {
  const streakRow = {
    createdAt: new Date('2026-09-01T00:00:00Z'),
    data: { currentStreak: 4, streakFreezes: 0 },
    id: 'streak-1',
    isDeleted: false,
    organizationId: 'org-1',
    updatedAt: new Date('2026-09-01T00:00:00Z'),
    userId: 'user-1',
  };
  const streak = {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  };
  const credits = { addOrganizationCreditsWithExpiration: vi.fn() };
  let saved: Record<string, unknown>;
  let service: StreaksService;

  beforeEach(() => {
    vi.clearAllMocks();
    saved = { ...streakRow.data };
    streak.findFirst.mockImplementation(async () => ({
      ...streakRow,
      data: saved,
    }));
    streak.findMany.mockResolvedValue([streakRow]);
    streak.update.mockImplementation(async ({ data }) => {
      saved = data.data;
      return { ...streakRow, data: saved };
    });
    service = new StreaksService(
      { streak } as unknown as PrismaService,
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as LoggerService,
      credits,
    );
  });

  it('discovers maintenance records scoped to the organization', async () => {
    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.discoverMaintenanceRecords({
        organizationId: 'org-1',
        referenceDate: '2026-09-10T00:00:00Z',
      }),
    );

    expect(streak.findMany).toHaveBeenCalledWith({
      where: { isDeleted: false, organizationId: 'org-1' },
    });
    expectCloudGuardPasses('Streak', 'findMany', streak.findMany);
  });

  it('persists a broken streak with an organization-scoped write', async () => {
    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.breakMaintenanceStreak({
        currentStreak: 4,
        isAtRisk: false,
        lastActivityDate: null,
        organizationId: 'org-1',
        referenceDate: '2026-09-10T00:00:00Z',
        shouldBreak: true,
        shouldUseFreeze: false,
        streakFreezes: 0,
        streakId: 'streak-1',
        userId: 'user-1',
      }),
    );

    expect(streak.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'streak-1', isDeleted: false, organizationId: 'org-1' },
      }),
    );
    expectCloudGuardPasses('Streak', 'update', streak.update);
    expect(saved).toMatchObject({
      currentStreak: 0,
      lastBrokenStreak: 4,
      lastBrokenAt: '2026-09-10T00:00:00.000Z',
    });
  });

  it('keeps at-risk status visible in the streak summary', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-09-10T00:30:00Z'));
      saved.lastActivityDate = '2026-09-09T12:00:00Z';
      expect(await service.getStreakSummary('user-1', 'org-1')).toMatchObject({
        currentStreak: 4,
        status: 'at_risk',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses an automatic freeze to cover the missed day', async () => {
    saved.streakFreezes = 1;
    const evaluation = service.evaluateMaintenanceRecord({
      ...streakRow.data,
      organizationId: 'org-1',
      userId: 'user-1',
      streakId: 'streak-1',
      streakFreezes: 1,
      lastActivityDate: '2026-09-08T00:00:00Z',
      referenceDate: '2026-09-10T00:30:00Z',
    });
    expect(evaluation).toMatchObject({
      shouldUseFreeze: true,
      shouldBreak: false,
    });
    await service.applyMaintenanceFreeze(evaluation);
    expect(saved).toMatchObject({
      currentStreak: 4,
      streakFreezes: 0,
      lastActivityDate: '2026-09-09T00:00:00.000Z',
      lastFreezeUsedAt: '2026-09-10T00:00:00.000Z',
    });
  });

  it('unlocks a freeze at seven days and lets the user spend it', async () => {
    saved = {
      currentStreak: 6,
      milestones: [3],
      lastActivityDate: '2026-09-06T00:00:00Z',
    };
    const result = await service.checkAndUpdate(
      'user-1',
      'org-1',
      new Date('2026-09-07T10:00:00Z'),
    );
    expect(result).toMatchObject({
      newMilestones: [7],
      streak: { currentStreak: 7, streakFreezes: 1 },
    });
    expect(await service.useFreeze('user-1', 'org-1')).toMatchObject({
      currentStreak: 7,
      streakFreezes: 0,
      lastFreezeUsedAt: expect.any(Date),
    });
  });

  it('persists the 30-day badge and grants its credits', async () => {
    saved = {
      currentStreak: 29,
      milestones: [3, 7],
      lastActivityDate: '2026-09-29T00:00:00Z',
    };
    const result = await service.checkAndUpdate(
      'user-1',
      'org-1',
      new Date('2026-09-30T10:00:00Z'),
    );
    expect(result.newMilestones).toEqual([30]);
    expect(await service.getStreakSummary('user-1', 'org-1')).toMatchObject({
      currentStreak: 30,
      badgeMilestones: [30],
    });
    expect(credits.addOrganizationCreditsWithExpiration).toHaveBeenCalledWith(
      'org-1',
      50,
      'streak-milestone-30',
      'Reward for 30-day content streak',
      expect.any(Date),
    );
  });
});
