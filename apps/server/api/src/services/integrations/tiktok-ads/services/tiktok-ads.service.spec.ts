import { TikTokAdsAuthorizationError } from '@api/services/integrations/tiktok-ads/utils/tiktok-ads-authorization.error';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';
import type { Mocked } from 'vitest';
import { TikTokAdsService } from './tiktok-ads.service';

const ACCESS_TOKEN = 'test-access-token';
const ADVERTISER_ID = 'adv-123456';

const makeApiResponse = <T>(data: T, code = 0) => ({
  data: {
    code,
    data,
    message: code === 0 ? 'OK' : 'Error',
    request_id: 'req-abc',
  },
});

describe('TikTokAdsService', () => {
  let service: TikTokAdsService;
  let httpService: {
    get: ReturnType<typeof vi.fn>;
    post: ReturnType<typeof vi.fn>;
  };
  let logger: Mocked<LoggerService>;

  beforeEach(async () => {
    httpService = { get: vi.fn(), post: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TikTokAdsService,
        {
          provide: HttpService,
          useValue: httpService,
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TikTokAdsService>(TikTokAdsService);
    logger = module.get(LoggerService);

    // Default: no rate-limit wait — patch lastRequestTime to well in the past
    (service as unknown as { lastRequestTime: number }).lastRequestTime = 0;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getAdAccounts', () => {
    it('reads nothing for a credential without an advertiser', async () => {
      await expect(service.getAdAccounts(ACCESS_TOKEN, [])).resolves.toEqual(
        [],
      );
    });

    it.each([40102, 40104])(
      'treats code %i as a token to reconnect',
      async (code) => {
        httpService.get.mockReturnValue(of(makeApiResponse({}, code)));

        await expect(
          service.getAdAccounts(ACCESS_TOKEN, ['advertiser-1']),
        ).rejects.toBeInstanceOf(TikTokAdsAuthorizationError);
      },
    );

    it('reports a revoked access token as a reconnect warning, not an error', async () => {
      httpService.get.mockReturnValue(
        of({
          data: {
            code: 40105,
            data: {},
            message: 'Access token is incorrect or has been revoked.',
            request_id: 'req-revoked',
          },
        }),
      );

      const failure = await service
        .getAdAccounts(ACCESS_TOKEN, ['advertiser-1'])
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(TikTokAdsAuthorizationError);
      expect(failure).toMatchObject({ code: 40105, requestId: 'req-revoked' });
      expect(String(failure)).not.toContain(ACCESS_TOKEN);
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should throw and log error when API returns non-zero code', async () => {
      httpService.get.mockReturnValue(of(makeApiResponse({}, 40001)));
      await expect(
        service.getAdAccounts(ACCESS_TOKEN, ['advertiser-1']),
      ).rejects.toThrow('TikTok API error 40001');
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('createCampaign', () => {
    it('should return campaign_id from API', async () => {
      httpService.post.mockReturnValue(
        of(makeApiResponse({ campaign_id: 'new-camp-99' })),
      );

      const id = await service.createCampaign(ACCESS_TOKEN, ADVERTISER_ID, {
        budget: 100,
        budgetMode: 'LIFETIME',
        campaignName: 'Summer Blast',
        objectiveType: 'VIDEO_VIEWS',
      });

      expect(id).toBe('new-camp-99');
      expect(logger.log).toHaveBeenCalled();
    });

    it('should convert budget to micros before sending', async () => {
      httpService.post.mockReturnValue(
        of(makeApiResponse({ campaign_id: 'camp-x' })),
      );

      await service.createCampaign(ACCESS_TOKEN, ADVERTISER_ID, {
        budget: 25.5,
        budgetMode: 'DAILY',
        campaignName: 'Test',
        objectiveType: 'REACH',
      });

      const [, body] = httpService.post.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(body.budget).toBe(25_500_000);
    });

    it('should propagate errors from http layer', async () => {
      httpService.post.mockReturnValue(of(makeApiResponse({}, 40100)));
      await expect(
        service.createCampaign(ACCESS_TOKEN, ADVERTISER_ID, {
          budgetMode: 'DAILY',
          campaignName: 'Fail',
          objectiveType: 'REACH',
        }),
      ).rejects.toThrow('TikTok API error');
    });
  });

  describe('pauseCampaign', () => {
    it('should post DISABLE status update', async () => {
      httpService.post.mockReturnValue(of(makeApiResponse({})));

      await service.pauseCampaign(ACCESS_TOKEN, ADVERTISER_ID, 'camp-1');

      const [url, body] = httpService.post.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(url).toContain('campaign/status/update');
      expect(body).toMatchObject({
        campaign_ids: ['camp-1'],
        opt_status: 'DISABLE',
      });
    });
  });

  describe('uploadImage', () => {
    it('should return imageId and imageUrl', async () => {
      httpService.post.mockReturnValue(
        of(
          makeApiResponse({
            id: 'img-99',
            image_url: 'https://cdn.example.com/img.jpg',
          }),
        ),
      );

      const result = await service.uploadImage(
        ACCESS_TOKEN,
        ADVERTISER_ID,
        'https://source.example.com/img.jpg',
      );

      expect(result).toEqual({
        imageId: 'img-99',
        imageUrl: 'https://cdn.example.com/img.jpg',
      });
    });
  });

  describe('uploadVideo', () => {
    it('should return videoId', async () => {
      httpService.post.mockReturnValue(
        of(makeApiResponse({ video_id: 'vid-55' })),
      );

      const result = await service.uploadVideo(
        ACCESS_TOKEN,
        ADVERTISER_ID,
        'https://source.example.com/vid.mp4',
      );

      expect(result).toEqual({ videoId: 'vid-55' });
    });
  });
});
