import { YoutubeAnalyticsService } from '@api/services/integrations/youtube/services/modules/youtube-analytics.service';
import { YoutubeAuthService } from '@api/services/integrations/youtube/services/modules/youtube-auth.service';
import { YoutubeChannelMissingError } from '@api/services/integrations/youtube/utils/youtube-oauth-verify.util';
import type { IYouTubeVideoStats } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

// Mock googleapis at module level
const mockChannelsList = vi.fn();
const mockVideosList = vi.fn();

vi.mock('@googleapis/youtube', () => ({
  youtube: () => ({
    channels: { list: mockChannelsList },
    videos: { list: mockVideosList },
  }),
}));

describe('YoutubeAnalyticsService', () => {
  let service: YoutubeAnalyticsService;
  let authService: {
    getConnectedChannelId: ReturnType<typeof vi.fn>;
    refreshToken: ReturnType<typeof vi.fn>;
  };
  let loggerService: {
    error: ReturnType<typeof vi.fn>;
    log: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
  };

  const mockAuth = { credentials: { access_token: 'test-token' } };

  beforeEach(async () => {
    authService = {
      getConnectedChannelId: vi.fn().mockResolvedValue('channel-1'),
      refreshToken: vi.fn().mockResolvedValue(mockAuth),
    };

    loggerService = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YoutubeAnalyticsService,
        { provide: YoutubeAuthService, useValue: authService },
        { provide: LoggerService, useValue: loggerService },
      ],
    }).compile();

    service = module.get<YoutubeAnalyticsService>(YoutubeAnalyticsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return channel details on success', async () => {
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            brandingSettings: {
              channel: { keywords: 'test' },
              image: { bannerExternalUrl: 'https://example.com/banner.jpg' },
            },
            id: 'UCtest123',
            snippet: {
              country: 'US',
              customUrl: '@testchannel',
              defaultLanguage: 'en',
              description: 'A test channel',
              publishedAt: '2020-01-01T00:00:00Z',
              thumbnails: { default: { url: 'https://example.com/thumb.jpg' } },
              title: 'Test Channel',
            },
            statistics: {
              hiddenSubscriberCount: false,
              subscriberCount: '500',
              videoCount: '50',
              viewCount: '1000',
            },
          },
        ],
      },
    });

    const details = await service.getChannelDetails('org-1', 'brand-1');

    expect(details).toEqual(
      expect.objectContaining({
        description: 'A test channel',
        id: 'UCtest123',
        statistics: expect.objectContaining({
          subscriberCount: 500,
          videoCount: 50,
          viewCount: 1000,
        }),
        title: 'Test Channel',
      }),
    );
    expect(authService.refreshToken).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      undefined,
    );
  });

  it('requests up to 50 channels and warns when the account has more than one', async () => {
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            brandingSettings: { channel: {}, image: {} },
            id: 'UCfirst',
            snippet: {
              customUrl: '@first',
              thumbnails: {},
              title: 'First Channel',
            },
            statistics: {},
          },
          {
            brandingSettings: { channel: {}, image: {} },
            id: 'UCsecond',
            snippet: {
              customUrl: '@second',
              thumbnails: {},
              title: 'Second Channel',
            },
            statistics: {},
          },
        ],
      },
    });

    const details = await service.getChannelDetails('org-1', 'brand-1');

    expect(mockChannelsList).toHaveBeenCalledWith(
      expect.objectContaining({ maxResults: 50, mine: true }),
    );
    expect((details as { id: string }).id).toBe('UCfirst');
    expect(loggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('multiple channels found'),
      expect.objectContaining({
        channelCount: 2,
        channels: [
          { id: 'UCfirst', title: 'First Channel' },
          { id: 'UCsecond', title: 'Second Channel' },
        ],
      }),
    );
  });

  it.each([{ items: [] }, {}])(
    'reports an account without a channel as a missing channel, not a fault: %j',
    async (data) => {
      mockChannelsList.mockResolvedValueOnce({ data });

      await expect(
        service.getChannelDetails('org-1', 'brand-1'),
      ).rejects.toBeInstanceOf(YoutubeChannelMissingError);

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('found no channel'),
        { organizationId: 'org-1' },
      );
    },
  );

  it('keeps a provider failure distinct from a missing channel', async () => {
    const providerError = {
      response: {
        data: {
          error: { code: 403, errors: [{ reason: 'quotaExceeded' }] },
        },
        status: 403,
      },
    };
    mockChannelsList.mockRejectedValueOnce(providerError);

    await expect(service.getChannelDetails('org-1', 'brand-1')).rejects.toBe(
      providerError,
    );

    expect(loggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('failed'),
      { httpStatus: 403, providerReason: 'quotaExceeded' },
    );
  });

  it('should throw when snippet/statistics/branding is missing', async () => {
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            brandingSettings: null,
            id: 'UCtest',
            snippet: null,
            statistics: null,
          },
        ],
      },
    });

    await expect(service.getChannelDetails('org-1', 'brand-1')).rejects.toThrow(
      'Failed to get channel details',
    );
  });

  it('should use pre-supplied auth when passed as third argument (non-boolean)', async () => {
    const customAuth = { credentials: { access_token: 'custom-token' } };
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            brandingSettings: { channel: {}, image: {} },
            id: 'UC-custom',
            snippet: { description: '', thumbnails: {}, title: 'Custom' },
            statistics: {
              subscriberCount: '0',
              videoCount: '0',
              viewCount: '0',
            },
          },
        ],
      },
    });

    await service.getChannelDetails('org-1', 'brand-1', customAuth);

    // Should NOT call refreshToken when auth is provided directly
    expect(authService.refreshToken).not.toHaveBeenCalled();
    expect(mockChannelsList).toHaveBeenCalledWith(
      expect.objectContaining({ auth: customAuth }),
    );
  });

  it('should call refreshToken when boolean passed as third argument', async () => {
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [
          {
            brandingSettings: { channel: {}, image: {} },
            id: 'UC-bool',
            snippet: { description: '', thumbnails: {}, title: 'Bool' },
            statistics: {
              subscriberCount: '0',
              videoCount: '0',
              viewCount: '0',
            },
          },
        ],
      },
    });

    await service.getChannelDetails('org-1', 'brand-1', true);

    expect(authService.refreshToken).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      undefined,
    );
  });

  it('should return stats for a single video', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT5M30S' },
            id: 'vid-1',
            snippet: {},
            statistics: {
              commentCount: '10',
              favoriteCount: '5',
              likeCount: '50',
              viewCount: '1000',
            },
          },
        ],
      },
    });

    const result = await service.getMediaAnalytics(
      'org-1',
      'brand-1',
      'vid-1',
      'credential-1',
    );

    expect(result).toEqual(
      expect.objectContaining({
        comments: 10,
        duration: 330,
        likes: 50,
        mediaType: 'video',
        views: 1000,
      }),
    );
  });

  it('should throw when video stats not found for single video call', async () => {
    mockVideosList.mockResolvedValueOnce({ data: { items: [] } });

    await expect(
      service.getMediaAnalytics(
        'org-1',
        'brand-1',
        'vid-missing',
        'credential-1',
      ),
    ).rejects.toThrow('Statistics not found');
  });

  it.each([
    ['its own channel', 'channel-1', true],
    ['another channel', 'channel-2', false],
  ])('trusts a login that opens %s', async (_name, id, isReadable) => {
    mockChannelsList.mockResolvedValueOnce({
      data: {
        items: [{ brandingSettings: {}, id, snippet: {}, statistics: {} }],
      },
    });

    await expect(
      service.isAccountReadable('org-1', 'brand-1', 'credential-1'),
    ).resolves.toBe(isReadable);
    expect(authService.refreshToken).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'credential-1',
    );
  });

  it('does not trust a login that was refused', async () => {
    mockChannelsList.mockRejectedValueOnce(new Error('revoked'));

    await expect(
      service.isAccountReadable('org-1', 'brand-1', 'credential-1'),
    ).resolves.toBe(false);
  });

  it('reports the videos YouTube left out, but not one without statistics', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: { items: [{ id: 'processing' }] },
    });

    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      ['processing', 'gone'],
      'credential-1',
    );

    expect(result.size).toBe(0);
    expect([...result.missingIds]).toEqual(['gone']);
  });

  it('should return empty map for empty videoIds array', async () => {
    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      [],
      'credential-1',
    );
    expect(result.size).toBe(0);
  });

  it('should throw when more than 50 video IDs are provided', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `vid-${i}`);
    await expect(
      service.getMediaAnalyticsBatch('org-1', 'brand-1', ids, 'credential-1'),
    ).rejects.toThrow('YouTube API supports maximum 50 video IDs per request');
  });

  it('should classify videos <= 60s as "short"', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT45S' },
            id: 'short-vid',
            snippet: {},
            statistics: {
              commentCount: '3',
              favoriteCount: '0',
              likeCount: '20',
              viewCount: '500',
            },
          },
        ],
      },
    });

    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      ['short-vid'],
      'credential-1',
    );
    const stats = result.get('short-vid') as IYouTubeVideoStats;
    expect(stats.mediaType).toBe('short');
    expect(stats.duration).toBe(45);
  });

  it('should classify videos > 60s as "video"', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT2H15M10S' },
            id: 'long-vid',
            snippet: {},
            statistics: {
              commentCount: '30',
              favoriteCount: '0',
              likeCount: '100',
              viewCount: '2000',
            },
          },
        ],
      },
    });

    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      ['long-vid'],
      'credential-1',
    );
    const stats = result.get('long-vid') as IYouTubeVideoStats;
    expect(stats.mediaType).toBe('video');
    expect(stats.duration).toBe(2 * 3600 + 15 * 60 + 10);
  });

  it('returns the counters and calculates no engagement rate', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: { duration: 'PT3M' },
            id: 'eng-vid',
            snippet: {},
            statistics: {
              commentCount: '30',
              favoriteCount: '20',
              likeCount: '50',
              viewCount: '1000',
            },
          },
        ],
      },
    });

    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      ['eng-vid'],
      'credential-1',
    );
    const stats = result.get('eng-vid') as IYouTubeVideoStats;
    expect(stats).toMatchObject({ comments: 30, likes: 50, views: 1000 });
    expect(stats.engagementRate).toBeUndefined();
  });

  it('should skip items without id or statistics', async () => {
    mockVideosList.mockResolvedValueOnce({
      data: {
        items: [
          {
            contentDetails: {},
            id: null,
            snippet: {},
            statistics: { viewCount: '100' },
          },
          {
            contentDetails: { duration: 'PT2M' },
            id: 'valid',
            snippet: {},
            statistics: {
              commentCount: '5',
              favoriteCount: '0',
              likeCount: '10',
              viewCount: '200',
            },
          },
        ],
      },
    });

    const result = await service.getMediaAnalyticsBatch(
      'org-1',
      'brand-1',
      ['valid'],
      'credential-1',
    );
    expect(result.size).toBe(1);
    expect(result.has('valid')).toBe(true);
  });

  it('should rethrow API errors from getMediaAnalyticsBatch', async () => {
    mockVideosList.mockRejectedValueOnce(new Error('API rate limit'));

    await expect(
      service.getMediaAnalyticsBatch(
        'org-1',
        'brand-1',
        ['vid-1'],
        'credential-1',
      ),
    ).rejects.toThrow('API rate limit');
    expect(loggerService.error).toHaveBeenCalled();
  });
});
