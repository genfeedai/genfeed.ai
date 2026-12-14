import { expect, it, vi } from 'vitest';
import { DailyCoachService } from './daily-coach.service';

const actor = { userId: 'user', organizationId: 'org' };
it('defaults to off and only returns the selected brand and local day', async () => {
  const findFirst = vi.fn().mockResolvedValue(null);
  const coach = new DailyCoachService(
    { analyticsDailyCoach: { findFirst } } as never,
    { assert: async () => {} } as never,
  );
  expect(await coach.read(actor, 'brand')).toMatchObject({
    isEnabled: false,
    localTime: '22:00',
    brief: null,
  });
  expect(findFirst.mock.calls[0][0].where).toEqual({
    ...actor,
    brandId: 'brand',
  });
  const brief = { hit: 'winner', flop: 'low', nextPost: 'follow up' };
  findFirst.mockResolvedValue({
    ...brief,
    lastDay: '2026-12-10',
    timezone: 'Europe/Malta',
    isEnabled: true,
  });
  expect(
    (await coach.read(actor, 'brand', new Date('2026-12-10T21:00:00Z'))).brief,
  ).toEqual(brief);
  expect(
    (await coach.read(actor, 'brand', new Date('2026-12-10T23:00:00Z'))).brief,
  ).toBeNull();
  await expect(
    coach.save(actor, 'brand', {
      localTime: '24:15',
      timezone: 'UTC',
      isEnabled: true,
    }),
  ).rejects.toThrow('Invalid');
  await expect(
    coach.save(actor, 'brand', {
      localTime: '22:00',
      timezone: 'unknown',
      isEnabled: true,
    }),
  ).rejects.toThrow('Invalid');
});
it('saves the personal schedule and daily email topic together', async () => {
  const update = vi.fn();
  const upsert = vi.fn();
  const settings = {
    localTime: '18:40',
    timezone: 'Europe/Malta',
    isEnabled: true,
  };
  const tx = {
    analyticsDailyCoach: { findFirst: async () => null },
    user: { update },
    notificationPreference: { upsert },
  };
  const coach = new DailyCoachService(
    {
      $transaction: (fn: (value: typeof tx) => Promise<void>) => fn(tx),
      analyticsDailyCoach: { findFirst: async () => settings },
    } as never,
    { assert: async () => {} } as never,
  );
  await expect(
    coach.save({ ...actor, isApiKey: true }, 'brand', settings),
  ).rejects.toThrow();
  expect(update).not.toHaveBeenCalled();
  expect(await coach.save(actor, 'brand', settings)).toEqual({
    ...settings,
    brief: null,
  });
  expect(update.mock.calls[0][0]).toMatchObject({
    where: { id: actor.userId, isDeleted: false },
    data: {
      dailyCoach: {
        upsert: {
          create: { ...settings, brandId: 'brand', organizationId: 'org' },
          update: { brandId: 'brand', hit: null, flop: null, nextPost: null },
        },
      },
    },
  });
  expect(upsert.mock.calls[0][0].create).toEqual({
    channel: 'email',
    userId: actor.userId,
    topic: 'analytics.daily_brief',
    isEnabled: true,
  });
});

it('refuses revoked access before reading a saved report', async () => {
  const coach = new DailyCoachService(
    {} as never,
    {
      assert: async () => {
        throw new Error('denied');
      },
    } as never,
  );
  await expect(coach.read(actor, 'brand')).rejects.toThrow('denied');
});
