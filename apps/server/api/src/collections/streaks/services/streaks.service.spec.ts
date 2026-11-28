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
  const organization = { findFirst: vi.fn() };
  const user = { findFirst: vi.fn() };
  const activityRecorder = { dispatch: vi.fn() };
  let service: StreaksService;

  beforeEach(() => {
    vi.clearAllMocks();
    streak.findFirst.mockResolvedValue(streakRow);
    streak.findMany.mockResolvedValue([streakRow]);
    streak.update.mockResolvedValue(streakRow);
    organization.findFirst.mockResolvedValue({ label: 'Acme' });
    user.findFirst.mockResolvedValue({ handle: 'dana', name: 'Dana' });
    activityRecorder.dispatch.mockResolvedValue(undefined);
    service = new StreaksService(
      { organization, streak, user } as unknown as PrismaService,
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as LoggerService,
      {} as never,
      activityRecorder as never,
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
  });

  it('names the organization and user on a broken-streak card', async () => {
    const evaluation = {
      currentStreak: 1,
      isAtRisk: false,
      lastActivityDate: null,
      organizationId: 'org-1',
      referenceDate: '2026-11-28T00:30:00Z',
      shouldBreak: true,
      shouldUseFreeze: false,
      streakFreezes: 0,
      streakId: 'streak-1',
      userId: 'user-1',
    };

    await service.notifyMaintenanceBroken(evaluation);

    const request = activityRecorder.dispatch.mock.calls[0][0];
    expect(request.topic).toBe('operator.alerts');
    expect(request.messages[0].message.action).toBe('streak_broken');
    expect(request.messages[0].message.payload).toEqual({
      card: {
        color: 0xf97316,
        description: 'A 1-day streak was broken.',
        title: 'Genfeed streak',
      },
      organizationId: 'org-1',
      organizationLabel: 'Acme',
      userId: 'user-1',
      userLabel: 'Dana',
    });
  });

  it('keeps two users with the same streak text as separate cards', async () => {
    const base = {
      currentStreak: 1,
      isAtRisk: false,
      lastActivityDate: null,
      organizationId: 'org-1',
      referenceDate: '2026-11-28T00:30:00Z',
      shouldBreak: true,
      shouldUseFreeze: false,
      streakFreezes: 0,
      streakId: 'streak-1',
    };

    await service.notifyMaintenanceBroken({ ...base, userId: 'user-1' });
    await service.notifyMaintenanceBroken({ ...base, userId: 'user-2' });

    const keys = activityRecorder.dispatch.mock.calls.map(
      ([request]) => request.deduplicationKey,
    );
    expect(new Set(keys).size).toBe(2);
  });

  it('still sends the card with ids when the label lookups fail', async () => {
    organization.findFirst.mockRejectedValue(new Error('db down'));
    user.findFirst.mockRejectedValue(new Error('db down'));

    await service.notifyMaintenanceBroken({
      currentStreak: 1,
      isAtRisk: false,
      lastActivityDate: null,
      organizationId: 'org-1',
      referenceDate: '2026-11-28T00:30:00Z',
      shouldBreak: true,
      shouldUseFreeze: false,
      streakFreezes: 0,
      streakId: 'streak-1',
      userId: 'user-1',
    });

    const payload =
      activityRecorder.dispatch.mock.calls[0][0].messages[0].message.payload;
    expect(payload).toMatchObject({
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(payload.organizationLabel).toBeUndefined();
    expect(payload.userLabel).toBeUndefined();
  });

  it('still fails when the card itself cannot be recorded', async () => {
    activityRecorder.dispatch.mockRejectedValue(new Error('outbox down'));

    await expect(
      service.notifyMaintenanceBroken({
        currentStreak: 1,
        isAtRisk: false,
        lastActivityDate: null,
        organizationId: 'org-1',
        referenceDate: '2026-11-28T00:30:00Z',
        shouldBreak: true,
        shouldUseFreeze: false,
        streakFreezes: 0,
        streakId: 'streak-1',
        userId: 'user-1',
      }),
    ).rejects.toThrow('outbox down');
  });
});
