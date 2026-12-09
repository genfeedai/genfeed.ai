import { TrendBrandNicheVideoService } from '@api/collections/trends/services/modules/trend-brand-niche-video.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('TrendBrandNicheVideoService', () => {
  const logger = { log: vi.fn() };
  const cache = {
    generateKey: vi.fn((namespace: string, ...parts: string[]) =>
      [namespace, ...parts].join(':'),
    ),
    get: vi.fn(),
    set: vi.fn(),
  };
  const apify = { searchTikTokByQueries: vi.fn() };
  const creatorSeeds = { seedFromVideos: vi.fn() };
  let service: TrendBrandNicheVideoService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new TrendBrandNicheVideoService(
      logger as never,
      cache as never,
      apify as never,
      creatorSeeds as never,
    );
  });

  it('stores a brand search under the organization and brand, not in the shared table', async () => {
    apify.searchTikTokByQueries.mockResolvedValue([
      { externalId: 'a', nicheQuery: 'ai influencers', platform: 'tiktok' },
      { externalId: 'a', nicheQuery: 'ai influencers', platform: 'tiktok' },
      { externalId: 'b', nicheQuery: 'ai influencers', platform: 'tiktok' },
    ]);
    cache.set.mockResolvedValue(true);

    const count = await service.fetchAndCache('org-1', 'brand-1', [
      'ai influencers',
    ]);

    expect(count).toBe(2);
    expect(apify.searchTikTokByQueries).toHaveBeenCalledWith(
      ['ai influencers'],
      { dateFilter: 'PAST_MONTH', limit: 45 },
      { organizationId: 'org-1', origin: 'social-source' },
    );
    expect(cache.set).toHaveBeenCalledWith(
      'trends:brand-niche-videos:org-1:brand-1',
      [
        expect.objectContaining({ externalId: 'a', isCurrent: true }),
        expect.objectContaining({ externalId: 'b' }),
      ],
      expect.objectContaining({ ttl: 4 * 24 * 60 * 60 }),
    );
  });

  it('hands the creators of a niche scan to the shared library without the brand or the query', async () => {
    const videos = [
      { creatorHandle: 'dancer', externalId: 'a', platform: 'tiktok' },
    ];
    apify.searchTikTokByQueries.mockResolvedValue(videos);
    cache.set.mockResolvedValue(true);

    await service.fetchAndCache('org-1', 'brand-1', ['secret niche query']);

    expect(creatorSeeds.seedFromVideos).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(creatorSeeds.seedFromVideos.mock.calls)).not.toMatch(
      /org-1|brand-1|secret niche query/,
    );
  });

  it('keeps the last snapshot when a search returns nothing', async () => {
    apify.searchTikTokByQueries.mockResolvedValue([]);

    expect(await service.fetchAndCache('org-1', 'brand-1', ['q'])).toBe(0);
    expect(cache.set).not.toHaveBeenCalled();
  });

  it('does not call Apify without queries', async () => {
    expect(await service.fetchAndCache('org-1', 'brand-1', [])).toBe(0);
    expect(apify.searchTikTokByQueries).not.toHaveBeenCalled();
  });

  it('reads only the requested organization and brand snapshot', async () => {
    cache.get.mockResolvedValue([{ externalId: 'a' }]);

    expect(await service.get('org-1', 'brand-1')).toEqual([
      { externalId: 'a' },
    ]);
    expect(cache.get).toHaveBeenCalledWith(
      'trends:brand-niche-videos:org-1:brand-1',
    );
    expect(await service.get('org-1', '')).toEqual([]);
  });
});
