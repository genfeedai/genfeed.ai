import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import { describe, expect, it, vi } from 'vitest';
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

describe('YouTube is available only in the Genfeed app', () => {
  const now = new Date('2026-12-10T21:00:00Z');
  const stored = {
    hit: 'youtube · stored winner (50 comments)',
    flop: 'stored flop',
    nextPost: 'stored next post',
    lastDay: '2026-12-10',
    timezone: 'Europe/Malta',
    isEnabled: true,
    localTime: '22:00',
  };
  const measured = (platform: string, postId: string, comments: number) => ({
    platform,
    postId,
    totalComments: comments,
    metricAvailability: {},
    post: { description: `${platform} post`, platform, category: 'POST' },
  });
  const rows = [measured('YOUTUBE', 'yt', 50), measured('INSTAGRAM', 'ig', 3)];

  const build = () => {
    const findMany = vi.fn(({ where }) =>
      Promise.resolve(rowsMatchingPlatformWhere(rows, where)),
    );
    const coach = new DailyCoachService(
      {
        analyticsDailyCoach: { findFirst: vi.fn().mockResolvedValue(stored) },
        postAnalytics: { findMany },
      } as never,
      { assert: async () => {} } as never,
    );
    return { coach, findMany };
  };

  it.each(OUTSIDE_CALLERS)(
    'rebuilds the brief without YouTube for %s',
    async (_caller, context) => {
      const { coach } = build();

      const { brief } = await runWithActionOrigin(context, () =>
        coach.read(actor, 'brand', now),
      );

      expect(brief?.hit).toContain('INSTAGRAM');
      expect(JSON.stringify(brief)).not.toMatch(/youtube/i);
    },
  );

  it.each(IN_APP_CALLERS)(
    'returns the stored brief for %s',
    async (_caller, context) => {
      const { coach, findMany } = build();

      const { brief } = await runWithActionOrigin(context, () =>
        coach.read(actor, 'brand', now),
      );

      expect(brief).toEqual({
        hit: stored.hit,
        flop: stored.flop,
        nextPost: stored.nextPost,
      });
      expect(findMany).not.toHaveBeenCalled();
    },
  );

  it('returns the stored brief with no caller context', async () => {
    const { coach } = build();

    expect((await coach.read(actor, 'brand', now)).brief?.hit).toBe(stored.hit);
  });
});
