import { EventOrdersReportService } from '@api/endpoints/admin/event-orders/event-orders-report.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { describe, expect, it, vi } from 'vitest';

function order(id: string, email: string, overrides = {}) {
  return {
    attribution: { fbclid: 'fb1', utmCampaign: 'xmas-1' },
    checkouts: [{ amountCents: 499 }, { amountCents: 200 }],
    costCents: 15,
    createdAt: new Date('2026-12-10T08:00:00Z'),
    currency: 'usd',
    email,
    id,
    locale: 'en',
    lookKeys: ['christmas-card'],
    paidAt: new Date('2026-12-10T08:01:00Z'),
    readyAt: new Date('2026-12-10T08:05:00Z'),
    slug: 'christmas',
    status: 'ready',
    ...overrides,
  };
}

function buildService(orders: ReturnType<typeof order>[], users: unknown[]) {
  const findMany = vi.fn().mockResolvedValue(orders);
  const userFindMany = vi.fn().mockResolvedValue(users);
  const prisma = {
    eventOrder: { count: vi.fn().mockResolvedValue(orders.length), findMany },
    user: { findMany: userFindMany },
  } as unknown as PrismaService;

  return {
    findMany,
    service: new EventOrdersReportService(prisma),
    userFindMany,
  };
}

describe('EventOrdersReportService', () => {
  it('adds revenue, ad tags and the buyer conversion stage to each order', async () => {
    const { service } = buildService(
      [
        order('o1', 'free@example.test'),
        order('o2', 'pro@example.test'),
        order('o3', 'new@example.test'),
      ],
      [
        {
          createdAt: new Date('2026-12-10T09:00:00Z'),
          email: 'free@example.test',
          organizations: [
            { isDeleted: false, settings: { subscriptionTier: 'free' } },
          ],
        },
        {
          createdAt: new Date('2026-11-01T09:00:00Z'),
          email: 'Pro@example.test',
          organizations: [
            { isDeleted: false, settings: { subscriptionTier: 'pro' } },
            { isDeleted: true, settings: { subscriptionTier: 'scale' } },
          ],
        },
      ],
    );

    const report = await service.getReport({ limit: 50, page: 1, skip: 0 });

    expect(report.orders.map((o) => o.conversionStage)).toEqual([
      'account',
      'paid',
      'none',
    ]);
    expect(report.orders[1].subscriptionTier).toBe('pro');
    expect(report.orders[0].paidCents).toBe(699);
    expect(report.orders[0].attribution).toEqual({
      fbclid: 'fb1',
      utmCampaign: 'xmas-1',
    });
    expect(report.orders[2].accountCreatedAt).toBeNull();
    expect(report.pagination).toEqual({
      limit: 50,
      page: 1,
      pages: 1,
      total: 3,
    });
  });

  it('lists only paid, undeleted orders and filters by event and date', async () => {
    const { service, findMany } = buildService([], []);

    await service.getReport(
      { limit: 10, page: 2, skip: 10 },
      { since: new Date('2026-12-01T00:00:00Z'), slug: 'christmas' },
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
        where: {
          createdAt: { gte: new Date('2026-12-01T00:00:00Z') },
          isDeleted: false,
          paidAt: { not: null },
          slug: 'christmas',
        },
      }),
    );
  });

  it('only counts accounts whose email is verified', async () => {
    const { service, userFindMany } = buildService(
      [order('o1', 'a@example.test')],
      [],
    );

    await service.getReport({ limit: 50, page: 1, skip: 0 });

    expect(userFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          email: { in: ['a@example.test'] },
          emailVerified: true,
          isDeleted: false,
        },
      }),
    );
  });
});
