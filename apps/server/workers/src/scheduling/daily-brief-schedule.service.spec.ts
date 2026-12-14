import type { AnalyticsDailyCoach } from '@genfeedai/prisma';
import { expect, it, vi } from 'vitest';
import { DailyBriefScheduleService } from './daily-brief-schedule.service';

vi.mock('@api/analytics/daily-coach.service', () => ({
  DailyCoachService: class {},
  DAILY_TOPIC: 'analytics.daily_brief',
  emailAvailable: true,
}));

it('stores and queues the same brief only once during a repeated local hour', async () => {
  const row = {
    userId: 'owner',
    organizationId: 'org',
    brandId: 'brand',
    timezone: 'America/New_York',
    localTime: '01:30',
    isEnabled: true,
    lastDay: null,
    queuedAt: null,
    brand: { slug: 'brand', organization: { slug: 'org' } },
  } as unknown as AnalyticsDailyCoach;
  const queued = new Map<string, string>();
  const brief = {
    hit: 'Measured high',
    flop: 'Measured low',
    nextPost: 'Next idea',
  };
  const service = new DailyBriefScheduleService(
    {
      analyticsDailyCoach: {
        updateMany: async ({
          data,
          where,
        }: {
          data: Partial<AnalyticsDailyCoach>;
          where: Partial<AnalyticsDailyCoach>;
        }) => {
          if (where.lastDay !== row.lastDay) return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        },
        findFirst: async () => row,
      },
    } as never,
    { summarize: async () => brief } as never,
    { assert: async () => {} } as never,
    {
      queueEmail: async ({
        idempotencyKey,
        html,
      }: {
        idempotencyKey: string;
        html: string;
      }) => queued.set(idempotencyKey, html),
    } as never,
    { get: () => undefined } as never,
    {} as never,
  );
  await service.deliver(
    { ...row, isEnabled: false },
    new Date('2026-11-01T05:30:00Z'),
  );
  await service.deliver(row, new Date('2026-11-01T05:29:00Z'));
  expect(queued.size).toBe(0);
  await service.deliver(row, new Date('2026-11-01T05:30:00Z'));
  expect(row).toMatchObject({ ...brief, lastDay: '2026-11-01' });
  for (const value of Object.values(brief))
    expect(queued.get('analytics-daily-brief/2026-11-01')).toContain(value);
  await service.deliver(row, new Date('2026-11-01T06:30:00Z'));
  expect(queued.size).toBe(1);
  await service.deliver(row, new Date('2026-11-02T06:30:00Z'));
  expect(queued.size).toBe(2);
});
