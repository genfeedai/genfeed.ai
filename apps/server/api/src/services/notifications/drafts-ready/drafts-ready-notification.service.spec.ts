import { DraftsReadyNotificationService } from '@api/services/notifications/drafts-ready/drafts-ready-notification.service';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';

const DRAFTS_READY_DEBOUNCE_WINDOW_MS = 15 * 60 * 1000;
const DRAFTS_READY_SOURCE_TYPE = 'brand_drafts_ready';

describe('DraftsReadyNotificationService', () => {
  const tx = {
    notificationEvent: {
      findFirst: vi.fn(),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const activityRecorder = {
    afterCommit: vi.fn(),
    recordInTransaction: vi.fn(),
  };
  const logger = {
    warn: vi.fn(),
  };

  let service: DraftsReadyNotificationService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx.notificationEvent.findFirst.mockResolvedValue(null);
    activityRecorder.recordInTransaction.mockResolvedValue({
      activity: { id: 'activity-1' },
      commit: {
        activities: [],
        inbox: [{ organizationId: 'org-1', userIds: ['user-1'] }],
        pendingDeliveryIds: [],
      },
    });
    service = new DraftsReadyNotificationService(
      prisma as never,
      activityRecorder as never,
      logger as never,
    );
  });

  it('records one drafts-ready notification when no recent notification exists for the brand', async () => {
    const occurredAt = new Date('2026-12-14T10:00:00.000Z');
    const id = await service.notifyDraftsReady({
      brandId: 'brand-1',
      draftCount: 3,
      occurredAt,
      organizationId: 'org-1',
      turboRunId: 'run-1',
      userId: 'user-1',
    });

    expect(id).toBe('activity-1');
    expect(tx.notificationEvent.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: expect.objectContaining({
        eventKey: ActivityKey.DRAFTS_READY_FOR_REVIEW,
        isDeleted: false,
        occurredAt: {
          gte: new Date(occurredAt.getTime() - DRAFTS_READY_DEBOUNCE_WINDOW_MS),
        },
        organizationId: 'org-1',
        sourceId: 'brand-1',
        sourceType: DRAFTS_READY_SOURCE_TYPE,
      }),
    });
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        alert: expect.objectContaining({
          occurredAt,
          payload: {
            brandId: 'brand-1',
            draftCount: 3,
            kind: 'drafts_ready',
            turboRunId: 'run-1',
            version: 1,
          },
          source: { id: 'brand-1', type: DRAFTS_READY_SOURCE_TYPE },
        }),
        brandId: 'brand-1',
        entityId: 'run-1',
        entityModel: 'TurboRun',
        key: ActivityKey.DRAFTS_READY_FOR_REVIEW,
        organizationId: 'org-1',
        source: ActivitySource.POST_GENERATION,
        userId: 'user-1',
        value: '3 drafts are ready for review in Approvals.',
      }),
    );
    expect(activityRecorder.afterCommit).toHaveBeenCalledTimes(1);
  });

  it('debounces subsequent drafts for the same brand within the batch window', async () => {
    const events: Array<{ occurredAt: Date; sourceId: string }> = [];
    tx.notificationEvent.findFirst.mockImplementation(
      ({ where }: { where: { occurredAt: { gte: Date }; sourceId: string } }) =>
        events.find(
          (event) =>
            event.sourceId === where.sourceId &&
            event.occurredAt >= where.occurredAt.gte,
        ) ?? null,
    );
    activityRecorder.recordInTransaction.mockImplementation(
      (
        _client: unknown,
        input: { alert: { occurredAt: Date; source: { id: string } } },
      ) => {
        events.push({
          occurredAt: input.alert.occurredAt,
          sourceId: input.alert.source.id,
        });
        return Promise.resolve({
          activity: { id: `activity-${events.length}` },
          commit: { activities: [], inbox: [], pendingDeliveryIds: [] },
        });
      },
    );

    const t0 = new Date('2026-12-14T10:00:00.000Z');
    const t1 = new Date('2026-12-14T10:05:00.000Z');
    const t2 = new Date('2026-12-14T10:20:00.000Z');

    const first = await service.notifyDraftsReady({
      brandId: 'brand-a',
      draftCount: 1,
      occurredAt: t0,
      organizationId: 'org-1',
      turboRunId: 'run-1',
      userId: 'user-1',
    });
    const debounced = await service.notifyDraftsReady({
      brandId: 'brand-a',
      draftCount: 2,
      occurredAt: t1,
      organizationId: 'org-1',
      turboRunId: 'run-2',
      userId: 'user-1',
    });
    const otherBrand = await service.notifyDraftsReady({
      brandId: 'brand-b',
      draftCount: 1,
      occurredAt: t1,
      organizationId: 'org-1',
      turboRunId: 'run-3',
      userId: 'user-1',
    });
    const nextWindow = await service.notifyDraftsReady({
      brandId: 'brand-a',
      draftCount: 1,
      occurredAt: t2,
      organizationId: 'org-1',
      turboRunId: 'run-4',
      userId: 'user-1',
    });

    expect(first).toBe('activity-1');
    expect(debounced).toBeNull();
    expect(otherBrand).toBe('activity-2');
    expect(nextWindow).toBe('activity-3');
    expect(activityRecorder.recordInTransaction).toHaveBeenCalledTimes(3);
  });

  it('skips invalid inputs without touching the database', async () => {
    expect(
      await service.notifyDraftsReady({
        brandId: 'brand-1',
        draftCount: 0,
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).toBeNull();
    expect(
      await service.notifyDraftsReady({
        brandId: '',
        draftCount: 1,
        organizationId: 'org-1',
        userId: 'user-1',
      }),
    ).toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('logs and swallows errors so draft handoffs never fail', async () => {
    prisma.$transaction.mockRejectedValueOnce(new Error('db unavailable'));

    const id = await service.notifyDraftsReady({
      brandId: 'brand-1',
      draftCount: 1,
      organizationId: 'org-1',
      turboRunId: 'run-1',
      userId: 'user-1',
    });

    expect(id).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to send drafts-ready notification',
      expect.objectContaining({
        brandId: 'brand-1',
        organizationId: 'org-1',
        turboRunId: 'run-1',
      }),
    );
  });
});
