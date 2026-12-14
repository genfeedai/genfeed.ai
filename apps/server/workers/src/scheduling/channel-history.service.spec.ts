import { describe, expect, it, vi } from 'vitest';
import {
  ChannelHistoryService,
  dailyProfileCounts,
} from './channel-history.service';

const now = new Date('2026-12-10T12:00:00Z');
const signal = {
  status: 'available',
  observedAt: now.toISOString(),
  value: { followersCount: 0 },
};
const signals = {
  instagramAuthorized: {
    credentialId: 'channel',
    platform: 'instagram',
    evidence: [signal],
  },
};
describe('channel history', () => {
  it('distinguishes an observed zero from missing, hidden, stale or foreign evidence', () => {
    expect(dailyProfileCounts(signals, 'channel', 'instagram', now)).toEqual({
      followers: 0,
    });
    expect(dailyProfileCounts(signals, 'other', 'instagram', now)).toEqual({});
    expect(
      dailyProfileCounts(
        signals,
        'channel',
        'instagram',
        new Date('2026-12-11T12:00:00Z'),
      ),
    ).toEqual({});
    const youtubeAuthorized = {
      credentialId: 'channel',
      platform: 'youtube',
      evidence: [
        {
          ...signal,
          value: { hiddenSubscriberCount: true, subscriberCount: 0 },
        },
      ],
    };
    expect(
      dailyProfileCounts({ youtubeAuthorized }, 'channel', 'youtube', now),
    ).toEqual({});
    youtubeAuthorized.evidence[0].value = {
      hiddenSubscriberCount: false,
      subscriberCount: 100,
    };
    expect(
      dailyProfileCounts({ youtubeAuthorized }, 'channel', 'youtube', now),
    ).toEqual({ subscribers: 100 });
  });
  it('writes each channel independently without needing a published post', async () => {
    const rows: unknown[] = [];
    const channels = ['channel', 'other'].map((id) => ({
      id,
      brandId: 'brand',
      organizationId: 'org',
      platform: 'INSTAGRAM',
      warmupSignals: signals,
    }));
    const service = new ChannelHistoryService(
      {
        organization: { findMany: async () => [{ id: 'org' }] },
        credential: { findMany: async () => channels },
      } as never,
      {
        upsertDailySnapshot: async (input: unknown) => rows.push(input),
      } as never,
      { warn: vi.fn() } as never,
    );
    expect(await service.capture(now)).toEqual({ completed: 2, failed: 0 });
    expect(rows).toEqual([
      {
        brandId: 'brand',
        organizationId: 'org',
        credentialId: 'channel',
        platform: 'instagram',
        followers: 0,
      },
      {
        brandId: 'brand',
        organizationId: 'org',
        credentialId: 'other',
        platform: 'instagram',
      },
    ]);
  });
});
