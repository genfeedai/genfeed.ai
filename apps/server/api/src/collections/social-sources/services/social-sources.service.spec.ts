import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import {
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { SocialSourcesQueryDto } from '@api/collections/social-sources/dto/social-sources-query.dto';
import { SocialSourcesService } from '@api/collections/social-sources/services/social-sources.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { SourceCollectionFailedException } from '@api/services/source-collector/source-collection-failed.exception';
import type { SourceCollectorFailure } from '@api/services/source-collector/source-collector.types';
import { tenantReadQuery } from '@api-test/helpers/tenant-read.fixture';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

describe('SocialSourcesService', () => {
  const logger = createMockLogger();

  const sourcePostsService = {
    findByExternalIdScoped: vi.fn(),
    listByBrand: vi.fn(),
    upsertCollectedPosts: vi.fn(),
  };
  const sourceCollector = {
    collectList: vi.fn(),
    collectPost: vi.fn(),
    collectSearch: vi.fn(),
    collectTimeline: vi.fn(),
    resolveListName: vi.fn(),
  };
  const brand = {
    findFirst: vi.fn(),
  };
  const credential = {
    findFirst: vi.fn(),
  };
  const socialSource = {
    count: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  };

  let service: SocialSourcesService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new SocialSourcesService(
      asPrismaService({ brand, credential, socialSource }),
      logger,
      sourcePostsService as never,
      sourceCollector as never,
    );
  });

  it('keeps connected snapshots out of manual source creation and deletion', async () => {
    const context = {
      organizationId: 'org-1',
      brandId: 'brand-1',
      userId: 'user-1',
    };
    await expect(
      service.createScoped(
        {
          handle: 'timeline:credential',
          platform: SocialSourcePlatform.TWITTER,
          sourceType: SocialSourceType.TIMELINE,
        },
        context,
      ),
    ).rejects.toThrow('managed through Following');
    expect(socialSource.create).not.toHaveBeenCalled();
    socialSource.findFirst.mockResolvedValue({
      id: 'timeline-1',
      sourceType: SocialSourceType.TIMELINE,
    });
    await expect(service.removeScoped('timeline-1', context)).rejects.toThrow(
      'Disconnect the account',
    );
    expect(socialSource.update).not.toHaveBeenCalled();
  });

  it('creates a brand-scoped source with normalized handle', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    socialSource.create.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
    });

    await service.createScoped(
      { handle: '@OpenAI', platform: SocialSourcePlatform.TWITTER },
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
    );

    expect(brand.findFirst).toHaveBeenCalledWith({
      where: { id: 'brand-1', isDeleted: false, organizationId: 'org-1' },
      select: { id: true },
    });
    expect(socialSource.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brandId: 'brand-1',
        handle: 'openai',
        organizationId: 'org-1',
        profileUrl: 'https://x.com/openai',
        userId: 'user-1',
      }),
    });
  });

  it('forwards the canonical sourceId filter to source posts', async () => {
    socialSource.findMany.mockResolvedValue([]);
    socialSource.count.mockResolvedValue(0);
    sourcePostsService.listByBrand.mockResolvedValue({
      docs: [],
      total: 0,
    });

    await service.getFeed(
      { brandId: 'brand-1', organizationId: 'org-1' },
      tenantReadQuery(SocialSourcesQueryDto, { sourceId: 'source-1' }),
    );

    expect(sourcePostsService.listByBrand).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1' },
      expect.objectContaining({ sourceId: 'source-1' }),
    );
  });

  it("leaves the brand's own account out of the feed posts", async () => {
    socialSource.findMany.mockResolvedValue([]);
    socialSource.count.mockResolvedValue(0);
    sourcePostsService.listByBrand.mockResolvedValue({ docs: [], total: 0 });

    await service.getFeed(
      { brandId: 'brand-1', organizationId: 'org-1' },
      tenantReadQuery(SocialSourcesQueryDto, {}),
    );

    expect(sourcePostsService.listByBrand).toHaveBeenCalledWith(
      { brandId: 'brand-1', organizationId: 'org-1' },
      expect.objectContaining({
        excludeSourceTypes: [SocialSourceType.OWN_ACCOUNT],
      }),
    );
  });

  it('rejects profile URLs outside the selected platform', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });

    await expect(
      service.createScoped(
        {
          handle: 'https://example.com/openai',
          platform: SocialSourcePlatform.TWITTER,
        },
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow('Profile URL must use x.com or twitter.com');

    expect(socialSource.create).not.toHaveBeenCalled();
  });

  it('rejects a credential outside the scoped brand and platform', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    credential.findFirst.mockResolvedValue(null);

    await expect(
      service.createScoped(
        {
          credentialId: 'credential-2',
          handle: '@OpenAI',
          platform: SocialSourcePlatform.TWITTER,
        },
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow(
      'Credential is not available for this brand and platform',
    );

    expect(credential.findFirst).toHaveBeenCalledWith({
      where: {
        brandId: 'brand-1',
        id: 'credential-2',
        isDeleted: false,
        organizationId: 'org-1',
        platform: 'TWITTER',
      },
      select: { id: true },
    });
    expect(socialSource.create).not.toHaveBeenCalled();
  });

  it.each([
    ['UCGmOuk25_FgwkH2HRAJIfqQ', undefined],
    ['ordinary', 'prior'],
  ])(
    'refreshes existing metrics only on watched YouTube feeds (%s)',
    async (handle, sinceId) => {
      const scope = { organizationId: 'org', brandId: 'brand' };
      socialSource.findFirst.mockResolvedValue({
        ...scope,
        id: 'src',
        handle,
        platform: SocialSourcePlatform.YOUTUBE,
        sourceType: SocialSourceType.ACCOUNT,
        lastPostExternalId: 'prior',
      });
      sourceCollector.collectTimeline.mockResolvedValue({
        posts: [],
        provider: 'app-api-key',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [],
        rejectedCount: 0,
      });
      socialSource.update.mockResolvedValue({ id: 'src' });
      await service.syncSource('src', scope);
      expect(sourceCollector.collectTimeline).toHaveBeenCalledWith(
        SocialSourcePlatform.YOUTUBE,
        handle,
        expect.objectContaining({ ...scope, sinceId, limit: 25 }),
      );
    },
  );
  it('syncs a source through SourceCollectorService and stores normalized posts', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    sourceCollector.collectTimeline.mockResolvedValue({
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      posts: [
        {
          authorDisplayName: 'OpenAI',
          authorId: 'author-1',
          authorUsername: 'openai',
          contentType: 'tweet',
          contentUrl: 'https://x.com/openai/status/1',
          createdAt: new Date('2026-07-08T10:00:00Z'),
          id: 'tweet-1',
          mediaUrls: ['https://cdn.example.com/image.jpg'],
          metrics: { comments: 1, likes: 20 },
          platform: SocialSourcePlatform.TWITTER,
          text: 'AI source post',
        },
      ],
      provider: 'app-bearer',
    });
    sourcePostsService.upsertCollectedPosts.mockResolvedValue({
      posts: [{ externalId: 'tweet-1', id: 'post-1' }],
      rejectedCount: 0,
    });
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    const result = await service.syncSource('source-1', {
      brandId: 'brand-1',
      organizationId: 'org-1',
    });

    expect(sourceCollector.collectTimeline).toHaveBeenCalledWith(
      SocialSourcePlatform.TWITTER,
      'openai',
      {
        brandId: 'brand-1',
        includeReplies: true,
        includeReposts: false,
        limit: 25,
        organizationId: 'org-1',
        sinceId: undefined,
      },
    );
    expect(sourcePostsService.upsertCollectedPosts).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'source-1' }),
      [
        expect.objectContaining({
          authorHandle: 'openai',
          externalId: 'tweet-1',
          mediaUrls: ['https://cdn.example.com/image.jpg'],
          sourceUrl: 'https://x.com/openai/status/1',
        }),
      ],
    );
    expect(result.count).toBe(1);
  });

  it('persists valid posts and reports identifier-less collector records', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    sourceCollector.collectTimeline.mockResolvedValue({
      handle: 'openai',
      platform: SocialSourcePlatform.TWITTER,
      posts: [
        {
          authorUsername: 'openai',
          id: undefined,
          platform: SocialSourcePlatform.TWITTER,
          text: 'identifier missing',
        },
        {
          authorUsername: 'openai',
          id: 'tweet-2',
          platform: SocialSourcePlatform.TWITTER,
          text: 'valid post',
        },
      ],
      provider: 'apify',
    } as never);
    sourcePostsService.upsertCollectedPosts.mockResolvedValue({
      posts: [
        {
          authorHandle: 'openai',
          externalId: 'tweet-2',
          id: 'post-2',
        },
      ],
      rejectedCount: 1,
    });
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    const result = await service.syncSource('source-1', {
      brandId: 'brand-1',
      organizationId: 'org-1',
    });

    expect(result).toMatchObject({ count: 1, rejectedCount: 1 });
    expect(socialSource.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        lastPostExternalId: 'tweet-2',
        lastSyncError:
          'Skipped 1 collected post without a stable external identifier',
        lastSyncStatus: 'success',
      }),
      where: {
        brandId: 'brand-1',
        id: 'source-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('records a scoped sync failure before rethrowing', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    sourceCollector.collectTimeline.mockRejectedValue(
      new Error('provider unavailable'),
    );
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    await expect(
      service.syncSource('source-1', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow('provider unavailable');

    expect(socialSource.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        lastSyncError: 'provider unavailable',
        lastSyncStatus: 'failed',
      }),
      where: {
        brandId: 'brand-1',
        id: 'source-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('keeps collected posts and records the classified failure when every collector rejects access (#6419)', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      lastPostExternalId: 'post-9',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    const rejected = new SourceCollectionFailedException(
      'All source collectors failed for twitter/@openai',
      [
        { provider: 'brand-oauth', reason: 'payment_required', status: 402 },
        { provider: 'app-bearer', reason: 'unauthorized', status: 401 },
        { provider: 'apify', reason: 'forbidden', status: 403 },
      ],
    );
    sourceCollector.collectTimeline.mockRejectedValue(rejected);
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    await expect(
      service.syncSource('source-1', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toBe(rejected);

    expect(rejected.getStatus()).toBe(HttpStatus.FAILED_DEPENDENCY);
    expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
    expect(socialSource.update).toHaveBeenCalledTimes(1);
    expect(socialSource.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          lastSyncError: rejected.message,
          lastSyncStatus: 'failed',
          lastSyncedAt: expect.any(Date),
        },
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to sync social source',
      expect.objectContaining({ sourceId: 'source-1' }),
    );
    expect(logger.error).not.toHaveBeenCalledWith(
      'Failed to sync social source',
      expect.anything(),
    );
  });

  it('warns, not errors, when the account behind a source is gone', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      lastPostExternalId: 'post-9',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    const gone = new NotFoundException('Outlier account');
    sourceCollector.collectTimeline.mockRejectedValue(gone);
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    await expect(
      service.syncSource('source-1', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toBe(gone);

    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to sync social source',
      expect.objectContaining({ sourceId: 'source-1' }),
    );
    expect(logger.error).not.toHaveBeenCalledWith(
      'Failed to sync social source',
      expect.anything(),
    );
  });

  describe('resyncOwnAccount', () => {
    const ownAccountSource = {
      brandId: 'brand-1',
      credentialId: 'credential-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      sourceType: SocialSourceType.OWN_ACCOUNT,
      userId: 'user-1',
    };

    it('re-collects an own-account source over a fixed 90-day/100-post window', async () => {
      sourceCollector.collectTimeline.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [],
        provider: 'app-bearer',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [],
        rejectedCount: 0,
      });
      socialSource.update.mockResolvedValue({ id: 'source-1' });

      const result = await service.resyncOwnAccount(ownAccountSource as never);

      expect(sourceCollector.collectTimeline).toHaveBeenCalledWith(
        SocialSourcePlatform.TWITTER,
        'openai',
        expect.objectContaining({
          credentialId: 'credential-1',
          limit: 100,
          since: expect.any(Date),
          sinceId: undefined,
        }),
      );
      const since = sourceCollector.collectTimeline.mock.calls[0][2].since;
      const daysAgo = (Date.now() - since.getTime()) / (24 * 60 * 60 * 1000);
      expect(daysAgo).toBeGreaterThan(89);
      expect(daysAgo).toBeLessThan(91);
      expect(result.count).toBe(0);
    });

    it('passes server attempt evidence to native persistence only for an explicit own-account collection', async () => {
      const collection = {
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        provider: 'brand-oauth',
        posts: [
          {
            id: 'tweet-a',
            text: 'Own post',
            authorId: 'author-a',
            platform: SocialSourcePlatform.TWITTER,
            nativeFormat: 'text',
            nativeAuthorVerified: true,
          },
        ],
        breakoutAttempt: {
          organizationId: ownAccountSource.organizationId,
          brandId: ownAccountSource.brandId,
          credentialId: ownAccountSource.credentialId,
          platform: SocialSourcePlatform.TWITTER,
          provider: 'brand-oauth',
          sourceAttemptId: 'attempt-a',
          requestStartedAt: new Date(),
          receivedAt: new Date(),
        },
      };
      sourceCollector.collectTimeline.mockResolvedValue(collection);
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [],
        rejectedCount: 0,
      });
      socialSource.update.mockResolvedValue({ id: ownAccountSource.id });
      await service.resyncOwnAccount(ownAccountSource as never);
      expect(sourceCollector.collectTimeline).toHaveBeenCalledWith(
        SocialSourcePlatform.TWITTER,
        'openai',
        expect.objectContaining({
          captureBreakoutEvidence: true,
          credentialId: ownAccountSource.credentialId,
        }),
      );
      expect(sourcePostsService.upsertCollectedPosts).toHaveBeenCalledWith(
        ownAccountSource,
        expect.arrayContaining([
          expect.objectContaining({
            authorId: 'author-a',
            externalId: 'tweet-a',
            raw: collection.posts[0],
          }),
        ]),
        collection,
      );
      expect(collection.breakoutAttempt).not.toHaveProperty('actorId');
    });

    it('rejects a source that is not an own-account source', async () => {
      await expect(
        service.resyncOwnAccount({
          ...ownAccountSource,
          sourceType: SocialSourceType.ACCOUNT,
        } as never),
      ).rejects.toThrow(
        'History import is only available for the brand’s own connected accounts',
      );
      expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
    });
  });

  it('continues syncing a brand after one source fails', async () => {
    socialSource.findMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        handle: 'first',
        id: 'source-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        userId: 'user-1',
      },
      {
        brandId: 'brand-1',
        handle: 'second',
        id: 'source-2',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        userId: 'user-1',
      },
    ]);
    sourceCollector.collectTimeline
      .mockRejectedValueOnce(new Error('first failed'))
      .mockResolvedValueOnce({
        handle: 'second',
        platform: SocialSourcePlatform.TWITTER,
        posts: [],
        provider: 'brand-oauth',
      });
    sourcePostsService.upsertCollectedPosts.mockResolvedValue({
      posts: [],
      rejectedCount: 0,
    });
    socialSource.update.mockResolvedValue({ id: 'source-updated' });

    const result = await service.syncBrand({
      brandId: 'brand-1',
      organizationId: 'org-1',
    });

    expect(sourceCollector.collectTimeline).toHaveBeenCalledTimes(2);
    // syncResolvedSource records the failure then rethrows the original error,
    // so syncBrand reports the provider's own message.
    expect(result.failures).toEqual([
      { error: 'first failed', sourceId: 'source-1' },
    ]);
    expect(result.results).toHaveLength(1);
  });

  describe('importPostScoped', () => {
    const context = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const collectedTweet = {
      authorDisplayName: 'OpenAI',
      authorId: 'author-1',
      authorUsername: 'OpenAI',
      contentType: 'tweet',
      contentUrl: 'https://x.com/openai/status/123',
      createdAt: new Date('2026-08-01T10:00:00Z'),
      id: '123',
      metrics: { comments: 5, likes: 100, shares: 10 },
      platform: SocialSourcePlatform.TWITTER,
      text: 'viral post',
    };

    it('rejects URLs that are not recognizable post links', async () => {
      await expect(
        service.importPostScoped({ url: 'https://x.com/openai' }, context),
      ).rejects.toThrow('not a recognizable');
      expect(sourceCollector.collectPost).not.toHaveBeenCalled();
    });

    it('maps an identifier-less collected post to a bounded import error', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      sourceCollector.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [{ ...collectedTweet, id: undefined }],
        provider: 'apify',
      } as never);

      await expect(
        service.importPostScoped(
          { url: 'https://x.com/openai/status/123' },
          context,
        ),
      ).rejects.toThrow('missing a stable external identifier');

      expect(sourcePostsService.findByExternalIdScoped).not.toHaveBeenCalled();
      expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
    });

    it('imports a post into a new inactive post-type container', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      sourceCollector.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [collectedTweet],
        provider: 'app-bearer',
      });
      sourcePostsService.findByExternalIdScoped.mockResolvedValue(null);
      socialSource.findFirst.mockResolvedValue(null);
      socialSource.create.mockResolvedValue({
        brandId: 'brand-1',
        handle: 'openai',
        id: 'container-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        sourceType: SocialSourceType.POST,
        userId: 'user-1',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [{ externalId: '123', id: 'post-1' }],
        rejectedCount: 0,
      });

      const result = await service.importPostScoped(
        { url: 'https://x.com/openai/status/123' },
        context,
      );

      expect(sourceCollector.collectPost).toHaveBeenCalledWith(
        expect.objectContaining({
          authorHandle: 'openai',
          platform: SocialSourcePlatform.TWITTER,
          postId: '123',
        }),
        { brandId: 'brand-1', organizationId: 'org-1' },
      );
      expect(socialSource.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          handle: 'openai',
          isActive: false,
          organizationId: 'org-1',
          sourceType: SocialSourceType.POST,
        }),
      });
      expect(sourcePostsService.upsertCollectedPosts).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'container-1' }),
        [
          expect.objectContaining({
            externalId: '123',
            sourceUrl: 'https://x.com/openai/status/123',
          }),
        ],
      );
      expect(result.deduplicated).toBe(false);
      expect(result.post).toEqual({ externalId: '123', id: 'post-1' });
    });

    it('deduplicates onto the existing item and refreshes metrics', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      sourceCollector.collectPost.mockResolvedValue({
        handle: 'openai',
        platform: SocialSourcePlatform.TWITTER,
        posts: [{ ...collectedTweet, id: ' 123 ' }],
        provider: 'apify',
      });
      sourcePostsService.findByExternalIdScoped.mockResolvedValue({
        externalId: '123',
        id: 'post-1',
        sourceId: 'source-1',
      });
      socialSource.findFirst.mockResolvedValue({
        brandId: 'brand-1',
        handle: 'openai',
        id: 'source-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        sourceType: SocialSourceType.ACCOUNT,
        userId: 'user-1',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [{ externalId: '123', id: 'post-1' }],
        rejectedCount: 0,
      });

      const result = await service.importPostScoped(
        { url: 'https://x.com/openai/status/123' },
        context,
      );

      expect(socialSource.create).not.toHaveBeenCalled();
      expect(sourcePostsService.findByExternalIdScoped).toHaveBeenCalledWith(
        context,
        SocialSourcePlatform.TWITTER,
        '123',
        [SocialSourceType.TIMELINE],
      );
      expect(sourcePostsService.upsertCollectedPosts).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'source-1' }),
        [expect.objectContaining({ externalId: '123' })],
      );
      expect(result.deduplicated).toBe(true);
    });

    it('maps an unresolvable post to an actionable not-found error', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      sourceCollector.collectPost.mockRejectedValue(
        new Error('Tweet not found via Apify — it may be deleted or private'),
      );

      await expect(
        service.importPostScoped(
          { url: 'https://x.com/openai/status/123' },
          context,
        ),
      ).rejects.toThrow(/could not be resolved/);
      expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
    });

    it.each([
      {
        name: 'mixed absence and outage',
        failures: [
          { provider: 'brand-oauth', reason: 'not_found', status: 404 },
          { provider: 'apify', reason: 'unavailable', status: 500 },
        ],
        status: HttpStatus.BAD_GATEWAY,
      },
      {
        name: 'only access failures',
        failures: [
          { provider: 'brand-oauth', reason: 'unauthorized', status: 401 },
          { provider: 'apify', reason: 'payment_required', status: 402 },
        ],
        status: HttpStatus.FAILED_DEPENDENCY,
      },
    ] satisfies {
      name: string;
      failures: SourceCollectorFailure[];
      status: number;
    }[])(
      'preserves $name without any import writes',
      async ({ failures, status }) => {
        brand.findFirst.mockResolvedValue({ id: 'brand-1' });
        const failed = new SourceCollectionFailedException(
          'Collection failed',
          failures,
        );
        sourceCollector.collectPost.mockRejectedValue(failed);
        await expect(
          service.importPostScoped(
            { url: 'https://x.com/openai/status/123' },
            context,
          ),
        ).rejects.toBe(failed);
        expect(failed.getStatus()).toBe(status);
        expect(sourceCollector.collectPost).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            postId: '123',
            platform: SocialSourcePlatform.TWITTER,
          }),
          { brandId: 'brand-1', organizationId: 'org-1' },
        );
        expect(
          sourcePostsService.findByExternalIdScoped,
        ).not.toHaveBeenCalled();
        expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
        expect(socialSource.findFirst).not.toHaveBeenCalled();
        expect(socialSource.create).not.toHaveBeenCalled();
        expect(socialSource.update).not.toHaveBeenCalled();
      },
    );

    it('maps consistent provider absence to the existing actionable not-found response', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      const failed = new SourceCollectionFailedException('Collection failed', [
        { provider: 'brand-oauth', reason: 'not_found', status: 404 },
        { provider: 'apify', reason: 'not_found', status: 404 },
      ]);
      sourceCollector.collectPost.mockRejectedValue(failed);
      const error: unknown = await service
        .importPostScoped({ url: 'https://x.com/openai/status/123' }, context)
        .catch((failure: unknown) => failure);
      expect(error).toBeInstanceOf(NotFoundException);
      if (!(error instanceof NotFoundException))
        throw new Error('Expected actionable not-found response');
      expect(error.getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect(error.getResponse()).toEqual({
        detail:
          'Post could not be resolved — it may be deleted, private, or the link is wrong',
        title: 'Resource Not Found',
      });
      expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
      expect(socialSource.create).not.toHaveBeenCalled();
      expect(socialSource.update).not.toHaveBeenCalled();
    });

    it('surfaces provider failures as retryable errors, not empty success', async () => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      sourceCollector.collectPost.mockRejectedValue(
        new Error('rate limited by provider'),
      );

      await expect(
        service.importPostScoped(
          { url: 'https://x.com/openai/status/123' },
          context,
        ),
      ).rejects.toThrow(/Post import failed: rate limited/);
    });
  });

  it('rejects post URLs in follow flows — the silent account-follow regression', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });

    await expect(
      service.createScoped(
        {
          handle: 'https://x.com/openai/status/1234567890',
          platform: SocialSourcePlatform.TWITTER,
        },
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      ),
    ).rejects.toThrow(/points to a specific post/);
    expect(socialSource.create).not.toHaveBeenCalled();

    await expect(
      service.validateSource(
        SocialSourcePlatform.TIKTOK,
        'https://www.tiktok.com/@user/video/7000000001',
        { organizationId: 'org-1', brandId: 'brand-1' },
      ),
    ).rejects.toThrow(/points to a specific post/);
    expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
  });

  it('refuses timeline sync for imported post containers', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'container-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      sourceType: SocialSourceType.POST,
      userId: 'user-1',
    });

    await expect(
      service.syncSource('container-1', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow(/no timeline sync/);
    expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
  });

  it('scopes source lookup and refreshes profile URL after platform changes', async () => {
    socialSource.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      handle: 'openai',
      id: 'source-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      userId: 'user-1',
    });
    socialSource.update.mockResolvedValue({ id: 'source-1' });

    await service.updateScoped(
      'source-1',
      { platform: SocialSourcePlatform.TIKTOK },
      { brandId: 'brand-1', organizationId: 'org-1' },
    );

    expect(socialSource.findFirst).toHaveBeenCalledWith({
      where: {
        brandId: 'brand-1',
        id: 'source-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(socialSource.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        platform: SocialSourcePlatform.TIKTOK,
        profileUrl: 'https://www.tiktok.com/@openai',
      }),
      where: {
        brandId: 'brand-1',
        id: 'source-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });
  it('validates canonical brand ownership before collecting', async () => {
    brand.findFirst.mockResolvedValue(null);
    await expect(
      service.validateSource('twitter', 'creator', {
        organizationId: 'org-1',
        brandId: 'foreign',
      }),
    ).resolves.toMatchObject({
      valid: false,
      error: 'Brand is not available in this organization',
    });
    expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
    expect(brand.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign', organizationId: 'org-1', isDeleted: false },
      select: { id: true },
    });
  });
  it('passes canonical validation scope and preserves governance denial', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    sourceCollector.collectTimeline.mockRejectedValue(
      new ServiceUnavailableException('research_paid_access_required'),
    );
    await expect(
      service.validateSource('twitter', 'creator', {
        organizationId: 'org-1',
        brandId: 'brand-1',
      }),
    ).resolves.toMatchObject({
      valid: false,
      error: 'research_paid_access_required',
    });
    expect(sourceCollector.collectTimeline).toHaveBeenCalledWith(
      SocialSourcePlatform.TWITTER,
      'creator',
      expect.objectContaining({ organizationId: 'org-1', brandId: 'brand-1' }),
    );
  });
  it('preserves import governance failure before generic mapping or source writes', async () => {
    brand.findFirst.mockResolvedValue({ id: 'brand-1' });
    const denied = new ServiceUnavailableException(
      'research_collection_recovery_pending',
    );
    sourceCollector.collectPost.mockRejectedValue(denied);
    await expect(
      service.importPostScoped(
        { url: 'https://x.com/a/status/123' },
        { organizationId: 'org-1', brandId: 'brand-1', userId: 'user-1' },
      ),
    ).rejects.toBe(denied);
    expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
    expect(socialSource.create).not.toHaveBeenCalled();
  });
  it.each([
    'research_paid_access_required',
    'research_collection_recovery_pending',
  ])(
    'persists %s sync failure without post writes or success metadata',
    async (reason) => {
      socialSource.findFirst.mockResolvedValue({
        id: 'source-1',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        handle: 'creator',
        userId: 'user-1',
      });
      sourceCollector.collectTimeline.mockRejectedValue(
        new ServiceUnavailableException(reason),
      );
      socialSource.update.mockResolvedValue({ id: 'source-1' });
      await expect(
        service.syncSource('source-1', {
          organizationId: 'org-1',
          brandId: 'brand-1',
        }),
      ).rejects.toThrow(reason);
      expect(sourcePostsService.upsertCollectedPosts).not.toHaveBeenCalled();
      expect(socialSource.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            lastSyncStatus: 'failed',
            lastSyncError: reason,
          }),
        }),
      );
    },
  );

  describe('X Lists', () => {
    const listUrl = 'https://x.com/i/lists/1234567890';
    const scope = { brandId: 'brand-1', organizationId: 'org-1' };
    const listSource = {
      ...scope,
      displayName: 'Founders',
      externalId: '1234567890',
      handle: '1234567890',
      id: 'source-1',
      platform: SocialSourcePlatform.TWITTER,
      profileUrl: listUrl,
      sourceType: SocialSourceType.LIST,
      userId: 'user-1',
    };

    beforeEach(() => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      socialSource.findFirst.mockResolvedValue(listSource);
      socialSource.update.mockResolvedValue(listSource);
    });

    it('follows a pasted list link as a list, not as an account', async () => {
      socialSource.create.mockResolvedValue(listSource);

      await service.createScoped(
        { handle: listUrl, platform: SocialSourcePlatform.TWITTER },
        { ...scope, userId: 'user-1' },
      );

      expect(socialSource.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          handle: '1234567890',
          profileUrl: listUrl,
          sourceType: SocialSourceType.LIST,
        }),
      });
    });

    it('validates a list by its name and reads no account timeline', async () => {
      sourceCollector.resolveListName.mockResolvedValue('Founders');

      await expect(
        service.validateSource('twitter', listUrl, scope),
      ).resolves.toEqual({
        displayName: 'Founders',
        externalId: '1234567890',
        handle: '1234567890',
        platform: SocialSourcePlatform.TWITTER,
        profileUrl: listUrl,
        sourceType: SocialSourceType.LIST,
        valid: true,
      });
      expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
    });

    it('says a list X does not show is missing or private', async () => {
      sourceCollector.resolveListName.mockResolvedValue(null);

      await expect(
        service.validateSource('twitter', listUrl, scope),
      ).resolves.toEqual({
        error: 'List not found, or it is private',
        valid: false,
      });
    });

    it('does not turn a followed list into another list or an account', async () => {
      for (const dto of [
        { handle: 'genfeed' },
        { sourceType: SocialSourceType.ACCOUNT },
        { platform: SocialSourcePlatform.TIKTOK },
      ]) {
        await expect(
          service.updateScoped('source-1', dto, scope),
        ).rejects.toThrow('cannot become another source');
      }
      expect(socialSource.update).not.toHaveBeenCalled();

      await service.updateScoped('source-1', { isActive: false }, scope);
      expect(socialSource.update).toHaveBeenCalledTimes(1);
    });

    it('syncs the list and keeps its name instead of taking a member’s', async () => {
      sourceCollector.collectList.mockResolvedValue({
        handle: '1234567890',
        platform: SocialSourcePlatform.TWITTER,
        posts: [
          {
            authorDisplayName: 'A member',
            authorFollowersCount: 10,
            authorId: 'member-1',
            authorUsername: 'member',
            id: '99',
            platform: SocialSourcePlatform.TWITTER,
            text: 'From a list member',
          },
        ],
        provider: 'app-bearer',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [{ externalId: '99', id: 'post-1' }],
        rejectedCount: 0,
      });

      await service.syncSource('source-1', scope);

      expect(sourceCollector.collectList).toHaveBeenCalledWith(
        '1234567890',
        expect.objectContaining(scope),
      );
      expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
      const data = socialSource.update.mock.calls.at(-1)?.[0].data;
      expect(data).toMatchObject({ lastPostExternalId: '99' });
      for (const field of [
        'displayName',
        'externalId',
        'followersCount',
        'profileUrl',
      ]) {
        expect(data[field]).toBeUndefined();
      }
    });
  });

  describe('Threads keyword searches', () => {
    const scope = { brandId: 'brand-1', organizationId: 'org-1' };
    const searchSource = {
      ...scope,
      displayName: 'ai video',
      handle: 'ai video',
      id: 'source-1',
      platform: SocialSourcePlatform.THREADS,
      profileUrl: 'https://www.threads.net/search?q=ai%20video',
      sourceType: SocialSourceType.SEARCH,
      userId: 'user-1',
    };

    beforeEach(() => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      socialSource.findFirst.mockResolvedValue(searchSource);
      socialSource.update.mockResolvedValue(searchSource);
    });

    it('follows a phrase as a search, named after the phrase', async () => {
      socialSource.create.mockResolvedValue(searchSource);

      await service.createScoped(
        {
          displayName: 'Somebody',
          handle: '  AI   Video ',
          platform: SocialSourcePlatform.THREADS,
          profileUrl: 'https://www.threads.com/@somebody',
        },
        { ...scope, userId: 'user-1' },
      );

      expect(socialSource.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          displayName: 'ai video',
          handle: 'ai video',
          profileUrl: 'https://www.threads.net/search?q=ai%20video',
          sourceType: SocialSourceType.SEARCH,
        }),
      });
    });

    it('validates a phrase nobody used yet', async () => {
      sourceCollector.collectSearch.mockResolvedValue({ posts: [] });

      await expect(
        service.validateSource('threads', 'AI video', scope),
      ).resolves.toEqual({
        displayName: 'ai video',
        handle: 'ai video',
        platform: SocialSourcePlatform.THREADS,
        profileUrl: 'https://www.threads.net/search?q=ai%20video',
        sourceType: SocialSourceType.SEARCH,
        valid: true,
      });
      expect(sourceCollector.collectSearch).toHaveBeenCalledWith(
        'ai video',
        expect.objectContaining(scope),
      );
      expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
    });

    it('says what to connect when the brand cannot search', async () => {
      sourceCollector.collectSearch.mockRejectedValue(
        new BadRequestException('Connect a Threads account'),
      );

      await expect(
        service.validateSource('threads', 'ai video', scope),
      ).resolves.toEqual({
        error: 'Connect a Threads account',
        valid: false,
      });
    });

    it('does not turn a search into another source, or an account into a search', async () => {
      for (const dto of [
        { handle: 'other words' },
        { sourceType: SocialSourceType.ACCOUNT },
      ]) {
        await expect(
          service.updateScoped('source-1', dto, scope),
        ).rejects.toThrow('cannot become another source');
      }
      socialSource.findFirst.mockResolvedValue({
        ...searchSource,
        handle: 'genfeed',
        platform: SocialSourcePlatform.TWITTER,
        sourceType: SocialSourceType.ACCOUNT,
      });
      for (const dto of [
        { sourceType: SocialSourceType.SEARCH },
        { platform: SocialSourcePlatform.THREADS },
      ]) {
        await expect(
          service.updateScoped('source-1', dto, scope),
        ).rejects.toThrow('cannot become another source');
      }
      expect(socialSource.update).not.toHaveBeenCalled();
    });

    it('syncs the search and keeps its name instead of an author’s', async () => {
      sourceCollector.collectSearch.mockResolvedValue({
        handle: 'ai video',
        platform: SocialSourcePlatform.THREADS,
        posts: [
          {
            authorDisplayName: 'An author',
            authorUsername: 'author',
            id: '99',
            platform: SocialSourcePlatform.THREADS,
            text: 'ai video is here',
          },
        ],
        provider: 'brand-oauth',
      });
      sourcePostsService.upsertCollectedPosts.mockResolvedValue({
        posts: [{ externalId: '99', id: 'post-1' }],
        rejectedCount: 0,
      });

      await service.syncSource('source-1', scope);

      expect(sourceCollector.collectSearch).toHaveBeenCalledWith(
        'ai video',
        expect.objectContaining(scope),
      );
      expect(sourceCollector.collectTimeline).not.toHaveBeenCalled();
      const data = socialSource.update.mock.calls.at(-1)?.[0].data;
      expect(data).toMatchObject({ lastPostExternalId: '99' });
      expect(data.displayName).toBeUndefined();
      expect(data.profileUrl).toBeUndefined();
    });
  });

  describe('YouTube outside the Genfeed app', () => {
    const scope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    };
    const refusal = { response: { code: 'youtube_app_only' } };
    const youtubeSource = {
      brandId: 'brand-1',
      handle: 'genfeed',
      id: 'yt',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.YOUTUBE,
      sourceType: SocialSourceType.ACCOUNT,
    };
    const rows = [
      youtubeSource,
      { ...youtubeSource, id: 'x', platform: SocialSourcePlatform.TWITTER },
    ];

    beforeEach(() => {
      brand.findFirst.mockResolvedValue({ id: 'brand-1' });
      socialSource.findFirst.mockResolvedValue(youtubeSource);
      socialSource.findMany.mockImplementation(async ({ where }) =>
        rowsMatchingPlatformWhere(rows, where),
      );
      socialSource.count.mockImplementation(
        async ({ where }) => rowsMatchingPlatformWhere(rows, where).length,
      );
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses %s to follow, read, change or remove a YouTube source',
      async (_name, caller) => {
        const run = (work: () => Promise<unknown>) =>
          runWithActionOrigin(caller, work);
        await expect(
          run(() =>
            service.createScoped(
              { handle: 'genfeed', platform: SocialSourcePlatform.YOUTUBE },
              scope,
            ),
          ),
        ).rejects.toMatchObject(refusal);
        await expect(
          run(() => service.findOneScoped('yt', scope)),
        ).rejects.toMatchObject(refusal);
        await expect(
          run(() => service.updateScoped('yt', { isActive: false }, scope)),
        ).rejects.toMatchObject(refusal);
        await expect(
          run(() => service.removeScoped('yt', scope)),
        ).rejects.toMatchObject(refusal);
        expect(socialSource.create).not.toHaveBeenCalled();
        expect(socialSource.update).not.toHaveBeenCalled();
      },
    );

    it.each([
      ...OUTSIDE_CALLERS.map(([name, caller]) => ({
        caller,
        ids: ['x'],
        name,
      })),
      ...IN_APP_CALLERS.map(([name, caller]) => ({
        caller,
        ids: ['yt', 'x'],
        name,
      })),
    ])('lists $ids for $name', async ({ caller, ids }) => {
      const result = await runWithActionOrigin(caller, () =>
        service.findAllScoped(
          scope,
          tenantReadQuery(SocialSourcesQueryDto, {}),
        ),
      );
      expect(result.docs.map(({ id }) => id)).toEqual(ids);
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses %s a list filtered to YouTube',
      async (_name, caller) => {
        await expect(
          runWithActionOrigin(caller, async () =>
            service.findAllScoped(
              scope,
              tenantReadQuery(SocialSourcesQueryDto, {
                platform: SocialSourcePlatform.YOUTUBE,
              }),
            ),
          ),
        ).rejects.toMatchObject(refusal);
      },
    );
  });
});
