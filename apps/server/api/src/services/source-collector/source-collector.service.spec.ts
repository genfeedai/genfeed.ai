import { SourceCollectionFailedException } from '@api/services/source-collector/source-collection-failed.exception';
import { SourceCollectorService } from '@api/services/source-collector/source-collector.service';
import type {
  SourceCollectContext,
  SourceCollectorFailure,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import { SocialSourcePlatform } from '@genfeedai/contracts';
import {
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('SourceCollectorService', () => {
  const logger = {
    log: vi.fn(),
    warn: vi.fn(),
  };

  const brandOAuth = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.TWITTER],
    canCollect: vi.fn(),
    collectPost: vi.fn(),
    collectTimeline: vi.fn(),
  };

  const appBearer = {
    name: 'app-bearer',
    platforms: [SocialSourcePlatform.TWITTER],
    canCollect: vi.fn(),
    collectList: vi.fn(),
    collectPost: vi.fn(),
    resolveListName: vi.fn(),
    collectTimeline: vi.fn(),
  };

  const apify = {
    name: 'apify',
    platforms: [
      SocialSourcePlatform.TWITTER,
      SocialSourcePlatform.INSTAGRAM,
      SocialSourcePlatform.TIKTOK,
      SocialSourcePlatform.LINKEDIN,
    ],
    canCollect: vi.fn(),
    collectPost: vi.fn(),
    collectTimeline: vi.fn(),
  };

  const instagramOfficial = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.INSTAGRAM],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const instagramBusinessDiscovery = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.INSTAGRAM],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const youtubeOfficial = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.YOUTUBE],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const youtubePublic = {
    name: 'app-api-key',
    platforms: [SocialSourcePlatform.YOUTUBE],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const linkedinOfficial = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.LINKEDIN],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const tiktokOfficial = {
    name: 'brand-oauth',
    platforms: [SocialSourcePlatform.TIKTOK],
    canCollect: vi.fn().mockResolvedValue(false),
    collectTimeline: vi.fn(),
  };

  const threadsKeywordSearch = { name: 'brand-oauth', search: vi.fn() };

  let service: SourceCollectorService;

  beforeEach(() => {
    vi.clearAllMocks();
    brandOAuth.collectTimeline.mockReset();
    appBearer.collectTimeline.mockReset();
    instagramOfficial.canCollect.mockResolvedValue(false);
    instagramBusinessDiscovery.canCollect.mockResolvedValue(false);
    tiktokOfficial.canCollect.mockResolvedValue(false);
    youtubeOfficial.canCollect.mockResolvedValue(false);
    youtubePublic.canCollect.mockResolvedValue(false);
    service = new SourceCollectorService(
      logger as never,
      brandOAuth as never,
      appBearer as never,
      instagramOfficial as never,
      instagramBusinessDiscovery as never,
      tiktokOfficial as never,
      youtubeOfficial as never,
      youtubePublic as never,
      linkedinOfficial as never,
      apify as never,
      threadsKeywordSearch as never,
    );
  });

  afterEach(() => vi.useRealTimers());

  it('timestamps the actual winning provider call and creates a new identity on recollection', async () => {
    vi.useFakeTimers();
    const started = new Date('2026-10-08T12:00:00Z');
    vi.setSystemTime(started);
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockImplementation(async () => {
      vi.setSystemTime(new Date(started.getTime() + 2500));
      return {
        handle: 'brand',
        platform: SocialSourcePlatform.TWITTER,
        provider: 'brand-oauth',
        posts: [],
      };
    });
    const context = {
      organizationId: 'org-a',
      brandId: 'brand-a',
      credentialId: 'credential-a',
      captureBreakoutEvidence: true,
    };
    const first = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'brand',
      context,
    );
    expect(first.breakoutAttempt).toMatchObject({
      organizationId: context.organizationId,
      brandId: context.brandId,
      credentialId: context.credentialId,
      platform: SocialSourcePlatform.TWITTER,
      provider: 'brand-oauth',
      requestStartedAt: started,
      receivedAt: new Date(started.getTime() + 2500),
    });
    const second = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'brand',
      context,
    );
    expect(first.breakoutAttempt?.sourceAttemptId).toMatch(/^[a-f0-9-]{36}$/);
    expect(second.breakoutAttempt?.sourceAttemptId).not.toBe(
      first.breakoutAttempt?.sourceAttemptId,
    );
    expect(first.breakoutAttempt).not.toHaveProperty('actorId');
  });

  it('retains fallback provenance and does not accept provider-supplied attempt authority', async () => {
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockRejectedValueOnce(
      new Error('OAuth unavailable'),
    );
    appBearer.canCollect.mockResolvedValue(true);
    appBearer.collectTimeline.mockResolvedValue({
      handle: 'brand',
      platform: SocialSourcePlatform.TWITTER,
      provider: 'app-bearer',
      posts: [],
      breakoutAttempt: { provider: 'brand-oauth', sourceAttemptId: 'forged' },
    });
    const context = {
      organizationId: 'org-a',
      brandId: 'brand-a',
      credentialId: 'credential-a',
      captureBreakoutEvidence: true,
    };
    const result = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'brand',
      context,
    );
    expect(result.breakoutAttempt?.provider).toBe('app-bearer');
    expect(result.breakoutAttempt?.sourceAttemptId).not.toBe('forged');
    const ordinary = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'brand',
      {},
    );
    expect(ordinary).not.toHaveProperty('breakoutAttempt');
  });

  it('does not capture unbound own-account requests missing an explicit credential', async () => {
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockResolvedValue({
      handle: 'brand',
      platform: SocialSourcePlatform.TWITTER,
      provider: 'brand-oauth',
      posts: [],
    });
    const result = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'brand',
      {
        organizationId: 'org-a',
        brandId: 'brand-a',
        captureBreakoutEvidence: true,
      },
    );
    expect(result).not.toHaveProperty('breakoutAttempt');
  });

  it('prefers the official own-account provider over Apify for Instagram', async () => {
    instagramOfficial.canCollect.mockResolvedValue(true);
    instagramOfficial.collectTimeline.mockResolvedValue({
      handle: 'brand',
      platform: SocialSourcePlatform.INSTAGRAM,
      posts: [
        {
          id: 'm1',
          text: 'own post',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
      ],
      provider: 'brand-oauth',
    });

    const result = await service.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'brand',
      { brandId: 'b1', credentialId: 'c1', organizationId: 'o1' },
    );

    expect(result.provider).toBe('brand-oauth');
    expect(apify.collectTimeline).not.toHaveBeenCalled();
  });

  it('tries Business Discovery before Apify for a non-own Instagram handle', async () => {
    instagramOfficial.canCollect.mockResolvedValue(false);
    instagramBusinessDiscovery.canCollect.mockResolvedValue(true);
    instagramBusinessDiscovery.collectTimeline.mockResolvedValue({
      handle: 'competitor',
      platform: SocialSourcePlatform.INSTAGRAM,
      posts: [
        {
          id: 'd1',
          text: 'competitor post',
          platform: SocialSourcePlatform.INSTAGRAM,
        },
      ],
      provider: 'brand-oauth',
    });

    const result = await service.collectTimeline(
      SocialSourcePlatform.INSTAGRAM,
      'competitor',
      { brandId: 'b1', organizationId: 'o1' },
    );

    expect(result.provider).toBe('brand-oauth');
    expect(result.posts[0].id).toBe('d1');
    expect(apify.collectTimeline).not.toHaveBeenCalled();
  });

  it('uses brand OAuth when available', async () => {
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockResolvedValue({
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      posts: [{ id: '1', text: 'hi', platform: SocialSourcePlatform.TWITTER }],
      provider: 'brand-oauth',
    });

    const result = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'openai',
      { brandId: 'b1', organizationId: 'o1' },
    );

    expect(result.provider).toBe('brand-oauth');
    expect(result.posts).toHaveLength(1);
    expect(appBearer.collectTimeline).not.toHaveBeenCalled();
  });

  it('falls through to app bearer when brand OAuth cannot collect', async () => {
    brandOAuth.canCollect.mockResolvedValue(false);
    appBearer.canCollect.mockResolvedValue(true);
    appBearer.collectTimeline.mockResolvedValue({
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      posts: [],
      provider: 'app-bearer',
    });

    const result = await service.collectTimeline(
      SocialSourcePlatform.TWITTER,
      'openai',
      {},
    );

    expect(result.provider).toBe('app-bearer');
  });

  it('throws when every provider fails', async () => {
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockRejectedValue(new Error('oauth down'));
    appBearer.canCollect.mockResolvedValue(true);
    appBearer.collectTimeline.mockRejectedValue(new Error('bearer down'));
    apify.canCollect.mockResolvedValue(true);
    apify.collectTimeline.mockRejectedValue(new Error('apify down'));

    await expect(
      service.collectTimeline(SocialSourcePlatform.TWITTER, 'x', {
        brandId: 'b',
        organizationId: 'o',
      }),
    ).rejects.toThrow(/All source collectors failed/);
  });

  describe('when every collector rejects access (#6419)', () => {
    function rejectXChain(apifyError: unknown) {
      brandOAuth.canCollect.mockResolvedValue(true);
      brandOAuth.collectTimeline.mockRejectedValue(
        Object.assign(new Error('Request failed with code 402'), {
          code: 402,
          data: { detail: 'secret-bearing provider body' },
        }),
      );
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectTimeline.mockRejectedValue(
        Object.assign(new Error('Request failed'), {
          response: { data: { title: 'Unauthorized' }, status: 401 },
        }),
      );
      apify.canCollect.mockResolvedValue(true);
      apify.collectTimeline.mockRejectedValue(apifyError);
    }

    it('fails as a 424 naming each provider class and status, without provider bodies', async () => {
      rejectXChain(
        Object.assign(new Error('Forbidden'), { response: { status: 403 } }),
      );

      const error = await service
        .collectTimeline(SocialSourcePlatform.TWITTER, 'creator', {})
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SourceCollectionFailedException);
      const failed = error as SourceCollectionFailedException;
      expect(failed.getStatus()).toBe(HttpStatus.FAILED_DEPENDENCY);
      expect(failed.failures).toEqual([
        { provider: 'brand-oauth', reason: 'payment_required', status: 402 },
        { provider: 'app-bearer', reason: 'unauthorized', status: 401 },
        { provider: 'apify', reason: 'forbidden', status: 403 },
      ]);
      expect(failed.message).toBe(
        'All source collectors failed for twitter/@creator: brand-oauth: quota or plan exhausted (402) | app-bearer: not authorized (401) | apify: access forbidden (403)',
      );
      expect(JSON.stringify(failed.getResponse())).not.toContain(
        'secret-bearing',
      );
    });

    it('stays a 5xx when any collector failed for an unknown reason', async () => {
      rejectXChain(new Error('socket hang up'));

      const error = await service
        .collectTimeline(SocialSourcePlatform.TWITTER, 'creator', {})
        .catch((caught: unknown) => caught);

      expect((error as SourceCollectionFailedException).getStatus()).toBe(
        HttpStatus.BAD_GATEWAY,
      );
    });

    it('reports a 424 when no collector is connected or configured', async () => {
      brandOAuth.canCollect.mockResolvedValue(false);
      appBearer.canCollect.mockResolvedValue(false);
      apify.canCollect.mockResolvedValue(false);

      const error = await service
        .collectTimeline(SocialSourcePlatform.TWITTER, 'creator', {})
        .catch((caught: unknown) => caught);

      expect((error as SourceCollectionFailedException).getStatus()).toBe(
        HttpStatus.FAILED_DEPENDENCY,
      );
      expect((error as Error).message).toContain(
        'no collector is connected or configured',
      );
    });
  });

  it('discards provider rows that do not have an external post id', async () => {
    apify.canCollect.mockResolvedValue(true);
    apify.collectTimeline.mockResolvedValue({
      handle: 'creator',
      platform: SocialSourcePlatform.TIKTOK,
      posts: [
        {
          id: undefined,
          platform: SocialSourcePlatform.TIKTOK,
          text: '',
        },
        {
          id: 'video-1',
          platform: SocialSourcePlatform.TIKTOK,
          text: 'valid video',
        },
      ],
      provider: 'apify',
    });

    const result = await service.collectTimeline(
      SocialSourcePlatform.TIKTOK,
      'creator',
      {},
    );

    expect(result.posts).toEqual([
      {
        id: 'video-1',
        platform: SocialSourcePlatform.TIKTOK,
        text: 'valid video',
      },
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      'SourceCollector discarded posts without ids',
      expect.objectContaining({ discardedCount: 1, provider: 'apify' }),
    );
  });

  describe('YouTube public collection (#5159)', () => {
    it('uses the registered YoutubePublicProvider for a public YouTube channel', async () => {
      youtubeOfficial.canCollect.mockResolvedValue(false);
      youtubePublic.canCollect.mockResolvedValue(true);
      youtubePublic.collectTimeline.mockResolvedValue({
        handle: 'creator',
        platform: SocialSourcePlatform.YOUTUBE,
        posts: [
          {
            id: 'v1',
            platform: SocialSourcePlatform.YOUTUBE,
            text: 'upload',
          },
        ],
        provider: 'app-api-key',
      });

      const result = await service.collectTimeline(
        SocialSourcePlatform.YOUTUBE,
        'creator',
        {},
      );

      expect(result.provider).toBe('app-api-key');
      expect(result.posts).toEqual([
        { id: 'v1', platform: SocialSourcePlatform.YOUTUBE, text: 'upload' },
      ]);
      expect(youtubePublic.collectTimeline).toHaveBeenCalledWith(
        SocialSourcePlatform.YOUTUBE,
        'creator',
        {},
      );
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });

    it('succeeds with an empty upload list from the public provider', async () => {
      youtubeOfficial.canCollect.mockResolvedValue(false);
      youtubePublic.canCollect.mockResolvedValue(true);
      youtubePublic.collectTimeline.mockResolvedValue({
        handle: 'creator',
        platform: SocialSourcePlatform.YOUTUBE,
        posts: [],
        provider: 'app-api-key',
      });

      const result = await service.collectTimeline(
        SocialSourcePlatform.YOUTUBE,
        'creator',
        {},
      );

      expect(result.provider).toBe('app-api-key');
      expect(result.posts).toEqual([]);
      expect(apify.collectTimeline).not.toHaveBeenCalled();
      expect(apify.canCollect).not.toHaveBeenCalled();
    });

    it('fails without fabricating posts or starting a scraper when the API key is missing', async () => {
      youtubeOfficial.canCollect.mockResolvedValue(false);
      // Missing YOUTUBE_API_KEY: the provider's own canCollect reports false.
      youtubePublic.canCollect.mockResolvedValue(false);
      apify.canCollect.mockResolvedValue(true);

      await expect(
        service.collectTimeline(SocialSourcePlatform.YOUTUBE, 'creator', {}),
      ).rejects.toThrow(/All source collectors failed/);
      expect(youtubePublic.collectTimeline).not.toHaveBeenCalled();
      expect(apify.canCollect).not.toHaveBeenCalled();
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });

    it('reports the API provider failure and starts no scraper when the public API is unavailable', async () => {
      youtubeOfficial.canCollect.mockResolvedValue(false);
      youtubePublic.canCollect.mockResolvedValue(true);
      youtubePublic.collectTimeline.mockRejectedValue(
        new Error('YouTube public API access-denied'),
      );
      apify.canCollect.mockResolvedValue(true);
      apify.collectTimeline.mockResolvedValue({
        handle: 'creator',
        platform: SocialSourcePlatform.YOUTUBE,
        posts: [
          { id: 'v1', platform: SocialSourcePlatform.YOUTUBE, text: 'x' },
        ],
        provider: 'apify',
      });

      await expect(
        service.collectTimeline(SocialSourcePlatform.YOUTUBE, 'creator', {}),
      ).rejects.toThrow(
        /All source collectors failed.*app-api-key: access forbidden/s,
      );
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });
  });

  describe('collectPost', () => {
    const reference = {
      authorHandle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      postId: '123',
      url: 'https://x.com/openai/status/123',
    };

    it('collects one post through the highest-priority capable provider', async () => {
      brandOAuth.canCollect.mockResolvedValue(true);
      brandOAuth.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [
          { id: '123', platform: SocialSourcePlatform.TWITTER, text: 'hi' },
        ],
        provider: 'brand-oauth',
      });

      const result = await service.collectPost(reference, {
        brandId: 'b1',
        organizationId: 'o1',
      });

      expect(result.provider).toBe('brand-oauth');
      expect(result.posts[0].id).toBe('123');
      expect(appBearer.collectPost).not.toHaveBeenCalled();
    });

    it('falls through to the next provider on failure', async () => {
      brandOAuth.canCollect.mockResolvedValue(false);
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectPost.mockRejectedValue(new Error('bearer down'));
      apify.canCollect.mockResolvedValue(true);
      apify.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [
          { id: '123', platform: SocialSourcePlatform.TWITTER, text: 'hi' },
        ],
        provider: 'apify',
      });

      const result = await service.collectPost(reference, {});

      expect(result.provider).toBe('apify');
    });

    it('treats an empty provider result as a failure — no silent empty success', async () => {
      brandOAuth.canCollect.mockResolvedValue(false);
      appBearer.canCollect.mockResolvedValue(false);
      apify.canCollect.mockResolvedValue(true);
      apify.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [],
        provider: 'apify',
      });

      await expect(service.collectPost(reference, {})).rejects.toThrow(
        /All single-post collectors failed/,
      );
    });

    it('treats a provider post without an external id as not found', async () => {
      brandOAuth.canCollect.mockResolvedValue(false);
      appBearer.canCollect.mockResolvedValue(false);
      apify.canCollect.mockResolvedValue(true);
      apify.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [
          {
            id: '',
            platform: SocialSourcePlatform.TWITTER,
            text: 'missing identity',
          },
        ],
        provider: 'apify',
      });

      await expect(service.collectPost(reference, {})).rejects.toThrow(
        /All single-post collectors failed/,
      );
    });
  });
  it('preserves the governance exception from the final fallback', async () => {
    brandOAuth.canCollect.mockResolvedValue(true);
    brandOAuth.collectTimeline.mockRejectedValue(
      new Error('native unavailable'),
    );
    appBearer.canCollect.mockResolvedValue(false);
    apify.canCollect.mockResolvedValue(true);
    const denied = new ServiceUnavailableException(
      'research_paid_access_required',
    );
    apify.collectTimeline.mockRejectedValue(denied);
    await expect(
      service.collectTimeline(SocialSourcePlatform.TWITTER, 'creator', {
        organizationId: 'org-1',
      }),
    ).rejects.toBe(denied);
    apify.collectPost.mockRejectedValue(denied);
    brandOAuth.collectPost.mockRejectedValue(new Error('native unavailable'));
    await expect(
      service.collectPost({
        platform: SocialSourcePlatform.TWITTER,
        postId: '123',
        authorHandle: null,
        url: 'https://x.com/a/status/123',
      }),
    ).rejects.toBe(denied);
  });

  describe('consistent absence across attempted collectors', () => {
    const reference = {
      authorHandle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      postId: '123',
      url: 'https://x.com/openai/status/123',
    };
    const context: SourceCollectContext = {
      brandId: 'context-brand-canary',
      credentialId: 'context-credential-canary',
      organizationId: 'context-org-canary',
    };
    const result: SourceCollectResult = {
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      posts: [
        {
          id: '123',
          text: 'collected post',
          platform: SocialSourcePlatform.TWITTER,
        },
      ],
      provider: 'app-bearer',
    };
    const missing: SourceCollectorFailure = {
      provider: 'brand-oauth',
      reason: 'not_found',
      status: 404,
    };
    const accessFailures: SourceCollectorFailure[] = [
      { provider: 'app-bearer', reason: 'unauthorized', status: 401 },
      { provider: 'app-bearer', reason: 'payment_required', status: 402 },
      { provider: 'app-bearer', reason: 'forbidden', status: 403 },
      { provider: 'app-bearer', reason: 'rate_limited', status: 429 },
    ];
    const cases: {
      name: string;
      failures: SourceCollectorFailure[];
      status: number;
    }[] = [
      {
        name: 'one absence',
        failures: [missing],
        status: HttpStatus.NOT_FOUND,
      },
      {
        name: 'two absences',
        failures: [
          missing,
          { provider: 'app-bearer', reason: 'not_found', status: 404 },
        ],
        status: HttpStatus.NOT_FOUND,
      },
      {
        name: 'absence and unknown failure',
        failures: [missing, { provider: 'app-bearer', reason: 'error' }],
        status: HttpStatus.BAD_GATEWAY,
      },
      ...accessFailures.map((failure) => ({
        name: `absence and ${failure.reason}`,
        failures: [missing, failure],
        status: HttpStatus.BAD_GATEWAY,
      })),
      {
        name: 'only access failures',
        failures: accessFailures,
        status: HttpStatus.FAILED_DEPENDENCY,
      },
      {
        name: 'no attempts',
        failures: [],
        status: HttpStatus.FAILED_DEPENDENCY,
      },
    ];

    beforeEach(() => {
      for (const provider of [brandOAuth, appBearer, apify]) {
        provider.canCollect.mockReset().mockResolvedValue(false);
        provider.collectPost.mockReset();
        provider.collectTimeline.mockReset();
      }
    });

    it.each(cases)(
      'classifies $name without altering failures',
      ({ failures, status }) => {
        const failure = new SourceCollectionFailedException(
          'Collection failed',
          failures,
        );
        expect(failure.getStatus()).toBe(status);
        expect(failure.failures).toBe(failures);
        expect(failure.getResponse()).toEqual({
          detail: failure.message,
          failures,
          title: 'Source collection failed',
        });
        expect(failure.name).toBe('SourceCollectionFailedException');
      },
    );

    it.each([
      { kind: 'post', first: 404, second: 500 },
      { kind: 'post', first: 500, second: 404 },
      { kind: 'timeline', first: 404, second: 500 },
      { kind: 'timeline', first: 500, second: 404 },
    ])(
      'retains mixed $first/$second $kind failures as retryable',
      async ({ kind, first, second }) => {
        const upstream = (status: number) =>
          Object.assign(new Error('not found'), {
            status,
            response: {
              data: {
                token: 'upstream-token-canary',
                body: 'upstream-body-canary',
              },
            },
          });
        brandOAuth.canCollect.mockResolvedValue(true);
        appBearer.canCollect.mockResolvedValue(true);
        const methods =
          kind === 'post'
            ? [brandOAuth.collectPost, appBearer.collectPost]
            : [brandOAuth.collectTimeline, appBearer.collectTimeline];
        methods[0].mockRejectedValue(upstream(first));
        methods[1].mockRejectedValue(upstream(second));
        const collection =
          kind === 'post'
            ? service.collectPost(reference, context)
            : service.collectTimeline(
                SocialSourcePlatform.TWITTER,
                'openai',
                context,
              );
        const failure: unknown = await collection.catch(
          (error: unknown) => error,
        );
        expect(failure).toBeInstanceOf(SourceCollectionFailedException);
        if (!(failure instanceof SourceCollectionFailedException))
          throw new Error('Expected collection failure');
        const failures: SourceCollectorFailure[] = [
          {
            provider: 'brand-oauth',
            reason: first === 404 ? 'not_found' : 'unavailable',
            status: first,
          },
          {
            provider: 'app-bearer',
            reason: second === 404 ? 'not_found' : 'unavailable',
            status: second,
          },
        ];
        expect(failure.getStatus()).toBe(HttpStatus.BAD_GATEWAY);
        expect(failure.failures).toEqual(failures);
        expect(failure.getResponse()).toEqual({
          detail: failure.message,
          failures,
          title: 'Source collection failed',
        });
        for (const canary of [
          'upstream-token-canary',
          'upstream-body-canary',
          ...Object.values(context),
        ]) {
          expect(
            JSON.stringify({
              message: failure.message,
              response: failure.getResponse(),
              failures: failure.failures,
            }),
          ).not.toContain(canary);
        }
        for (const provider of [brandOAuth, appBearer, apify]) {
          expect(provider.canCollect).toHaveBeenCalledExactlyOnceWith(
            SocialSourcePlatform.TWITTER,
            context,
          );
        }
        for (const method of methods) {
          expect(method).toHaveBeenCalledExactlyOnceWith(
            ...(kind === 'post'
              ? [reference, context]
              : [SocialSourcePlatform.TWITTER, 'openai', context]),
          );
        }
        expect(apify.collectPost).not.toHaveBeenCalled();
        expect(apify.collectTimeline).not.toHaveBeenCalled();
      },
    );

    it('keeps skipped collectors out of a lone attempted absence', async () => {
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectPost.mockRejectedValue(
        Object.assign(new Error('not found'), { status: 404 }),
      );
      const failure: unknown = await service
        .collectPost(reference, context)
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(SourceCollectionFailedException);
      if (!(failure instanceof SourceCollectionFailedException))
        throw new Error('Expected collection failure');
      expect(failure.getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect(failure.failures).toEqual([
        { provider: 'app-bearer', reason: 'not_found', status: 404 },
      ]);
      expect(brandOAuth.collectPost).not.toHaveBeenCalled();
      expect(apify.collectPost).not.toHaveBeenCalled();
    });

    it('reports no attempts when every provider is skipped', async () => {
      const failure: unknown = await service
        .collectPost(reference, context)
        .catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(SourceCollectionFailedException);
      if (!(failure instanceof SourceCollectionFailedException))
        throw new Error('Expected collection failure');
      expect(failure.getStatus()).toBe(HttpStatus.FAILED_DEPENDENCY);
      expect(failure.failures).toEqual([]);
      for (const provider of [brandOAuth, appBearer, apify])
        expect(provider.collectPost).not.toHaveBeenCalled();
    });

    it('clears an earlier absence on fallback success and stops collecting', async () => {
      brandOAuth.canCollect.mockResolvedValue(true);
      brandOAuth.collectPost.mockRejectedValue(
        Object.assign(new Error('not found'), { status: 404 }),
      );
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectPost.mockResolvedValue(result);
      apify.canCollect.mockResolvedValue(true);
      await expect(service.collectPost(reference, context)).resolves.toEqual(
        result,
      );
      expect(appBearer.collectPost).toHaveBeenCalledExactlyOnceWith(
        reference,
        context,
      );
      expect(apify.canCollect).not.toHaveBeenCalled();
      expect(apify.collectPost).not.toHaveBeenCalled();
    });

    it('returns a successful empty timeline without falling back', async () => {
      brandOAuth.canCollect.mockResolvedValue(true);
      const empty = { ...result, posts: [], provider: 'brand-oauth' };
      brandOAuth.collectTimeline.mockResolvedValue(empty);
      await expect(
        service.collectTimeline(
          SocialSourcePlatform.TWITTER,
          'openai',
          context,
        ),
      ).resolves.toEqual(empty);
      expect(brandOAuth.collectTimeline).toHaveBeenCalledExactlyOnceWith(
        SocialSourcePlatform.TWITTER,
        'openai',
        context,
      );
      expect(appBearer.canCollect).not.toHaveBeenCalled();
    });

    it.each([
      { name: 'empty', posts: [] },
      {
        name: 'invalid',
        posts: [
          { id: ' ', text: 'invalid', platform: SocialSourcePlatform.TWITTER },
        ],
      },
    ])('falls back after $name single-post output', async ({ posts }) => {
      brandOAuth.canCollect.mockResolvedValue(true);
      brandOAuth.collectPost.mockResolvedValue({ ...result, posts });
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectPost.mockResolvedValue(result);
      await expect(service.collectPost(reference, context)).resolves.toEqual(
        result,
      );
      expect(appBearer.collectPost).toHaveBeenCalledExactlyOnceWith(
        reference,
        context,
      );
      expect(apify.canCollect).not.toHaveBeenCalled();
    });

    it('returns valid single-post rows and filters invalid rows without falling back', async () => {
      brandOAuth.canCollect.mockResolvedValue(true);
      const partial = {
        ...result,
        provider: 'brand-oauth',
        posts: [
          ...result.posts,
          { id: '', text: 'invalid', platform: SocialSourcePlatform.TWITTER },
        ],
      };
      brandOAuth.collectPost.mockResolvedValue(partial);
      await expect(service.collectPost(reference, context)).resolves.toEqual({
        ...partial,
        posts: result.posts,
      });
      expect(brandOAuth.collectPost).toHaveBeenCalledExactlyOnceWith(
        reference,
        context,
      );
      expect(appBearer.canCollect).not.toHaveBeenCalled();
    });
  });

  describe('Threads keyword search', () => {
    const context = { brandId: 'brand-1', organizationId: 'org-1' };

    it('reads a phrase with the Threads search only', async () => {
      const collected = {
        handle: 'ai video',
        platform: SocialSourcePlatform.THREADS,
        posts: [],
        provider: 'brand-oauth',
      };
      threadsKeywordSearch.search.mockResolvedValue(collected);

      await expect(service.collectSearch('ai video', context)).resolves.toBe(
        collected,
      );
      expect(threadsKeywordSearch.search).toHaveBeenCalledWith(
        'ai video',
        context,
      );
    });

    it('keeps the message that says what to connect', async () => {
      const missing = new BadRequestException('Connect a Threads account');
      threadsKeywordSearch.search.mockRejectedValue(missing);

      await expect(service.collectSearch('ai video', context)).rejects.toBe(
        missing,
      );
    });

    it('reports the reason when Threads fails, and starts no scraper', async () => {
      threadsKeywordSearch.search.mockRejectedValue(
        Object.assign(new Error('Too many requests'), { code: 429 }),
      );

      const error = await service
        .collectSearch('ai video', context)
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(SourceCollectionFailedException);
      expect((error as SourceCollectionFailedException).failures).toEqual([
        expect.objectContaining({
          provider: 'brand-oauth',
          reason: 'rate_limited',
        }),
      ]);
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });
  });

  describe('X Lists', () => {
    it('reads a list through the app bearer', async () => {
      const collected = {
        handle: '42',
        platform: SocialSourcePlatform.TWITTER,
        posts: [],
        provider: 'app-bearer',
      };
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.collectList.mockResolvedValue(collected);

      await expect(service.collectList('42', { limit: 10 })).resolves.toBe(
        collected,
      );
      expect(appBearer.collectList).toHaveBeenCalledWith('42', { limit: 10 });
    });

    it('fails without calling X or a scraper when the app bearer is missing', async () => {
      appBearer.canCollect.mockResolvedValue(false);

      await expect(service.collectList('42')).rejects.toThrow(
        'X List 42 could not be read',
      );
      expect(appBearer.collectList).not.toHaveBeenCalled();
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });

    it('reports the reason when X refuses the list, and starts no scraper', async () => {
      appBearer.canCollect.mockResolvedValue(true);
      appBearer.resolveListName.mockRejectedValue(
        Object.assign(new Error('Too many requests'), { code: 429 }),
      );

      const error = await service
        .resolveListName('42')
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(SourceCollectionFailedException);
      expect((error as SourceCollectionFailedException).failures).toEqual([
        expect.objectContaining({
          provider: 'app-bearer',
          reason: 'rate_limited',
        }),
      ]);
      expect(apify.collectTimeline).not.toHaveBeenCalled();
    });
  });
});
