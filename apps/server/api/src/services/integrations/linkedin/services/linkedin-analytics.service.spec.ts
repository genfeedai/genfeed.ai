vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: vi.fn((value: string) => value) },
}));

import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpService } from '@nestjs/axios';
import { of, throwError } from 'rxjs';
import { LinkedInAnalyticsService } from './linkedin-analytics.service';

describe('LinkedInAnalyticsService', () => {
  it('combines social actions and share statistics', async () => {
    const httpService = {
      get: vi.fn((url: string) =>
        of(
          url.includes('socialActions')
            ? {
                data: {
                  commentCount: 2,
                  likeCount: 5,
                  reactionsSummary: {
                    aggregatedTotalReactions: { REACTION_TYPE_LIKE: 5 },
                  },
                  viewCount: 100,
                },
              }
            : {
                data: {
                  elements: [
                    {
                      clickCount: 3,
                      impressionCount: 200,
                      shareCount: 4,
                      uniqueImpressionsCount: 150,
                    },
                  ],
                },
              },
        ),
      ),
    } as unknown as HttpService;
    const service = new LinkedInAnalyticsService(
      httpService,
      createMockLogger(),
      vi.fn().mockResolvedValue({ accessToken: 'token' }),
    );

    await expect(
      service.getMediaAnalytics('organization-1', 'brand-1', 'share-1'),
    ).resolves.toEqual({
      clicks: 3,
      comments: 2,
      engagementRate: 7,
      impressions: 200,
      learningMetrics: {
        collection: {
          outcome: 'observed',
          reasonCode: null,
          version: 1,
        },
        metrics: {
          clicks: {
            availability: 'observed',
            source: 'clickCount',
            value: 3,
          },
          comments: {
            availability: 'observed',
            source: 'commentCount',
            value: 2,
          },
          impressions: {
            availability: 'observed',
            source: 'impressionCount',
            value: 200,
          },
          likes: {
            availability: 'observed',
            source: 'likeCount',
            value: 5,
          },
          shares: {
            availability: 'observed',
            source: 'shareCount',
            value: 4,
          },
        },
      },
      likes: 5,
      mediaType: undefined,
      memberStatistics: {
        isAvailable: false,
        reason: expect.stringContaining('r_member_postAnalytics'),
      },
      reach: 150,
      reactions: { like: 5 },
      shares: 4,
      views: 100,
    });
  });

  describe('member post statistics', () => {
    const POST_URN = 'urn:li:share:7325786486870552578';
    const counts: Record<string, number> = {
      COMMENT: 6,
      IMPRESSION: 1000,
      LINK_CLICKS: 20,
      MEMBERS_REACHED: 800,
      POST_SAVE: 12,
      POST_SEND: 0,
      FOLLOWER_GAINED_FROM_CONTENT: 5,
      PROFILE_VIEW_FROM_CONTENT: 18,
      REACTION: 40,
      RESHARE: 4,
    };

    const build = (
      get: (url: string) => unknown,
      grantedScopes: string[] | null = ['r_member_postAnalytics'],
    ) =>
      new LinkedInAnalyticsService(
        { get: vi.fn(get) } as unknown as HttpService,
        createMockLogger(),
        vi.fn().mockResolvedValue({ accessToken: 'token', grantedScopes }),
      );

    const queryType = (url: string) =>
      /queryType=([A-Z_]+)/.exec(url)?.[1] ?? '';

    it('reads impressions, reach, saves and the rest from memberCreatorPostAnalytics', async () => {
      const urls: string[] = [];
      const service = build((url) => {
        urls.push(url);
        return of({ data: { elements: [{ count: counts[queryType(url)] }] } });
      });

      const result = await service.getMediaAnalytics('org', 'brand', POST_URN);

      expect(result).toMatchObject({
        clicks: 20,
        comments: 6,
        impressions: 1000,
        likes: 40,
        memberStatistics: {
          isAvailable: true,
          sends: 0,
          followersGained: 5,
          profileViews: 18,
          reactions: 40,
          impressions: 1000,
        },
        reach: 800,
        saves: 12,
        shares: 4,
        views: 1000,
      });
      // (40 + 6 + 4 + 20) / 1000
      expect(result.engagementRate).toBe(7);
      expect(urls).toHaveLength(10);
      expect(urls[0]).toContain(
        'https://api.linkedin.com/rest/memberCreatorPostAnalytics?q=entity&entity=(share:urn%3Ali%3Ashare%3A7325786486870552578)&queryType=',
      );
      expect(urls[0]).toContain('aggregation=TOTAL');
      expect(urls.some((url) => url.includes('socialActions'))).toBe(false);
    });

    it('leaves a metric LinkedIn does not return unset instead of zero', async () => {
      const service = build((url) =>
        queryType(url) === 'IMPRESSION'
          ? of({ data: { elements: [{ count: 50 }] } })
          : of({ data: { elements: [] } }),
      );

      const result = await service.getMediaAnalytics('org', 'brand', POST_URN);

      expect(result.impressions).toBe(50);
      expect(result.reach).toBeUndefined();
      expect(result.saves).toBeUndefined();
      expect(result.shares).toBeUndefined();
    });

    it('queries a ugcPost with the ugc entity key', async () => {
      const urls: string[] = [];
      const service = build((url) => {
        urls.push(url);
        return of({ data: { elements: [{ count: 1 }] } });
      });

      await service.getMediaAnalytics('org', 'brand', 'urn:li:ugcPost:123');

      expect(urls[0]).toContain('entity=(ugc:urn%3Ali%3AugcPost%3A123)');
    });

    it('says why when LinkedIn refuses every statistic, and falls back', async () => {
      const service = build((url) =>
        url.includes('memberCreatorPostAnalytics')
          ? throwError(() => ({ response: { status: 403 } }))
          : of({ data: {} }),
      );

      const result = await service.getMediaAnalytics('org', 'brand', POST_URN);

      expect(result.memberStatistics).toEqual({
        isAvailable: false,
        reason: expect.stringContaining('refused'),
      });
      expect(result.reach).toBeUndefined();
      expect(result.saves).toBeUndefined();
    });

    it('does not call member statistics for a connection without the scope', async () => {
      const urls: string[] = [];
      const service = build(
        (url) => {
          urls.push(url);
          return of({ data: {} });
        },
        ['openid', 'w_member_social'],
      );

      const result = await service.getMediaAnalytics('org', 'brand', POST_URN);

      expect(
        urls.some((url) => url.includes('memberCreatorPostAnalytics')),
      ).toBe(false);
      expect(result.memberStatistics).toEqual({
        isAvailable: false,
        reason: expect.stringContaining('Reconnect LinkedIn'),
      });
    });

    it('rejects a post id that is not a share or ugcPost URN without calling LinkedIn', async () => {
      const get = vi.fn();
      const service = new LinkedInAnalyticsService(
        { get } as unknown as HttpService,
        createMockLogger(),
        vi.fn().mockResolvedValue({
          accessToken: 'token',
          grantedScopes: ['r_member_postAnalytics'],
        }),
      );
      get.mockReturnValue(of({ data: {} }));

      const result = await service.getMediaAnalytics(
        'org',
        'brand',
        'urn:li:activity:123',
      );

      expect(
        get.mock.calls.some(([url]) =>
          String(url).includes('memberCreatorPostAnalytics'),
        ),
      ).toBe(false);
      expect(result.memberStatistics).toEqual({
        isAvailable: false,
        reason: expect.stringContaining('share or ugcPost'),
      });
    });
  });
});
