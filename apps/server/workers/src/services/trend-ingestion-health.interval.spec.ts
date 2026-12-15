import { TrendIngestionHealthService } from '@workers/services/trend-ingestion-health.service';

// The refresh runs every third UTC day (#11564). Windows start on Unix days
// divisible by 3: 30 Nov, 3 Dec, 6 Dec, 9 Dec 2026, each checked at 00:15 UTC.
const enrollment = new Date('2026-11-30T00:15:00.000Z');

function setup() {
  const prisma = {
    $transaction: vi.fn(
      async (work: (transaction: unknown) => Promise<unknown>) => work(prisma),
    ),
    credential: { findMany: vi.fn().mockResolvedValue([]) },
    notificationEvent: {
      findFirst: vi.fn().mockResolvedValue(null),
      findFirstOrThrow: vi.fn().mockResolvedValue({ occurredAt: enrollment }),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({ id: 'enrollment' }),
    },
  };
  const health = {
    getHealth: vi.fn().mockResolvedValue([]),
    getScrapeBreaker: vi.fn().mockResolvedValue({
      emptyDays: 0,
      isOpen: false,
      isPaused: false,
      lastRunAt: null,
      reason: null,
    }),
  };
  const recorder = {
    afterCommit: vi.fn().mockResolvedValue(undefined),
    dispatchInTransaction: vi
      .fn()
      .mockResolvedValue({ pendingDeliveryIds: [] }),
  };
  return {
    recorder,
    service: new TrendIngestionHealthService(
      prisma as never,
      health as never,
      recorder as never,
      { assertAccess: vi.fn().mockResolvedValue(undefined) } as never,
    ),
  };
}

describe('TrendIngestionHealthService with a three-day refresh', () => {
  it('raises no incident until two scheduled runs in a row were missed', async () => {
    const { recorder, service } = setup();
    await service.checkMissedWindows(new Date('2026-11-30T00:15:00.000Z'));
    await service.checkMissedWindows(new Date('2026-12-03T00:15:00.000Z'));
    await service.checkMissedWindows(new Date('2026-12-05T23:59:59.000Z'));
    expect(recorder.dispatchInTransaction).not.toHaveBeenCalled();
  });

  it('raises it on the day the second scheduled run is missed', async () => {
    const { recorder, service } = setup();
    await service.checkMissedWindows(new Date('2026-12-06T00:15:00.000Z'));
    expect(recorder.dispatchInTransaction).toHaveBeenCalledOnce();
    const { messages } = recorder.dispatchInTransaction.mock.calls[0][1] as {
      messages: { message: { payload: { card: { title: string } } } }[];
    };
    expect(messages[0].message.payload.card.title).toContain(
      'missed two scheduled windows',
    );
  });
});
