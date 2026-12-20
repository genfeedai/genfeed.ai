import { X_MENTION_MONTHLY_LIMIT } from '@api/services/reply-bot/x-mention.constants';
import { XMentionUsageService } from '@api/services/reply-bot/x-mention-usage.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** An in-memory `x_mention_usage` table, keyed by month. */
function createHarness(stored: Record<string, number> = {}) {
  const rows = new Map(Object.entries(stored));
  const service = new XMentionUsageService(
    asPrismaService({
      xMentionUsage: {
        findUnique: vi.fn(
          async ({ where }: { where: { monthStart: Date } }) => {
            const count = rows.get(where.monthStart.toISOString());
            return count === undefined ? null : { deliveredMentions: count };
          },
        ),
        upsert: vi.fn(async ({ where }: { where: { monthStart: Date } }) => {
          const key = where.monthStart.toISOString();
          const deliveredMentions = (rows.get(key) ?? 0) + 1;
          rows.set(key, deliveredMentions);
          return { deliveredMentions };
        }),
      },
    }),
  );
  return { rows, service };
}

const DECEMBER = '2026-12-01T00:00:00.000Z';

describe('XMentionUsageService', () => {
  it('adds up deliveries in the same UTC month and prices them', async () => {
    const { service } = createHarness();
    await service.recordDelivery(new Date('2026-12-01T00:00:00.000Z'));
    await service.recordDelivery(new Date('2026-12-31T23:59:59.999Z'));

    const usage = await service.currentMonth(new Date('2026-12-15T12:00:00Z'));
    expect(usage).toMatchObject({
      deliveredMentions: 2,
      isAtLimit: false,
      monthStart: new Date(DECEMBER),
    });
    expect(usage.estimatedSpendUsd).toBeCloseTo(0.01);
  });

  it('starts again at zero in a new month', async () => {
    const { service } = createHarness({ [DECEMBER]: X_MENTION_MONTHLY_LIMIT });
    await expect(
      service.currentMonth(new Date('2027-01-01T00:00:00.000Z')),
    ).resolves.toMatchObject({ deliveredMentions: 0, isAtLimit: false });
  });

  it('reaches the limit on the last allowed delivery, at $50', async () => {
    const { service } = createHarness({
      [DECEMBER]: X_MENTION_MONTHLY_LIMIT - 2,
    });
    const now = new Date('2026-12-20T00:00:00.000Z');
    await expect(service.recordDelivery(now)).resolves.toMatchObject({
      isAtLimit: false,
    });
    const last = await service.recordDelivery(now);
    expect(last.isAtLimit).toBe(true);
    expect(last.estimatedSpendUsd).toBeCloseTo(50);
  });
});
