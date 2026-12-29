import {
  contentChannelListCard,
  type PostAnalyticsSummary,
  summarizeContentChannels,
  toContentChannels,
} from '@api/services/agent-orchestrator/tools/content-channel-analytics.util';
import { describe, expect, it } from 'vitest';

type PlatformCounts = PostAnalyticsSummary['platforms'][string];

const counts = (values: Partial<PlatformCounts> = {}): PlatformCounts => ({
  engagementRate: 0,
  totalComments: 0,
  totalImpressions: null,
  totalLikes: 0,
  totalSaves: 0,
  totalShares: 0,
  totalViews: 0,
  ...values,
});

const summary = (
  platforms: PostAnalyticsSummary['platforms'],
): PostAnalyticsSummary => ({
  avgEngagementRate: 0,
  platforms,
  totalComments: 0,
  totalImpressions: null,
  totalLikes: 0,
  totalSaves: 0,
  totalShares: 0,
  totalViews: 0,
});

const channel = (
  platform: string,
  values?: Partial<PlatformCounts>,
  id = platform,
) =>
  toContentChannels(
    { id, platform },
    summary(values ? { [platform.toUpperCase()]: counts(values) } : {}),
  );

describe('content channel analytics', () => {
  it('adds up counts and never a rate', () => {
    const result = summarizeContentChannels(
      [
        ...channel('instagram', {
          engagementRate: 9,
          totalLikes: 90,
          totalViews: 900,
        }),
        ...channel('tiktok', {
          engagementRate: 1,
          totalLikes: 10,
          totalViews: 100,
        }),
      ],
      false,
    );

    expect(result.total).toMatchObject({ likes: 100, views: 1000 });
    expect(result.total).not.toHaveProperty('engagementRate');
    expect(result.total).not.toHaveProperty('impressions');
  });

  it('leaves views out of the total when X reported impressions only', () => {
    const result = summarizeContentChannels(
      [
        ...channel('instagram', { totalLikes: 9, totalViews: 900 }),
        ...channel('twitter', { totalImpressions: 50, totalLikes: 1 }),
      ],
      false,
    );

    expect(result.channels[1]).toMatchObject({
      impressions: 50,
      views: null,
    });
    expect(result.total).toMatchObject({ likes: 10 });
    expect(result.total).not.toHaveProperty('views');
    const card = contentChannelListCard(result, 'content', 'Analytics');
    expect(card.description).toBe('Across all channels: 10 likes.');
    expect(card.posts).toEqual([
      expect.objectContaining({ platform: 'instagram', views: 900 }),
      expect.objectContaining({ impressions: 50, platform: 'twitter' }),
    ]);
    expect(card.posts[1]).not.toHaveProperty('views');
  });

  it('keeps a measured zero', () => {
    const result = summarizeContentChannels(
      channel('instagram', { totalViews: 0 }),
      false,
    );

    expect(result.metricsAvailable).toBe(true);
    expect(result.total).toMatchObject({ views: 0 });
  });

  it('gives no total when a channel or an older post is missing from it', () => {
    const measured = channel('instagram', { totalViews: 900 });
    const partial = summarizeContentChannels(
      [...measured, ...channel('twitter')],
      false,
    );

    expect(partial).toMatchObject({ metricsAvailable: true, total: null });
    expect(partial.message).toContain('no total');
    expect(partial.channels[1]).toMatchObject({
      note: 'No numbers yet',
      platform: 'twitter',
    });
    expect(partial.channels[1]).not.toHaveProperty('views');
    expect(summarizeContentChannels(measured, true).total).toBeNull();
  });

  it('lists every channel, and names the one without numbers', () => {
    const card = contentChannelListCard(
      summarizeContentChannels(
        [
          ...channel('instagram', { totalViews: 5 }, 'a'),
          ...channel('instagram', { totalViews: 7 }, 'b'),
          ...channel('tiktok'),
        ],
        false,
      ),
      'content',
      'Analytics',
    );

    expect(card.posts).toHaveLength(3);
    expect(new Set(card.posts.map(({ id }) => id)).size).toBe(3);
    expect(card.posts[2]).not.toHaveProperty('views');
    expect(card.description).toBe(
      'No numbers yet from TikTok, so there is no total.',
    );
  });

  it('says so when the card cannot show every post', () => {
    const channels = Array.from({ length: 12 }, (_, index) =>
      channel('instagram', { totalViews: 1 }, `post-${index}`),
    ).flat();
    const card = contentChannelListCard(
      summarizeContentChannels(channels, false),
      'content',
      'Analytics',
    );

    expect(card.posts).toHaveLength(10);
    expect(card.description).toBe(
      'Across all channels: 12 views. Showing the 10 newest of 12 posts.',
    );
  });

  it('keeps what only one platform reports on its own channel', () => {
    const [reddit] = toContentChannels(
      { id: 'r' },
      { ...summary({ REDDIT: counts() }), redditUpvoteRatio: 0.9 },
    );

    expect(reddit.redditUpvoteRatio).toBe(0.9);
  });
});
