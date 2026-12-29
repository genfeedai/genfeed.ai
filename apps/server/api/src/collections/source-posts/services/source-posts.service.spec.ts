import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { rowsMatchingPlatformWhere } from '@api/action-origin/youtube-rows.testing';
import { captureAndDetectNativeSourceExposureObservation } from '@api/collections/outliers/services/breakout-collected-signal.util';
import type { BreakoutRemixOfferService } from '@api/collections/outliers/services/breakout-remix-offer.service';
import { prepareNativeCollectedExposure } from '@api/collections/outliers/services/native-source-exposure-observation.util';
import type { OutliersService } from '@api/collections/outliers/services/outliers.service';
import type { SourceCollectResult } from '@api/services/source-collector/source-collector.types';
import { getActionDefinition } from '@genfeedai/actions';
import type { BreakoutNativeCaptureInput } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { compileActionContract } from '@genfeedai/workflows/engine';

vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import {
  Platform,
  SocialSourcePlatform,
  SocialSourceType,
  SourcePostActionType,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

function assertOutputContract(output: unknown): void {
  const action = getActionDefinition('attachPostIngredient');
  if (!action) throw new Error('Missing action attachPostIngredient');
  compileActionContract('attachPostIngredient', {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  }).validateOutput(output, {
    nodeId: 'node',
    runId: 'run',
    workflowId: 'workflow',
    workflowVersionId: 'version',
  });
}

vi.mock(
  '@api/collections/outliers/services/native-source-exposure-observation.util',
  () => ({ prepareNativeCollectedExposure: vi.fn() }),
);
vi.mock(
  '@api/collections/outliers/services/breakout-collected-signal.util',
  () => ({ captureAndDetectNativeSourceExposureObservation: vi.fn() }),
);

describe('SourcePostsService', () => {
  const logger = createMockLogger();

  const credentialsService = {
    findOne: vi.fn(),
    // Multi-account resolution routes through `resolveBrandAccount`; the
    // double answers with whatever `findOne` is primed to return so the
    // existing cases keep describing one connected account.
    resolveBrandAccount: vi.fn((options: { credentialId?: string | null }) =>
      credentialsService.findOne(options),
    ),
  };
  const sourcePost = {
    count: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    groupBy: vi.fn(),
    upsert: vi.fn(),
  };
  const ingredient = {
    findFirst: vi.fn(),
  };
  const post = {
    create: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
  };
  const listeningTheme = {
    findFirst: vi.fn(),
  };

  const outliers = {
    authorize: vi.fn().mockResolvedValue({}),
    refresh: vi.fn().mockResolvedValue([]),
  };
  let service: SourcePostsService;

  beforeEach(() => {
    vi.clearAllMocks();
    sourcePost.findMany.mockResolvedValue([]);
    service = new SourcePostsService(
      asPrismaService({
        // No reply is stored as a comment.
        $queryRaw: vi.fn().mockResolvedValue([]),
        ingredient,
        listeningTheme,
        post,
        socialMessage: { findFirst: vi.fn().mockResolvedValue(null) },
        sourcePost,
        socialSource: {
          findFirst: vi.fn().mockResolvedValue({ sourceType: 'account' }),
        },
      }),
      logger,
      credentialsService as never,
      outliers as unknown as OutliersService,
    );
  });

  it('captures native evidence after normal upsert in the same detector transaction without an owner actor', async () => {
    const scope = {
      organizationId: 'org-a',
      brandId: 'brand-a',
      credentialId: 'credential-a',
      platform: Platform.TWITTER,
    };
    const attempt = {
      ...scope,
      provider: 'brand-oauth' as const,
      sourceAttemptId: 'attempt-a',
      requestStartedAt: new Date('2026-10-08T12:00:00Z'),
      receivedAt: new Date('2026-10-08T12:00:01Z'),
    };
    const evidence = {
      id: 'tweet-a',
      text: 'Own post',
      platform: SocialSourcePlatform.TWITTER,
      authorId: 'author-a',
      nativeFormat: 'text' as const,
    };
    const collection: SourceCollectResult = {
      provider: 'brand-oauth',
      handle: 'author',
      platform: SocialSourcePlatform.TWITTER,
      posts: [evidence],
      breakoutAttempt: attempt,
    };
    const prepared: BreakoutNativeCaptureInput = {
      ...attempt,
      isPinned: null,
      isPromoted: null,
      exposures: {},
      source: {
        ...scope,
        version: 1,
        sourceKind: 'native_source_post',
        sourcePostId: 'native-a',
        externalId: 'tweet-a',
        format: 'text',
        publishedAt: '2026-10-08T11:00:00Z',
        contentDigest: 'content-a',
        publicationFingerprint: 'publication-a',
        logicalPostId: 'logical-a',
        isResponse: false,
      },
    };
    const tx = {} as Prisma.TransactionClient;
    const transaction = vi.fn(
      async (callback: (tx: Prisma.TransactionClient) => Promise<void>) =>
        callback(tx),
    );
    const source = {
      id: 'source-a',
      organizationId: scope.organizationId,
      brandId: scope.brandId,
      platform: scope.platform,
      handle: 'author',
      userId: 'legacy-bookkeeping-user',
    };
    const currentSource = {
      sourceType: SocialSourceType.OWN_ACCOUNT,
      credentialId: scope.credentialId,
    };
    service = new SourcePostsService(
      asPrismaService({
        sourcePost,
        socialSource: { findFirst: vi.fn(async () => currentSource) },
        $transaction: transaction,
      }),
      logger,
      credentialsService as never,
      outliers as unknown as OutliersService,
    );
    sourcePost.upsert.mockResolvedValue({
      id: 'native-a',
      externalId: 'tweet-a',
    });
    vi.mocked(prepareNativeCollectedExposure).mockResolvedValue(prepared);
    vi.mocked(
      captureAndDetectNativeSourceExposureObservation,
    ).mockResolvedValue({ status: 'captured', observationId: 'observation-a' });
    const posts = [
      {
        organizationId: scope.organizationId,
        brandId: scope.brandId,
        sourceId: source.id,
        platform: scope.platform,
        externalId: 'tweet-a',
        contentType: 'tweet',
        text: evidence.text,
      },
    ];
    await service.upsertCollectedPosts(source, posts, collection);
    expect(prepareNativeCollectedExposure).toHaveBeenCalledWith(
      tx,
      {
        ...scope,
        postId: null,
        nativeSourcePostId: 'native-a',
        externalId: 'tweet-a',
      },
      attempt,
      evidence,
    );
    expect(
      captureAndDetectNativeSourceExposureObservation,
    ).toHaveBeenCalledWith(tx, prepared);
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 60000,
    });
    expect(sourcePost.upsert.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(prepareNativeCollectedExposure).mock.invocationCallOrder[0],
    );
    expect(outliers.refresh).toHaveBeenCalledOnce();
    const captureCalls = vi.mocked(
      captureAndDetectNativeSourceExposureObservation,
    );
    captureCalls.mockClear();
    currentSource.sourceType = SocialSourceType.ACCOUNT;
    await service.upsertCollectedPosts(source, posts, collection);
    expect(captureCalls).not.toHaveBeenCalled();
    currentSource.sourceType = SocialSourceType.OWN_ACCOUNT;
    vi.mocked(prepareNativeCollectedExposure).mockResolvedValue(null);
    await service.upsertCollectedPosts(source, posts, collection);
    expect(captureCalls).not.toHaveBeenCalled();
    expect(sourcePost.upsert).toHaveBeenCalledTimes(3);
  });

  describe('native own-account remix offer (#7708)', () => {
    const scope = {
      brandId: 'brand-a',
      credentialId: 'credential-a',
      organizationId: 'org-a',
      platform: Platform.TWITTER,
    };
    const collection = {
      breakoutAttempt: {
        ...scope,
        provider: 'brand-oauth',
        receivedAt: new Date('2026-10-08T12:00:01Z'),
        requestStartedAt: new Date('2026-10-08T12:00:00Z'),
        sourceAttemptId: 'attempt-a',
      },
      handle: 'author',
      platform: SocialSourcePlatform.TWITTER,
      posts: [
        {
          authorId: 'author-a',
          id: 'tweet-a',
          nativeFormat: 'text',
          platform: SocialSourcePlatform.TWITTER,
          text: 'Own post',
        },
      ],
      provider: 'brand-oauth',
    } as unknown as SourceCollectResult;
    const posts = [
      {
        brandId: scope.brandId,
        contentType: 'tweet',
        externalId: 'tweet-a',
        organizationId: scope.organizationId,
        platform: scope.platform,
        sourceId: 'source-a',
        text: 'Own post',
      },
    ];
    const source = {
      brandId: scope.brandId,
      handle: 'author',
      id: 'source-a',
      organizationId: scope.organizationId,
      platform: scope.platform,
      userId: 'legacy-bookkeeping-user',
    };
    const offerAfterCommit = vi.fn().mockResolvedValue(undefined);
    const credentialFindFirst = vi.fn();

    function build(capture: { status: string } | null) {
      vi.mocked(prepareNativeCollectedExposure).mockResolvedValue(
        capture ? ({} as BreakoutNativeCaptureInput) : null,
      );
      vi.mocked(
        captureAndDetectNativeSourceExposureObservation,
      ).mockResolvedValue(capture as never);
      sourcePost.upsert.mockResolvedValue({
        externalId: 'tweet-a',
        id: 'native-a',
      });
      return new SourcePostsService(
        asPrismaService({
          credential: { findFirst: credentialFindFirst },
          $transaction: vi.fn(async (callback: (tx: unknown) => unknown) =>
            callback({}),
          ),
          socialSource: {
            findFirst: vi.fn(async () => ({
              credentialId: scope.credentialId,
              sourceType: SocialSourceType.OWN_ACCOUNT,
            })),
          },
          sourcePost,
        }),
        logger,
        credentialsService as never,
        outliers as unknown as OutliersService,
        { offerAfterCommit } as unknown as BreakoutRemixOfferService,
      );
    }

    beforeEach(() => {
      credentialFindFirst.mockResolvedValue({ userId: 'member-a' });
    });

    it('offers the remix to the member who connected the account', async () => {
      await build({ status: 'captured' }).upsertCollectedPosts(
        source,
        posts,
        collection,
      );

      expect(offerAfterCommit).toHaveBeenCalledOnce();
      expect(offerAfterCommit).toHaveBeenCalledWith(
        { organizationId: 'org-a', userId: 'member-a' },
        {
          brandId: 'brand-a',
          credentialId: 'credential-a',
          externalId: 'tweet-a',
          organizationId: 'org-a',
          platform: Platform.TWITTER,
        },
      );
    });

    it('re-offers on a replayed capture so the offer service dedups, and never on a held one', async () => {
      await build({ status: 'replayed' }).upsertCollectedPosts(
        source,
        posts,
        collection,
      );
      expect(offerAfterCommit).toHaveBeenCalledOnce();

      offerAfterCommit.mockClear();
      await build({ status: 'held' }).upsertCollectedPosts(
        source,
        posts,
        collection,
      );
      expect(offerAfterCommit).not.toHaveBeenCalled();
    });

    it('offers nothing when no member connected the account, and a failed offer never fails collection', async () => {
      credentialFindFirst.mockResolvedValue({ userId: null });
      await build({ status: 'captured' }).upsertCollectedPosts(
        source,
        posts,
        collection,
      );
      expect(offerAfterCommit).not.toHaveBeenCalled();

      credentialFindFirst.mockRejectedValue(new Error('db down'));
      await expect(
        build({ status: 'captured' }).upsertCollectedPosts(
          source,
          posts,
          collection,
        ),
      ).resolves.toMatchObject({ rejectedCount: 0 });
    });
  });

  it('excludes timeline sources from URL import deduplication within the same live tenant and brand', async () => {
    sourcePost.findFirst.mockResolvedValue(null);
    await service.findByExternalIdScoped(
      { organizationId: 'org-1', brandId: 'brand-1' },
      SocialSourcePlatform.TWITTER,
      '123',
      [SocialSourceType.TIMELINE],
    );
    expect(sourcePost.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        brandId: 'brand-1',
        isDeleted: false,
        externalId: '123',
        platform: SocialSourcePlatform.TWITTER,
        source: {
          is: {
            organizationId: 'org-1',
            brandId: 'brand-1',
            isDeleted: false,
            sourceType: { notIn: [SocialSourceType.TIMELINE] },
          },
        },
      },
    });
  });

  it('propagates outlier refresh failures after storing the account batch', async () => {
    outliers.refresh.mockRejectedValueOnce(new Error('snapshot failed'));
    await expect(
      service.upsertCollectedPosts(
        {
          id: 'source',
          organizationId: 'org',
          brandId: 'brand',
          userId: 'user',
          platform: 'twitter',
          handle: 'author',
        },
        [],
      ),
    ).rejects.toThrow('snapshot failed');
  });

  it('rejects missing and blank external identifiers before the Prisma upsert', async () => {
    const savedPost = { externalId: 'post-1', id: 'source-post-1' };
    const postScope = {
      brandId: 'brand-1',
      organizationId: 'org-1',
      sourceId: 'source-1',
    };
    sourcePost.upsert.mockResolvedValue(savedPost);

    const result = await service.upsertCollectedPosts(
      {
        brandId: 'brand-1',
        handle: 'openai',
        id: 'source-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TWITTER,
        userId: 'user-1',
      },
      [
        {
          ...postScope,
          contentType: 'tweet',
          externalId: undefined as never,
          platform: SocialSourcePlatform.TWITTER,
        },
        {
          ...postScope,
          contentType: 'tweet',
          externalId: '   ',
          platform: SocialSourcePlatform.TWITTER,
        },
        {
          ...postScope,
          contentType: 'tweet',
          externalId: 'post-1',
          platform: SocialSourcePlatform.TWITTER,
        },
      ],
    );

    expect(result).toEqual({ posts: [savedPost], rejectedCount: 2 });
    expect(sourcePost.upsert).toHaveBeenCalledTimes(1);
    expect(sourcePost.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sourceId_externalId: {
            externalId: 'post-1',
            sourceId: 'source-1',
          },
        },
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Rejected collected posts without stable external identifiers',
      { rejectedCount: 2, sourceId: 'source-1' },
    );
  });

  it('puts a saved playback copy back when a recollection replaces the post', async () => {
    const copy = {
      playbackExpiresAtMs: Date.now() + 60_000,
      playbackKey: 'assets/trend-playback/post-1-1.mp4',
      playbackUrl: 'https://cdn.test/assets/trend-playback/post-1-1.mp4',
    };
    sourcePost.findMany.mockResolvedValue([
      { externalId: 'post-1', raw: { provider: 'old', ...copy } },
      { externalId: 'post-2', raw: { provider: 'old' } },
    ]);
    sourcePost.upsert.mockResolvedValue({ externalId: 'post-1', id: 'sp-1' });

    await service.upsertCollectedPosts(
      {
        brandId: 'brand-1',
        handle: 'creator',
        id: 'source-1',
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TIKTOK,
        userId: 'user-1',
      },
      ['post-1', 'post-2'].map((externalId) => ({
        brandId: 'brand-1',
        contentType: 'video',
        externalId,
        organizationId: 'org-1',
        platform: SocialSourcePlatform.TIKTOK,
        raw: { provider: 'new' },
        sourceId: 'source-1',
      })),
    );

    const rawByPost = sourcePost.upsert.mock.calls.map(([args]) => [
      args.where.sourceId_externalId.externalId,
      args.update.raw,
    ]);
    expect(rawByPost).toEqual([
      ['post-1', { provider: 'new', ...copy }],
      ['post-2', { provider: 'new' }],
    ]);
  });

  it('builds a weekly corpus scoped by organization and brand', async () => {
    sourcePost.findMany.mockResolvedValue([
      {
        authorHandle: 'source',
        metrics: { comments: 2, likes: 10 },
        platform: 'twitter',
        publishedAt: new Date('2026-07-08T10:00:00Z'),
        sourceUrl: 'https://x.com/source/status/1',
        text: 'AI content generation is shifting toward operators.',
      },
    ]);

    const result = await service.getWeeklyCorpus('org-1', 'brand-1', 7, 25);

    expect(sourcePost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 25,
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      }),
    );
    expect(result.count).toBe(1);
    expect(result.corpus).toContain('@source');
    expect(result.corpus).toContain('AI content generation');
  });

  it('filters the weekly corpus by explicit sourceIds when provided', async () => {
    sourcePost.findMany.mockResolvedValue([]);

    await service.getWeeklyCorpus('org-1', 'brand-1', 30, 10, {
      sourceIds: ['source-1', 'source-2'],
    });

    expect(sourcePost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
          sourceId: { in: ['source-1', 'source-2'] },
        }),
      }),
    );
  });

  it('filters the weekly corpus by sourceTypes when no explicit sourceIds are given', async () => {
    sourcePost.findMany.mockResolvedValue([]);

    await service.getWeeklyCorpus('org-1', 'brand-1', 30, 10, {
      sourceTypes: ['account'],
    });

    expect(sourcePost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
          source: { is: { sourceType: { in: ['account'] } } },
        }),
      }),
    );
  });

  it('counts recent posts grouped by source for the seed preview', async () => {
    sourcePost.groupBy.mockResolvedValue([
      { _count: { _all: 4 }, sourceId: 'source-1' },
      { _count: { _all: 2 }, sourceId: 'source-2' },
    ]);

    const counts = await service.countRecentPostsBySource(
      'org-1',
      'brand-1',
      30,
    );

    expect(sourcePost.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['sourceId'],
        where: expect.objectContaining({
          brandId: 'brand-1',
          organizationId: 'org-1',
        }),
      }),
    );
    expect(counts).toEqual({ 'source-1': 4, 'source-2': 2 });
  });

  it('paginates imported posts after excluding newer non-imports', async () => {
    sourcePost.findMany.mockResolvedValue([]);
    sourcePost.count.mockResolvedValue(1);

    await service.listByBrand(
      { brandId: 'brand-1', organizationId: 'org-1' },
      { limit: 100, sourceType: 'post' },
    );

    expect(sourcePost.findMany).toHaveBeenCalledWith({
      orderBy: [{ publishedAt: 'desc' }, { collectedAt: 'desc' }],
      take: 100,
      where: {
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        replacedByMessageId: null,
        source: {
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          sourceType: 'post',
        },
      },
    });
    expect(sourcePost.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        source: expect.objectContaining({ sourceType: 'post' }),
      }),
    });
  });

  it('keeps excluded source types out of the page before take and skip', async () => {
    sourcePost.findMany.mockResolvedValue([]);
    sourcePost.count.mockResolvedValue(0);

    await service.listByBrand(
      { brandId: 'brand-1', organizationId: 'org-1' },
      { excludeSourceTypes: [SocialSourceType.OWN_ACCOUNT] },
    );

    const expectedWhere = expect.objectContaining({
      source: {
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        sourceType: { notIn: [SocialSourceType.OWN_ACCOUNT] },
      },
    });
    expect(sourcePost.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expectedWhere }),
    );
    expect(sourcePost.count).toHaveBeenCalledWith({ where: expectedWhere });
  });

  it('filters source posts by the canonical sourceId without loading relations', async () => {
    sourcePost.findMany.mockResolvedValue([]);
    sourcePost.count.mockResolvedValue(0);

    await service.listByBrand(
      { brandId: 'brand-1', organizationId: 'org-1' },
      { sourceId: 'source-1' },
    );

    expect(sourcePost.findMany).toHaveBeenCalledWith({
      orderBy: [{ publishedAt: 'desc' }, { collectedAt: 'desc' }],
      take: 25,
      where: {
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        replacedByMessageId: null,
        sourceId: 'source-1',
      },
    });
  });

  it('creates a quote draft from a scoped source post', async () => {
    sourcePost.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      externalId: 'tweet-1',
      id: 'source-post-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      text: 'Interesting AI post',
    });
    credentialsService.findOne.mockResolvedValue({
      id: 'credential-1',
      platform: 'twitter',
    });
    post.create.mockResolvedValue({
      id: 'draft-1',
      label: 'Quote: @source',
      status: 'draft',
    });

    const result = await service.createDraftFromPost(
      'source-post-1',
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      { actionType: SourcePostActionType.QUOTE },
    );

    expect(credentialsService.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: 'twitter',
      }),
    );
    expect(post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        brandId: 'brand-1',
        credentialId: 'credential-1',
        organizationId: 'org-1',
        quoteTweetId: 'tweet-1',
        sourceActionId: 'source-post-1',
        userId: 'user-1',
      }),
    });
    expect(result.draftId).toBe('draft-1');
  });

  it('drafts from a Threads post for the Threads account, not for X', async () => {
    sourcePost.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      externalId: 'thread-1',
      id: 'source-post-1',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.THREADS,
      text: 'Interesting AI post',
    });
    credentialsService.findOne.mockResolvedValue({
      id: 'credential-1',
      platform: 'threads',
    });
    post.create.mockResolvedValue({ id: 'draft-1' });

    await service.createDraftFromPost(
      'source-post-1',
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      { actionType: SourcePostActionType.QUOTE },
    );

    expect(credentialsService.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'threads' }),
    );
    expect(post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ quoteTweetId: null }),
    });
  });

  it('creates a native repost draft labeled distinctly from quote', async () => {
    sourcePost.findFirst.mockResolvedValue({
      authorHandle: 'genfeed',
      brandId: 'brand-1',
      externalId: 'tweet-2',
      id: 'source-post-2',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      text: 'Ship it',
    });
    credentialsService.findOne.mockResolvedValue({
      id: 'credential-1',
      platform: 'twitter',
    });
    post.create.mockResolvedValue({
      id: 'draft-repost',
      label: 'Repost: @genfeed',
      status: 'draft',
    });

    const result = await service.createDraftFromPost(
      'source-post-2',
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      { actionType: SourcePostActionType.REPOST },
    );

    expect(post.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        label: 'Repost: @genfeed',
        quoteTweetId: null,
        sourceActionId: 'source-post-2',
      }),
    });
    expect(result.draftId).toBe('draft-repost');
  });

  it('validates scoped theme evidence before creating an attributed response draft', async () => {
    sourcePost.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      externalId: 'tweet-3',
      id: 'source-post-3',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      text: 'Theme evidence',
    });
    listeningTheme.findFirst.mockResolvedValue({
      evidence: [
        {
          evidence: { id: 'evidence-1', sourcePostId: 'source-post-3' },
        },
      ],
      id: 'theme-1',
    });
    credentialsService.findOne.mockResolvedValue({
      id: 'credential-1',
      platform: 'twitter',
    });
    post.upsert.mockResolvedValue({
      id: 'draft-attributed',
      status: 'draft',
    });

    const result = await service.createDraftFromPost(
      'source-post-3',
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'legacyUser42' },
      {
        actionType: SourcePostActionType.REPLY,
        listeningEvidenceIds: ['evidence-1'],
        listeningThemeId: 'theme-1',
        listeningTopicId: 'topic-1',
      },
    );

    expect(listeningTheme.findFirst).toHaveBeenCalledWith({
      include: {
        evidence: {
          include: {
            evidence: { select: { id: true, sourcePostId: true } },
          },
          where: {
            evidence: {
              brandId: 'brand-1',
              id: { in: ['evidence-1'] },
              isDeleted: false,
              organizationId: 'org-1',
              topicId: 'topic-1',
            },
          },
        },
      },
      where: {
        brandId: 'brand-1',
        id: 'theme-1',
        isDeleted: false,
        organizationId: 'org-1',
        topic: {
          is: {
            brandId: 'brand-1',
            isDeleted: false,
            organizationId: 'org-1',
          },
        },
        topicId: 'topic-1',
      },
    });
    expect(post.upsert).toHaveBeenCalledWith({
      create: expect.objectContaining({
        listeningEvidenceIds: ['evidence-1'],
        listeningThemeId: 'theme-1',
        listeningTopicId: 'topic-1',
        sourceActionId: 'source-post-3',
        targetIdempotencyKey: expect.stringMatching(/^listening-response:/),
        userId: 'legacyUser42',
      }),
      update: { isDeleted: false },
      where: {
        organizationId_targetIdempotencyKey: {
          organizationId: 'org-1',
          targetIdempotencyKey: expect.stringMatching(/^listening-response:/),
        },
      },
    });
    expect(post.create).not.toHaveBeenCalled();
    expect(result.draftId).toBe('draft-attributed');
  });

  it.each([
    ['missing evidence', { evidence: [], id: 'theme-1' }],
    [
      'foreign evidence',
      {
        evidence: [
          {
            evidence: {
              id: 'foreign-evidence',
              sourcePostId: 'source-post-4',
            },
          },
        ],
        id: 'theme-1',
      },
    ],
    [
      'theme evidence for another source post',
      {
        evidence: [
          {
            evidence: {
              id: 'evidence-1',
              sourcePostId: 'other-source-post',
            },
          },
        ],
        id: 'theme-1',
      },
    ],
  ])('rejects %s before any Post write', async (_label, theme) => {
    sourcePost.findFirst.mockResolvedValue({
      brandId: 'brand-1',
      externalId: 'tweet-4',
      id: 'source-post-4',
      organizationId: 'org-1',
      platform: SocialSourcePlatform.TWITTER,
      text: 'Untrusted evidence',
    });
    listeningTheme.findFirst.mockResolvedValue(theme);

    await expect(
      service.createDraftFromPost(
        'source-post-4',
        { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
        {
          actionType: SourcePostActionType.REPLY,
          listeningEvidenceIds: ['evidence-1'],
          listeningThemeId: 'theme-1',
          listeningTopicId: 'topic-1',
        },
      ),
    ).rejects.toThrow('Listening attribution evidence is unavailable');

    expect(credentialsService.findOne).not.toHaveBeenCalled();
    expect(post.create).not.toHaveBeenCalled();
    expect(post.upsert).not.toHaveBeenCalled();
  });

  it('attaches an image ingredient to a scoped post draft', async () => {
    post.findFirst.mockResolvedValue({
      id: 'post-1',
      ingredientLinks: [{ ingredient: { id: 'existing-ingredient' } }],
    });
    ingredient.findFirst.mockResolvedValue({ id: 'new-ingredient' });
    post.update.mockResolvedValue({ id: 'post-1' });

    const attached = await service.attachIngredientToPost(
      'post-1',
      'new-ingredient',
      { brandId: 'brand-1', organizationId: 'org-1' },
    );

    // The closed contract refuses the post row, so only ids leave the service.
    assertOutputContract(attached);
    expect(attached).toEqual({
      ingredientId: 'new-ingredient',
      postId: 'post-1',
    });

    expect(post.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: 'brand-1',
          id: 'post-1',
          organizationId: 'org-1',
        }),
      }),
    );
    expect(ingredient.findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        brandId: 'brand-1',
        id: 'new-ingredient',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
    expect(post.update).toHaveBeenCalledWith({
      data: expect.objectContaining({
        // The new image joins the end of the slides already attached.
        ingredientLinks: expect.objectContaining({
          createMany: {
            data: [
              {
                ingredientId: 'existing-ingredient',
                position: 0,
              },
              {
                ingredientId: 'new-ingredient',
                position: 1,
              },
            ],
            skipDuplicates: true,
          },
        }),
      }),
      where: {
        brandId: 'brand-1',
        id: 'post-1',
        isDeleted: false,
        organizationId: 'org-1',
      },
    });
  });

  it('rejects an image ingredient outside the scoped brand', async () => {
    post.findFirst.mockResolvedValue({ id: 'post-1', ingredientLinks: [] });
    ingredient.findFirst.mockResolvedValue(null);

    await expect(
      service.attachIngredientToPost('post-1', 'other-brand-ingredient', {
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
    ).rejects.toThrow('Image ingredient not found for post attachment');

    expect(post.update).not.toHaveBeenCalled();
  });

  describe('YouTube outside the Genfeed app', () => {
    const scope = { brandId: 'brand-1', organizationId: 'org-1' };
    const refusal = { response: { code: 'youtube_app_only' } };
    const rows = [
      { id: 'yt', platform: 'youtube' },
      { id: 'x', platform: 'twitter' },
    ];

    beforeEach(() => {
      sourcePost.findFirst.mockResolvedValue(rows[0]);
      sourcePost.findMany.mockImplementation(async ({ where }) =>
        rowsMatchingPlatformWhere(rows, where),
      );
      sourcePost.count.mockImplementation(
        async ({ where }) => rowsMatchingPlatformWhere(rows, where).length,
      );
    });

    it.each(OUTSIDE_CALLERS)(
      'refuses %s a stored YouTube post and a YouTube filter',
      async (_name, caller) => {
        await expect(
          runWithActionOrigin(caller, () => service.findOneScoped('yt', scope)),
        ).rejects.toMatchObject(refusal);
        await expect(
          runWithActionOrigin(caller, async () =>
            service.listByBrand(scope, {
              platform: SocialSourcePlatform.YOUTUBE,
            }),
          ),
        ).rejects.toMatchObject(refusal);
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
        service.listByBrand(scope, {}),
      );
      expect(result.docs.map(({ id }) => id)).toEqual(ids);
      expect(result.total).toBe(ids.length);
    });
  });
});
