vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: (value: string) => `decrypted:${value}` },
}));

import { InstagramBusinessDiscoveryProvider } from '@api/services/source-collector/providers/instagram-business-discovery.provider';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import { of, throwError } from 'rxjs';

describe('InstagramBusinessDiscoveryProvider', () => {
  const httpService = { get: vi.fn() };
  const instagramService = {
    getValidCredential: vi.fn(),
    getGraphApiBaseUrl: vi
      .fn()
      .mockReturnValue('https://graph.facebook.com/v26.0'),
  };

  let provider: InstagramBusinessDiscoveryProvider;

  beforeEach(() => {
    vi.clearAllMocks();
    instagramService.getValidCredential.mockResolvedValue({
      accessToken: 'enc-token',
      externalId: 'brand-ig-user-1',
      id: 'cred-1',
    });
    provider = new InstagramBusinessDiscoveryProvider(
      httpService as never,
      instagramService as never,
    );
  });

  function discoveryResponse(
    ids: string[],
    options: { timestamp?: string; viewCounts?: Record<string, number> } = {},
  ) {
    return of({
      data: {
        business_discovery: {
          followers_count: 12345,
          id: 'competitor-ig-user',
          media: {
            data: ids.map((id) => ({
              caption: `caption ${id}`,
              comments_count: 3,
              id,
              like_count: 20,
              media_product_type: 'FEED',
              media_type: 'IMAGE',
              media_url: `https://cdn/${id}.jpg`,
              permalink: `https://www.instagram.com/p/${id}/`,
              timestamp: options.timestamp ?? '2026-09-01T10:00:00+0000',
              ...(options.viewCounts && id in options.viewCounts
                ? { view_count: options.viewCounts[id] }
                : {}),
            })),
          },
          name: 'Competitor Brand',
          username: 'competitor',
        },
      },
    });
  }

  it('serves any org/brand request regardless of credentialId', async () => {
    await expect(
      provider.canCollect(SocialSourcePlatform.INSTAGRAM, {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).resolves.toBe(true);
    await expect(
      provider.canCollect(SocialSourcePlatform.INSTAGRAM, {
        brandId: 'brand-1',
      }),
    ).resolves.toBe(false);
    await expect(
      provider.canCollect(SocialSourcePlatform.TIKTOK, {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).resolves.toBe(false);
  });

  it('reads a competitor timeline through business_discovery using the brand credential', async () => {
    httpService.get.mockReturnValueOnce(discoveryResponse(['m1', 'm2']));

    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'brand-1', organizationId: 'org-1', limit: 10 },
    );

    expect(result.provider).toBe('brand-oauth');
    expect(result.handle).toBe('competitor');
    expect(result.posts.map((post) => post.id)).toEqual(['m1', 'm2']);
    expect(result.posts[0]).toMatchObject({
      authorDisplayName: 'Competitor Brand',
      authorFollowersCount: 12345,
      authorId: 'competitor-ig-user',
      authorUsername: 'competitor',
      contentType: 'post',
      contentUrl: 'https://www.instagram.com/p/m1/',
      mediaUrls: ['https://cdn/m1.jpg'],
      metrics: { comments: 3, likes: 20 },
      text: 'caption m1',
    });

    expect(httpService.get).toHaveBeenCalledTimes(1);
    const [url, config] = httpService.get.mock.calls[0];
    expect(url).toContain('/brand-ig-user-1');
    expect(config.params.access_token).toBe('decrypted:enc-token');
    expect(config.params.fields).toContain(
      'business_discovery.username(competitor)',
    );
  });

  function singleNodeResponse(node: Record<string, unknown>) {
    return of({
      data: {
        business_discovery: {
          id: 'competitor-ig-user',
          media: {
            data: [
              {
                id: 'm1',
                permalink: 'https://www.instagram.com/p/m1/',
                timestamp: '2026-09-01T10:00:00+0000',
                ...node,
              },
            ],
          },
          username: 'competitor',
        },
      },
    });
  }

  async function collectOne(node: Record<string, unknown>) {
    httpService.get.mockReturnValueOnce(singleNodeResponse(node));
    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'brand-1', organizationId: 'org-1' },
    );
    return result.posts[0];
  }

  it('marks a reel with its video file as a complete single item', async () => {
    const post = await collectOne({
      media_product_type: 'REELS',
      media_type: 'VIDEO',
      media_url: 'https://cdn/m1.mp4',
    });

    expect(post.mediaUrls).toEqual(['https://cdn/m1.mp4']);
    expect(post.mediaSet).toEqual({ isComplete: true, itemCount: 1 });
  });

  it('marks a photo whose file Graph withholds as incomplete', async () => {
    const post = await collectOne({ media_type: 'IMAGE' });

    expect(post.mediaUrls).toEqual([]);
    expect(post.mediaSet).toEqual({ isComplete: false, itemCount: 1 });
  });

  it('leaves a carousel without a media set, because its items are not listed', async () => {
    const post = await collectOne({
      media_type: 'CAROUSEL_ALBUM',
      media_url: 'https://cdn/cover.jpg',
    });

    expect(post.mediaUrls).toEqual(['https://cdn/cover.jpg']);
    expect(post.mediaSet).toBeUndefined();
  });

  it.each([
    ['a missing', {}],
    ['an unrecognised', { media_type: 'STORY_SET' }],
  ])(
    'leaves a node with %s media type without a media set, because it could hold several items',
    async (_label, mediaType) => {
      const post = await collectOne({
        ...mediaType,
        media_url: 'https://cdn/m1.jpg',
      });

      expect(post.mediaUrls).toEqual(['https://cdn/m1.jpg']);
      expect(post.mediaSet).toBeUndefined();
    },
  );

  it('requests view_count for every media node', async () => {
    httpService.get.mockReturnValueOnce(discoveryResponse(['m1']));

    await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      {
        brandId: 'brand-1',
        organizationId: 'org-1',
      },
    );

    const [, config] = httpService.get.mock.calls[0];
    expect(config.params.fields).toMatch(
      /media\.limit\(\d+\)\{[^}]*view_count/,
    );
  });

  it('stores view_count as the post views and leaves views empty when a node has none', async () => {
    httpService.get.mockReturnValueOnce(
      discoveryResponse(['m1', 'm2', 'm3'], {
        viewCounts: { m1: 48_200, m3: 0 },
      }),
    );

    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'brand-1', organizationId: 'org-1' },
    );

    expect(result.posts[0].metrics).toEqual({
      comments: 3,
      likes: 20,
      views: 48_200,
    });
    expect(result.posts[1].metrics?.views).toBeUndefined();
    expect(result.posts[2].metrics?.views).toBe(0);
  });

  it('keeps isPromoted unknown because the views include paid views', async () => {
    httpService.get.mockReturnValueOnce(
      discoveryResponse(['m1'], { viewCounts: { m1: 100 } }),
    );

    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'brand-1', organizationId: 'org-1' },
    );

    expect(result.posts[0].isPromoted).toBeNull();
  });

  it('honours the requested limit', async () => {
    httpService.get.mockReturnValueOnce(discoveryResponse(['m1', 'm2', 'm3']));

    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'brand-1', organizationId: 'org-1', limit: 2 },
    );

    expect(result.posts).toHaveLength(2);
  });

  it('stops at posts outside the since window', async () => {
    httpService.get.mockReturnValueOnce(
      discoveryResponse(['recent'], { timestamp: '2026-09-01T10:00:00+0000' }),
    );

    const result = await provider.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      {
        brandId: 'brand-1',
        organizationId: 'org-1',
        since: new Date('2026-08-01T00:00:00Z'),
      },
    );

    expect(result.posts.map((post) => post.id)).toEqual(['recent']);
  });

  it('throws when Graph rejects the account as non-professional', async () => {
    httpService.get.mockReturnValueOnce(
      throwError(
        () =>
          new Error(
            'Unsupported request — target account is not a business/creator account',
          ),
      ),
    );

    await expect(
      provider.collectTimeline(SocialSourcePlatform.INSTAGRAM, 'personal', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow(/business\/creator/);
  });

  it('throws when the response has no business_discovery payload', async () => {
    httpService.get.mockReturnValueOnce(of({ data: {} }));

    await expect(
      provider.collectTimeline(SocialSourcePlatform.INSTAGRAM, 'competitor', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow(/no data/);
  });
});
