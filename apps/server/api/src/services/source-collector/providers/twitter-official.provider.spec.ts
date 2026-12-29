import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import {
  TwitterAppBearerProvider,
  TwitterBrandOAuthProvider,
} from '@api/services/source-collector/providers/twitter-official.provider';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

function fixture(hasBearer = true) {
  const resolveToken = vi.fn(async () => 'test-token');
  const timeline = vi.fn(
    async (
      _handle: string,
      _options?: Parameters<TwitterService['getUserTimelineByUsername']>[1],
    ): Promise<
      Awaited<ReturnType<TwitterService['getUserTimelineByUsername']>>
    > => [
      {
        id: 'tweet-a',
        text: 'An original observation',
        authorId: 'author-a',
        isRetweet: false,
        inReplyToId: null,
        nativeFormat: 'text' as const,
        nativeAuthorVerified: true,
        attachmentMediaKeys: [],
        breakoutExposures: {
          impressions: {
            availability: 'observed' as const,
            value: 0,
            scope: 'organic' as const,
            source: 'twitter:post:organic_metrics.impression_count',
          },
        },
      },
    ],
  );
  const service = {
    hasAppBearer: () => hasBearer,
    resolveBrandUserAccessToken: resolveToken,
    getUserTimelineByUsername: timeline,
  } as unknown as TwitterService;
  return {
    resolveToken,
    timeline,
    oauth: new TwitterBrandOAuthProvider(service),
    bearer: new TwitterAppBearerProvider(service),
  };
}
const context = {
  organizationId: 'org-a',
  brandId: 'brand-a',
  credentialId: 'credential-a',
  captureBreakoutEvidence: true,
};

describe('official X timeline prospective exposure metadata', () => {
  it('passes an explicit evidence request only through the winning brand credential and retains organic zero', async () => {
    const h = fixture();
    const result = await h.oauth.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'author',
      context,
    );
    expect(h.resolveToken).toHaveBeenCalledWith(
      context.organizationId,
      context.brandId,
      context.credentialId,
    );
    expect(h.timeline).toHaveBeenCalledWith(
      'author',
      expect.objectContaining({
        accessToken: 'test-token',
        captureBreakoutEvidence: true,
      }),
    );
    expect(result.posts[0]).toMatchObject({
      contentType: 'tweet',
      nativeFormat: 'text',
      nativeAuthorVerified: true,
      attachmentMediaKeys: [],
      breakoutExposures: { impressions: { scope: 'organic', value: 0 } },
    });
    expect(result.posts[0].metrics).toBeUndefined();
  });

  it('does not request restricted metrics from the app bearer fallback', async () => {
    const h = fixture();
    await h.bearer.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'author',
      context,
    );
    expect(h.resolveToken).not.toHaveBeenCalled();
    expect(h.timeline.mock.calls[0][1]).not.toHaveProperty(
      'captureBreakoutEvidence',
    );
    expect(h.timeline.mock.calls[0][1]).not.toHaveProperty('accessToken');
  });

  it('preserves ordinary timeline output when capture was not requested', async () => {
    const h = fixture();
    h.timeline.mockResolvedValueOnce([
      {
        id: 'tweet-a',
        text: 'An original observation',
        authorId: 'author-a',
        isRetweet: false,
        inReplyToId: null,
      },
    ]);
    const { captureBreakoutEvidence: _capture, ...ordinary } = context;
    const result = await h.oauth.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'author',
      ordinary,
    );
    expect(result.posts[0]).not.toHaveProperty('breakoutExposures');
    expect(result.posts[0]).not.toHaveProperty('nativeFormat');
    expect(h.timeline.mock.calls[0][1]).not.toHaveProperty(
      'captureBreakoutEvidence',
    );
  });

  it('offers the app bearer only when one is set', async () => {
    expect(
      await fixture(true).bearer.canCollect(SocialSourcePlatform.TWITTER),
    ).toBe(true);
    expect(
      await fixture(false).bearer.canCollect(SocialSourcePlatform.TWITTER),
    ).toBe(false);
  });

  it('carries the timeline media onto the collected post so signal cards can show it', async () => {
    const h = fixture();
    h.timeline.mockResolvedValueOnce([
      {
        authorAvatarUrl: 'https://pbs.twimg.com/profile_images/1/a.jpg',
        authorId: 'author-a',
        contentType: 'video',
        id: 'tweet-v',
        inReplyToId: null,
        isRetweet: false,
        mediaUrls: ['https://video.twimg.com/high.mp4'],
        text: 'A clip',
        thumbnailUrl: 'https://pbs.twimg.com/poster.jpg',
      },
    ]);
    const { captureBreakoutEvidence: _capture, ...ordinary } = context;
    const result = await h.oauth.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'author',
      ordinary,
    );
    expect(result.posts[0]).toMatchObject({
      authorAvatarUrl: 'https://pbs.twimg.com/profile_images/1/a.jpg',
      contentType: 'video',
      mediaUrls: ['https://video.twimg.com/high.mp4'],
      thumbnailUrl: 'https://pbs.twimg.com/poster.jpg',
    });
  });

  it('reads a list with the app bearer and keeps each post with its author', async () => {
    const getListTimeline = vi.fn(async () => [
      {
        authorId: 'member-1',
        authorUsername: 'member',
        conversationId: '90',
        id: '99',
        inReplyToId: 'account',
        inReplyToPostId: '95',
        isRetweet: false,
        language: 'en',
        text: 'From a list member',
      },
    ]);
    const provider = new TwitterAppBearerProvider({
      getListTimeline,
    } as unknown as TwitterService);

    const result = await provider.collectList('42', {
      includeReposts: false,
      limit: 10,
      sinceId: '90',
    });

    expect(getListTimeline).toHaveBeenCalledWith('42', {
      excludeRetweets: true,
      maxResults: 10,
      sinceId: '90',
    });
    expect(result).toMatchObject({
      handle: '42',
      platform: SocialSourcePlatform.TWITTER,
      posts: [
        {
          authorUsername: 'member',
          conversationId: '90',
          id: '99',
          inReplyToId: 'account',
          inReplyToPostId: '95',
          language: 'en',
        },
      ],
      provider: 'app-bearer',
    });
  });
});
