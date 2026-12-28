import { UPLOAD_HTTP_TIMEOUT_MS } from '@api/constants/http-timeout.constant';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { ApifyBaseService } from '@api/services/integrations/apify/services/modules/apify-base.service';
import {
  ApifyActorRunTimeoutException,
  ApifyActorUnavailableException,
} from '@api/services/integrations/apify/utils/apify-actor-availability.util';
import { runWithApifyCaller } from '@api/services/integrations/apify/utils/apify-caller.context';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { HttpService } from '@nestjs/axios';
import { ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';

// The unit setup replaces axios, so isAxiosError would never recognise an error.
vi.unmock('axios');

const ACCOUNT_LIMIT_ERROR = {
  isAxiosError: true,
  message: 'Request failed with status code 403',
  name: 'AxiosError',
  response: {
    data: {
      error: {
        message: 'Monthly usage hard limit exceeded',
        type: 'platform-feature-disabled',
      },
    },
    status: 403,
  },
};

describe('ApifyBaseService', () => {
  const alerts: string[] = [];
  let service: ApifyBaseService;
  let httpService: Record<string, ReturnType<typeof vi.fn>>;
  let configService: { get: ReturnType<typeof vi.fn> };
  let byokFactory: Record<string, ReturnType<typeof vi.fn>>;
  let loggerService: MockLogger;

  beforeEach(() => {
    configService = {
      get: vi.fn((key: string) =>
        key === 'APIFY_API_TOKEN' ? 'test-token' : undefined,
      ),
    };

    httpService = {
      get: vi.fn(),
      post: vi.fn(),
    };

    byokFactory = {
      resolveProvider: vi.fn().mockResolvedValue({
        apiKey: null,
        source: 'hosted',
      }),
    };

    loggerService = createMockLogger();

    alerts.length = 0;
    service = new ApifyBaseService(
      asConfigService(configService),
      loggerService,
      httpService as unknown as HttpService,
      byokFactory as unknown as ByokProviderFactoryService,
      undefined,
      undefined,
      {
        refused: () => alerts.push('refused'),
        recovered: () => alerts.push('accepted'),
        llmFailure: vi.fn(),
      },
    );
  });

  afterEach(() => vi.clearAllMocks());

  it('records accepted hosted research runs only', () => {
    for (const scope of ['byok:org', 'hosted'])
      service.logRunStarted({ scope, actorId: 'actor', runId: 'run' });
    expect(alerts).toEqual(['accepted']);
  });

  it('keeps polling account limits out of the submission alert', async () => {
    httpService.post.mockReturnValue(
      of({ data: { data: { id: 'run', defaultDatasetId: 'ds' } } }),
    );
    httpService.get.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));
    await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
    expect(alerts).toEqual(['accepted']);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('getApiToken returns token from config', () => {
    expect(service.getApiToken()).toBe('test-token');
  });

  it('getApiToken returns null when not configured', () => {
    configService.get.mockReturnValue(undefined);
    expect(service.getApiToken()).toBeNull();
  });

  it('runActor returns empty array when no token configured', async () => {
    configService.get.mockReturnValue(undefined);
    const result = await service.runActor('some/actor', {});
    expect(result).toEqual([]);
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it('blocks an unregistered actor from using the hosted token in production', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'APIFY_API_TOKEN') return 'test-token';
      if (key === 'NODE_ENV') return 'production';
      return undefined;
    });

    await expect(service.runActor('unknown/paid-actor', {})).rejects.toThrow(
      'not registered for hosted production execution',
    );
    expect(httpService.post).not.toHaveBeenCalled();
  });

  it.each(['streamers/youtube-scraper', 'streamers/youtube-channel-scraper'])(
    'blocks the YouTube scraper %s with the hosted token in production',
    async (actorId) => {
      configService.get.mockImplementation((key: string) => {
        if (key === 'APIFY_API_TOKEN') return 'test-token';
        if (key === 'NODE_ENV') return 'production';
        return undefined;
      });

      await expect(service.runActor(actorId, {})).rejects.toThrow(
        'not registered for hosted production execution',
      );
      expect(httpService.post).not.toHaveBeenCalled();
    },
  );

  it('allows a registered actor through the governed production boundary', async () => {
    configService.get.mockImplementation((key: string) => {
      if (key === 'APIFY_API_TOKEN') return 'test-token';
      if (key === 'NODE_ENV') return 'production';
      return undefined;
    });
    httpService.post.mockReturnValue(
      of({
        data: {
          data: {
            defaultDatasetId: 'ds-1',
            id: 'run-1',
            status: 'RUNNING',
          },
        },
      }),
    );
    httpService.get
      .mockReturnValueOnce(
        of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
      )
      .mockReturnValueOnce(of({ data: [] }));

    await expect(
      service.runActor('clockworks/tiktok-scraper', {}),
    ).resolves.toEqual([]);
    expect(httpService.post).toHaveBeenCalledTimes(1);
  });

  it('runActor executes actor and returns dataset items', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          data: {
            defaultDatasetId: 'ds-1',
            id: 'run-1',
            status: 'RUNNING',
          },
        },
      }),
    );

    // waitForRun poll returns SUCCEEDED
    httpService.get
      .mockReturnValueOnce(
        of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
      )
      // dataset items
      .mockReturnValueOnce(of({ data: [{ title: 'Video 1' }] }));

    const result = await service.runActor<{ title: string }>('test/actor', {
      query: 'test',
    });
    expect(result).toEqual([{ title: 'Video 1' }]);
    expect(httpService.post).toHaveBeenCalledWith(
      'https://api.apify.com/v2/acts/test~actor/runs',
      { query: 'test' },
      {
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        validateStatus: expect.any(Function),
      },
    );
    expect(httpService.get).toHaveBeenNthCalledWith(
      1,
      'https://api.apify.com/v2/actor-runs/run-1',
      {
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
      },
    );
    expect(httpService.get).toHaveBeenNthCalledWith(
      2,
      'https://api.apify.com/v2/datasets/ds-1/items',
      {
        headers: {
          Authorization: 'Bearer test-token',
          'Content-Type': 'application/json',
        },
        timeout: UPLOAD_HTTP_TIMEOUT_MS,
      },
    );
  });

  it('runActor throws when actor run fails', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          data: { defaultDatasetId: 'ds-1', id: 'run-1', status: 'RUNNING' },
        },
      }),
    );
    httpService.get.mockReturnValue(
      of({
        data: {
          data: { id: 'run-1', status: 'FAILED', usageTotalUsd: 0.004 },
        },
      }),
    );

    const execution = service.runActor('test/actor', {});
    await expect(execution).rejects.toThrow(
      'Actor run run-1 ended with status: FAILED',
    );
    await expect(execution).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('starts the actor without an app-side per-run charge cap', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          data: {
            defaultDatasetId: 'ds-1',
            id: 'run-1',
            status: 'RUNNING',
          },
        },
      }),
    );
    httpService.get
      .mockReturnValueOnce(
        of({
          data: {
            data: {
              id: 'run-1',
              status: 'SUCCEEDED',
              usageTotalUsd: 0.012,
            },
          },
        }),
      )
      .mockReturnValueOnce(of({ data: [] }));

    await service.runActor('test/actor', {});

    expect(httpService.post).toHaveBeenCalledWith(
      'https://api.apify.com/v2/acts/test~actor/runs',
      {},
      expect.anything(),
    );
  });

  it('resolveCollectionToken prefers the byok key when available', async () => {
    byokFactory.resolveProvider.mockResolvedValue({
      apiKey: 'byok-key',
      source: 'byok',
    });

    await expect(
      service.resolveCollectionToken('org-1', 'prefer-byok'),
    ).resolves.toEqual({ source: 'byok', token: 'byok-key' });
  });

  it('runActor preserves already-normalized owner actor identifiers', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          data: {
            defaultDatasetId: 'ds-1',
            id: 'run-1',
            status: 'RUNNING',
          },
        },
      }),
    );
    httpService.get
      .mockReturnValueOnce(
        of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
      )
      .mockReturnValueOnce(of({ data: [] }));

    await service.runActor('owner~actor-name', {});

    expect(httpService.post).toHaveBeenCalledWith(
      'https://api.apify.com/v2/acts/owner~actor-name/runs',
      {},
      expect.anything(),
    );
  });

  it('runActor preserves opaque actor ids', async () => {
    httpService.post.mockReturnValue(
      of({
        data: {
          data: {
            defaultDatasetId: 'ds-1',
            id: 'run-1',
            status: 'RUNNING',
          },
        },
      }),
    );
    httpService.get
      .mockReturnValueOnce(
        of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
      )
      .mockReturnValueOnce(of({ data: [] }));

    await service.runActor('asadasd1234ABCD', {});

    expect(httpService.post).toHaveBeenCalledWith(
      'https://api.apify.com/v2/acts/asadasd1234ABCD/runs',
      {},
      expect.anything(),
    );
  });

  it('resolveCollectionToken returns nothing when no token from any source', async () => {
    configService.get.mockReturnValue(undefined);
    byokFactory.resolveProvider.mockResolvedValue({
      apiKey: null,
      source: 'hosted',
    });

    await expect(
      service.resolveCollectionToken('org-1', 'prefer-byok'),
    ).resolves.toBeNull();
  });

  it('calculateEngagementMetrics computes correct values', () => {
    const metrics = service.calculateEngagementMetrics(
      10000, // views
      500, // likes
      100, // comments
      50, // shares
      new Date(Date.now() - 24 * 60 * 60 * 1000), // 24h ago
    );
    expect(metrics.engagementRate).toBeGreaterThan(0);
    expect(metrics.velocity).toBeGreaterThan(0);
    expect(metrics.viralScore).toBeGreaterThan(0);
  });

  it('calculateEngagementMetrics handles zero views', () => {
    const metrics = service.calculateEngagementMetrics(0, 0, 0, 0);
    expect(metrics.engagementRate).toBe(0);
    expect(metrics.viralScore).toBeGreaterThanOrEqual(0);
  });

  it('calculateViralityScore returns value between 0 and 100', () => {
    const score = service.calculateViralityScore(1000000, 50000);
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(100);
  });

  it('keeps order-of-magnitude hashtag signals distinguishable', () => {
    const scores = [
      service.calculateViralityScore(100_000, 2_000),
      service.calculateViralityScore(1_000_000, 20_000),
      service.calculateViralityScore(10_000_000, 200_000),
      service.calculateViralityScore(50_000_000, 1_000_000),
    ];

    expect(scores).toEqual([55, 68, 82, 91]);
    expect(scores[1]).toBeLessThan(70);
    expect(scores[2]).toBeGreaterThanOrEqual(70);
  });

  it('calibrates video scores so the default threshold rejects weak trends', () => {
    const now = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
    const fixtures = [
      { engagementRate: 5, velocity: 1_000, views: 100_000 },
      { engagementRate: 8, velocity: 10_000, views: 1_000_000 },
      { engagementRate: 10, velocity: 50_000, views: 10_000_000 },
      { engagementRate: 15, velocity: 250_000, views: 50_000_000 },
    ];

    const scores = fixtures.map(({ engagementRate, velocity, views }) => {
      const hoursOld = views / velocity;
      return service.calculateEngagementMetrics(
        views,
        (views * engagementRate) / 100,
        0,
        0,
        new Date(now - hoursOld * 60 * 60 * 1_000),
      ).viralScore;
    });

    nowSpy.mockRestore();
    expect(scores[0]).toBe(46);
    expect(scores[1]).toBe(60);
    expect(scores[2]).toBeGreaterThanOrEqual(70);
    expect(scores[2]).toBeLessThan(72);
    expect(scores[3]).toBe(83);
  });

  it('treats invalid or negative scoring inputs as zero signal', () => {
    expect(
      service.calculateViralityScore(Number.NaN, Number.POSITIVE_INFINITY),
    ).toBe(0);
    expect(service.calculateViralityScore(-1, -1)).toBe(0);
    expect(service.calculateEngagementMetrics(-1, -1, -1, -1).viralScore).toBe(
      0,
    );
  });

  it('calculateGrowthRate with previous value', () => {
    expect(service.calculateGrowthRate(150, 100)).toBe(50);
    expect(service.calculateGrowthRate(50, 100)).toBe(-50);
  });

  it('calculateGrowthRate with previous zero', () => {
    expect(service.calculateGrowthRate(100, 0)).toBe(100);
    expect(service.calculateGrowthRate(0, 0)).toBe(0);
  });

  it('calculateGrowthRate without previous uses thresholds', () => {
    expect(service.calculateGrowthRate(500)).toBe(10);
    expect(service.calculateGrowthRate(50000)).toBe(45);
    expect(service.calculateGrowthRate(0)).toBe(0);
  });

  it('extractHashtags finds hashtags in text', () => {
    expect(
      service.extractHashtags('Check out #viral #trending content'),
    ).toEqual(['viral', 'trending']);
    expect(service.extractHashtags('No hashtags here')).toEqual([]);
  });

  it('ACTORS contains expected platform keys', () => {
    expect(service.ACTORS.TWITTER_TRENDS).toBeDefined();
    expect(service.ACTORS.INSTAGRAM_SCRAPER).toBeDefined();
  });

  describe('Apify account usage limit', () => {
    let nowSpy: ReturnType<typeof vi.spyOn>;
    let now: number;

    beforeEach(() => {
      now = 1_700_000_000_000;
      nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      nowSpy.mockRestore();
    });

    it('logs an actionable account-limit error instead of an anonymous request failure', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();

      const messages = loggerService.error.mock.calls.map(
        (call: unknown[]) => call[0] as string,
      );
      expect(
        messages.some(
          (message) =>
            message.includes('Monthly usage hard limit exceeded') &&
            message.includes('suspended'),
        ),
      ).toBe(true);
    });

    it('stops issuing doomed hosted calls while the account limit is active', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      expect(httpService.post).toHaveBeenCalledTimes(1);

      await expect(service.runActor('other/actor', {})).rejects.toThrow(
        /Apify/i,
      );
      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('retries once the suspension window has elapsed', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      expect(httpService.post).toHaveBeenCalledTimes(1);

      now += ApifyBaseService.ACCOUNT_LIMIT_SUSPENSION_MS + 1;

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      expect(httpService.post).toHaveBeenCalledTimes(2);
    });

    it('does not suspend on failures that are not account limits', async () => {
      httpService.post.mockReturnValue(
        throwError(() => ({
          isAxiosError: true,
          message: 'Request failed with status code 500',
          name: 'AxiosError',
          response: { status: 500 },
        })),
      );

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();

      expect(httpService.post).toHaveBeenCalledTimes(2);
    });

    it('holds a payment refusal only for the affected actor and retries after expiry', async () => {
      httpService.post.mockReturnValue(
        of({ status: 402, data: { error: { message: 'private detail' } } }),
      );
      for (const actor of ['test/actor', 'test/actor', 'test/other']) {
        await expect(service.runActor(actor, {})).rejects.toMatchObject({
          isNotFound: false,
        });
      }
      expect(httpService.post).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(loggerService.warn.mock.calls)).not.toContain(
        'private detail',
      );
      now += 15 * 60 * 1000 + 1;
      await expect(service.runActor('test/actor', {})).rejects.toMatchObject({
        isNotFound: false,
      });
      expect(httpService.post).toHaveBeenCalledTimes(3);
    });

    it('suspends the token across actors only on an explicit 402 account limit', async () => {
      httpService.post.mockReturnValue(
        of({
          status: 402,
          data: {
            error: {
              type: 'monthly-usage-hard-limit-exceeded',
              message: 'private detail',
            },
          },
        }),
      );
      await expect(service.runActor('test/actor', {})).rejects.toThrow();
      await expect(service.runActor('test/other', {})).rejects.toThrow(
        /suspended/i,
      );
      expect(httpService.post).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(loggerService.error.mock.calls)).not.toContain(
        'private detail',
      );
    });

    describe('actor-start 404', () => {
      const NOT_FOUND_RESPONSE = {
        data: {
          error: { message: 'Actor was not found', type: 'record-not-found' },
        },
        status: 404,
      };

      it('reports a safe unavailable-actor failure without an error-level log', async () => {
        httpService.post.mockReturnValue(of(NOT_FOUND_RESPONSE));

        const execution = service.runActor('test/actor', {});

        await expect(execution).rejects.toThrow(
          /^Apify actor for an unregistered actor is unavailable/,
        );
        await expect(execution).rejects.toBeInstanceOf(
          ServiceUnavailableException,
        );
        expect(loggerService.error).not.toHaveBeenCalled();
        expect(loggerService.warn).toHaveBeenCalledTimes(1);
      });

      it('marks a 404 as a missing actor, on the first call and while it is held off', async () => {
        httpService.post.mockReturnValue(of(NOT_FOUND_RESPONSE));

        const first = await service.runActor('test/actor', {}).catch((e) => e);
        const held = await service.runActor('test/actor', {}).catch((e) => e);

        expect(first).toMatchObject({ isNotFound: true });
        expect(held).toMatchObject({ isNotFound: true });
      });

      it('lets success and classified refusals through the shared interceptor', async () => {
        httpService.post.mockReturnValue(of(NOT_FOUND_RESPONSE));
        await expect(service.runActor('test/actor', {})).rejects.toBeDefined();

        const config = httpService.post.mock.calls[0][2] as {
          validateStatus: (status: number) => boolean;
        };
        expect(
          [200, 201, 402, 404, 401, 429, 500].map(config.validateStatus),
        ).toEqual([true, true, true, true, false, false, false]);
      });

      it('does not call the same unavailable actor again until the hold ends', async () => {
        httpService.post.mockReturnValue(of(NOT_FOUND_RESPONSE));

        await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
        await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
        expect(httpService.post).toHaveBeenCalledTimes(1);

        now += 60 * 60 * 1000 + 1;

        await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
        expect(httpService.post).toHaveBeenCalledTimes(2);
      });

      it('keeps other actors callable', async () => {
        httpService.post.mockReturnValueOnce(of(NOT_FOUND_RESPONSE));
        await expect(service.runActor('test/actor', {})).rejects.toBeDefined();

        httpService.post.mockReturnValue(
          of({
            data: {
              data: {
                defaultDatasetId: 'ds-1',
                id: 'run-1',
                status: 'RUNNING',
              },
            },
          }),
        );
        httpService.get
          .mockReturnValueOnce(
            of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
          )
          .mockReturnValueOnce(of({ data: [{ title: 'ok' }] }));

        await expect(service.runActor('other/actor', {})).resolves.toEqual([
          { title: 'ok' },
        ]);
      });
    });

    it('scopes a byok account limit to that organization only', async () => {
      service.recordCollectionFailure(
        'byok:org-1',
        'test/actor',
        ACCOUNT_LIMIT_ERROR,
      );

      await expect(
        service.assertCollectionAdmission('byok:org-1'),
      ).rejects.toThrow(/Apify/i);
      await expect(
        service.assertCollectionAdmission('byok:org-2'),
      ).resolves.toBeUndefined();
    });

    it('keeps byok organizations running when the hosted token hits its limit', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      expect(httpService.post).toHaveBeenCalledTimes(1);

      await expect(
        service.assertCollectionAdmission('byok:org-1'),
      ).resolves.toBeUndefined();
    });

    it('suspends the hosted scope when a collection on the hosted token hits its limit', async () => {
      service.recordCollectionFailure(
        'hosted',
        'test/actor',
        ACCOUNT_LIMIT_ERROR,
      );

      await expect(service.runActor('test/actor', {})).rejects.toThrow(
        /Apify/i,
      );
      expect(httpService.post).not.toHaveBeenCalled();
    });
  });

  describe('out-of-budget handling', () => {
    function createSharedCache() {
      const store = new Map<string, unknown>();
      return {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        set: vi.fn(async (key: string, value: unknown) => {
          store.set(key, value);
          return true;
        }),
      };
    }

    function createService(
      cache?: ReturnType<typeof createSharedCache>,
      recorder?: { dispatch: ReturnType<typeof vi.fn> },
    ) {
      return new ApifyBaseService(
        asConfigService(configService),
        loggerService,
        httpService as unknown as HttpService,
        byokFactory as unknown as ByokProviderFactoryService,
        cache as never,
        recorder as never,
      );
    }

    it('logs a refused call as one warning without an error stack', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));
      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      loggerService.error.mockClear();

      service.logFailure(
        'Twitter.searchTwitterTweets failed',
        ACCOUNT_LIMIT_ERROR,
      );

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        'Twitter.searchTwitterTweets failed (Apify refused the call: 403 platform-feature-disabled: Monthly usage hard limit exceeded)',
      );
    });

    it('logs a call held off by the suspension without an error', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));
      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      loggerService.error.mockClear();
      const heldOff = await service
        .runActor('other/actor', {})
        .catch((error: unknown) => error);

      service.logFailure('Twitter.searchTwitterTweets failed', heldOff);

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.debug).toHaveBeenCalledTimes(1);
    });

    it('logs a research run still pending recovery as a warning', () => {
      service.logFailure(
        'ApifyTikTokService.searchTikTokByQueries failed',
        new ServiceUnavailableException('research_collection_recovery_pending'),
      );

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledTimes(1);
    });

    it('still logs other failures as errors', () => {
      const failure = new Error('socket hang up');

      service.logFailure('Twitter.searchTwitterTweets failed', failure);

      expect(loggerService.error).toHaveBeenCalledWith(
        'Twitter.searchTwitterTweets failed',
        failure,
      );
    });

    it('lets a second process skip the probe once the first found the limit', async () => {
      const cache = createSharedCache();
      const first = createService(cache);
      const second = createService(cache);
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(first.runActor('test/actor', {})).rejects.toBeDefined();
      await expect(second.runActor('test/actor', {})).rejects.toThrow(
        /over its account usage limit/,
      );

      expect(httpService.post).toHaveBeenCalledTimes(1);
    });

    it('sends one operator alert naming Apify for a hosted limit', async () => {
      const recorder = { dispatch: vi.fn().mockResolvedValue(undefined) };
      const alerting = createService(createSharedCache(), recorder);
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(alerting.runActor('test/actor', {})).rejects.toBeDefined();
      await vi.waitFor(() =>
        expect(recorder.dispatch).toHaveBeenCalledTimes(1),
      );

      const input = recorder.dispatch.mock.calls[0][0];
      expect(input.topic).toBe('operator.alerts');
      expect(input.messages[0].message.payload.card.title).toBe(
        'Apify is out of budget',
      );
    });

    it('does not page operators for an exhausted byok account', async () => {
      const recorder = { dispatch: vi.fn().mockResolvedValue(undefined) };
      const alerting = createService(createSharedCache(), recorder);

      alerting.recordCollectionFailure(
        'byok:org-1',
        'test/actor',
        ACCOUNT_LIMIT_ERROR,
      );

      expect(recorder.dispatch).not.toHaveBeenCalled();
    });
  });

  describe('without app-side run caps', () => {
    it('starts every hosted run past the former hourly and daily caps', async () => {
      httpService.post.mockReturnValue(
        of({ data: { data: { defaultDatasetId: 'ds-1', id: 'run-1' } } }),
      );
      httpService.get.mockImplementation((url: string) =>
        url.includes('/datasets/')
          ? of({ data: [{ id: 'item-1' }] })
          : of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
      );

      for (let run = 0; run < 160; run += 1) {
        await runWithApifyCaller('test.runs', () =>
          service.runActor('test/actor', {}),
        );
      }

      expect(httpService.post).toHaveBeenCalledTimes(160);
      expect(loggerService.warn).not.toHaveBeenCalled();
    });

    it('stops calling Apify while the account-limit suspension is active', async () => {
      httpService.post.mockReturnValue(throwError(() => ACCOUNT_LIMIT_ERROR));

      await expect(service.runActor('test/actor', {})).rejects.toBeDefined();
      httpService.post.mockClear();

      await expect(service.runActor('test/actor', {})).rejects.toThrow(
        /Apify/i,
      );
      expect(httpService.post).not.toHaveBeenCalled();
    });
  });

  describe('a status check that fails while the run is going', () => {
    const failWith = (status?: number) =>
      throwError(() => ({
        isAxiosError: true,
        message: `Request failed with status code ${status}`,
        ...(status ? { response: { data: '<html></html>', status } } : {}),
      }));

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      httpService.post.mockReturnValue(
        of({
          data: {
            data: { defaultDatasetId: 'ds-1', id: 'run-1', status: 'RUNNING' },
          },
        }),
      );
    });

    afterEach(() => vi.useRealTimers());

    it.each([502, 429, 408, undefined])(
      'still returns the results of the run after a %s',
      async (status) => {
        httpService.get
          .mockReturnValueOnce(failWith(status))
          .mockReturnValueOnce(
            of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
          )
          .mockReturnValueOnce(of({ data: [{ id: 'video-1' }] }));

        const settled = service
          .runActor('test/actor', {})
          .catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(5000);

        expect(await settled).toEqual([{ id: 'video-1' }]);
        expect(loggerService.error).not.toHaveBeenCalled();
      },
    );

    it.each([401, 404])('ends the wait at once on a %s', async (status) => {
      httpService.get.mockReturnValueOnce(failWith(status));

      await expect(service.runActor('test/actor', {})).rejects.toMatchObject({
        response: { status },
      });
    });
  });

  describe('actor run overruns the wait budget', () => {
    const STARTED = of({
      data: {
        data: { defaultDatasetId: 'ds-1', id: 'run-1', status: 'RUNNING' },
      },
    });
    let nowSpy: ReturnType<typeof vi.spyOn>;
    let now: number;

    beforeEach(() => {
      now = 1_700_000_000_000;
      nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      httpService.post.mockImplementation((url: string) =>
        url.endsWith('/abort') ? of({ data: {}, status: 200 }) : STARTED,
      );
      // Every status poll reports a run that is still going, two minutes later.
      httpService.get.mockImplementation(() => {
        now += 130_000;
        return of({ data: { data: { id: 'run-1', status: 'RUNNING' } } });
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      nowSpy.mockRestore();
    });

    const runToTimeout = async () => {
      const execution = runWithApifyCaller('test.overrun', () =>
        service.runActor('test/actor', {}),
      );
      const settled = execution.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(5000);
      return settled;
    };

    it('aborts the run and reports a warning, not an error', async () => {
      const error = await runToTimeout();

      expect(error).toBeInstanceOf(ApifyActorRunTimeoutException);
      expect((error as Error).message).toBe(
        'Actor run run-1 timed out after 120000ms',
      );
      expect(httpService.post.mock.calls.map(([url]) => url)).toEqual([
        'https://api.apify.com/v2/acts/test~actor/runs',
        'https://api.apify.com/v2/actor-runs/run-1/abort',
      ]);
      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledTimes(1);
    });

    it('leaves the actor alone for the hold, then tries it again', async () => {
      await runToTimeout();

      const held = await service.runActor('test/actor', {}).catch((e) => e);
      expect(held).toBeInstanceOf(ApifyActorUnavailableException);
      // A slow actor is held off too, but it is not a missing one.
      expect(held).toMatchObject({ isNotFound: false });
      expect(httpService.post).toHaveBeenCalledTimes(2);

      now += 15 * 60 * 1000 + 1;
      const retried = await runToTimeout();
      expect(retried).toBeInstanceOf(ApifyActorRunTimeoutException);
      expect(httpService.post).toHaveBeenCalledTimes(4);
    });

    it('stops the run but keeps the actor usable when Apify stopped answering', async () => {
      const outage = {
        isAxiosError: true,
        message: 'Request failed with status code 502',
        response: { data: '<html></html>', status: 502 },
      };
      httpService.get.mockImplementationOnce(() => {
        now += 130_000;
        return throwError(() => outage);
      });

      expect(await runToTimeout()).toBe(outage);
      expect(httpService.post.mock.calls.map(([url]) => url)).toContain(
        'https://api.apify.com/v2/actor-runs/run-1/abort',
      );

      httpService.get
        .mockReturnValueOnce(
          of({ data: { data: { id: 'run-1', status: 'SUCCEEDED' } } }),
        )
        .mockReturnValueOnce(of({ data: [{ id: 'video-1' }] }));
      expect(await service.runActor('test/actor', {})).toEqual([
        { id: 'video-1' },
      ]);
    });

    it('still reports the timeout when the abort call fails', async () => {
      httpService.post.mockImplementation((url: string) =>
        url.endsWith('/abort')
          ? throwError(() => new Error('apify down'))
          : STARTED,
      );

      expect(await runToTimeout()).toBeInstanceOf(
        ApifyActorRunTimeoutException,
      );
      expect(loggerService.error).not.toHaveBeenCalled();
    });

    it('lets callers log the timeout as a warning', () => {
      service.logFailure(
        'caller failed',
        new ApifyActorRunTimeoutException('run-1', 120000),
      );

      expect(loggerService.error).not.toHaveBeenCalled();
      expect(loggerService.warn).toHaveBeenCalledWith(
        'caller failed skipped: Actor run run-1 timed out after 120000ms',
      );
    });
  });

  describe('caller attribution', () => {
    beforeEach(() => {
      httpService.post.mockReturnValue(
        of({ data: { data: { defaultDatasetId: 'ds-1', id: 'run-42' } } }),
      );
      httpService.get.mockImplementation((url: string) =>
        url.includes('/datasets/')
          ? of({ data: [] })
          : of({ data: { data: { id: 'run-42', status: 'SUCCEEDED' } } }),
      );
    });

    it('names the caller and the run id for a run started inside a named caller', async () => {
      await runWithApifyCaller('trends.fetch-global', () =>
        service.runActor('automation-lab/twitter-trends-scraper', {}),
      );

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining('started Apify run run-42'),
        expect.objectContaining({
          actorId: 'automation-lab/twitter-trends-scraper',
          caller: 'trends.fetch-global',
          runId: 'run-42',
        }),
      );
    });

    it('logs a run that finished with zero items as an empty run with its actor, caller and run id', async () => {
      await runWithApifyCaller('trends.fetch-global', () =>
        service.runActor('automation-lab/twitter-trends-scraper', {}),
      );

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('run run-42 returned zero items'),
        expect.objectContaining({
          actorId: 'automation-lab/twitter-trends-scraper',
          caller: 'trends.fetch-global',
          runId: 'run-42',
        }),
      );
    });

    it('logs no empty run when the dataset has items', async () => {
      httpService.get.mockImplementation((url: string) =>
        url.includes('/datasets/')
          ? of({ data: [{ id: 'item-1' }] })
          : of({ data: { data: { id: 'run-42', status: 'SUCCEEDED' } } }),
      );

      await runWithApifyCaller('trends.fetch-global', () =>
        service.runActor('automation-lab/twitter-trends-scraper', {}),
      );

      expect(loggerService.warn).not.toHaveBeenCalled();
    });

    it('warns about a run from an entry point that never named itself', async () => {
      await service.runActor('automation-lab/twitter-trends-scraper', {});

      expect(loggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('started Apify run run-42'),
        expect.objectContaining({ caller: 'unattributed', runId: 'run-42' }),
      );
    });

    it('logs the item count and cost when the run finishes', async () => {
      httpService.get.mockImplementation((url: string) =>
        url.includes('/datasets/')
          ? of({ data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] })
          : of({
              data: {
                data: {
                  id: 'run-42',
                  status: 'SUCCEEDED',
                  usageTotalUsd: 0.0912,
                },
              },
            }),
      );

      await runWithApifyCaller('trends.fetch-global', () =>
        service.runActor('automation-lab/twitter-trends-scraper', {}),
      );

      expect(loggerService.log).toHaveBeenCalledWith(
        expect.stringContaining(
          'run run-42 finished with status SUCCEEDED and 3 items',
        ),
        expect.objectContaining({
          actorId: 'automation-lab/twitter-trends-scraper',
          caller: 'trends.fetch-global',
          costUsd: 0.0912,
          items: 3,
          runId: 'run-42',
          scope: 'hosted',
        }),
      );
    });

    it('logs a run another path started once, with the same fields', () => {
      runWithApifyCaller('brand.niche', () => {
        service.logRunStarted({
          actorId: 'clockworks/tiktok-scraper',
          runId: 'run-7',
          scope: 'byok:org-1',
        });
      });

      expect(loggerService.log).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining('started Apify run run-7'),
        {
          actorId: 'clockworks/tiktok-scraper',
          caller: 'brand.niche',
          runId: 'run-7',
          scope: 'byok:org-1',
        },
      );
    });
  });
});
