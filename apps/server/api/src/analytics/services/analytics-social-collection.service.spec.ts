import type { SocialAnalyticsCollectionInput } from '@api/analytics/analytics-collection-action.types';
import { analyticsCollectionAuthorizationFixture } from '@api/analytics/analytics-collection-authorization.fixture';
import { learningHash } from '@api/collections/content-learning/services/learning-operation.service';
import {
  learningPublicationFinalizationVersionV1,
  learningPublicationPostVersionV1,
} from '@api/collections/content-learning/services/learning-publication-source.helper';
import type {
  ServerCredentialStore,
  ServerInstagramAnalytics,
  ServerLogger,
  ServerPostAnalytics,
  ServerPosts,
} from '@api/server.dependencies';
import { CredentialPlatform, Platform } from '@genfeedai/contracts';
import type { ServerAnalyticsCollectionState } from '@genfeedai/contracts/interfaces';
import type { LearningPublicationSourceV1 } from '@genfeedai/contracts/interfaces/analytics/outlier-persistence.interface';
import { AnalyticsSocialCollectionService } from './analytics-social-collection.service';

function createHarness() {
  const socialAnalytics = {
    getCommentAnalytics: vi.fn().mockResolvedValue({ comments: 1, likes: 4 }),
    getMediaAnalytics: vi.fn().mockResolvedValue({ views: 42 }),
    isAccountReadable: vi.fn().mockResolvedValue(true),
  } satisfies ServerInstagramAnalytics;
  const postAnalytics = {
    prepareLearningObservation: vi
      .fn<ServerPostAnalytics['prepareLearningObservation']>()
      .mockResolvedValue(null),
    processInstagramAnalytics: vi.fn().mockResolvedValue(undefined),
    processLinkedInAnalytics: vi.fn().mockResolvedValue(undefined),
    processMastodonAnalytics: vi.fn().mockResolvedValue(undefined),
    processRedditAnalytics: vi.fn().mockResolvedValue(undefined),
    processPinterestAnalytics: vi.fn().mockResolvedValue(undefined),
    processTikTokAnalytics: vi.fn().mockResolvedValue(undefined),
    processTwitterAnalytics: vi.fn().mockResolvedValue(undefined),
    processYouTubeAnalytics: vi.fn().mockResolvedValue(undefined),
  } satisfies ServerPostAnalytics;
  const posts = {
    patch: vi.fn().mockResolvedValue(undefined),
  } satisfies ServerPosts;
  const collectionState = {
    markFailed: vi.fn().mockResolvedValue(undefined),
    markFailedBatch: vi.fn().mockResolvedValue(undefined),
    markFailedTargets: vi.fn().mockResolvedValue(undefined),
    markMissing: vi.fn().mockResolvedValue(undefined),
    markReady: vi.fn().mockResolvedValue(undefined),
    markReadyBatch: vi.fn().mockResolvedValue(undefined),
  } satisfies ServerAnalyticsCollectionState;
  const logger = {
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  } satisfies ServerLogger;
  const findOne = vi.fn().mockResolvedValue({
    brandId: 'brand-1',
    id: 'cred-1',
    organizationId: 'org-1',
    platform: 'INSTAGRAM',
  });
  const credentials = {
    findAll: vi.fn(),
    findBrandAccounts: vi.fn(),
    findConnectedAccounts: vi.fn().mockResolvedValue([{ id: 'cred-1' }]),
    findOne,
    mergeWarmupSignals: vi.fn(),
    patch: vi.fn(),
    resolveBrandAccount: vi.fn(),
  } as unknown as ServerCredentialStore;
  const accountSnapshots = {
    upsertDailySnapshot: vi.fn().mockResolvedValue(undefined),
  };
  const service = new AnalyticsSocialCollectionService(
    socialAnalytics,
    socialAnalytics,
    socialAnalytics,
    socialAnalytics,
    socialAnalytics,
    postAnalytics,
    posts,
    collectionState,
    credentials,
    logger,
    accountSnapshots as never,
    { getPostAnalytics: async () => ({ score: 7, comments: 2 }) },
  );
  return {
    accountSnapshots,
    collectionState,
    credentials,
    findOne,
    postAnalytics,
    posts,
    service,
    socialAnalytics,
  };
}

function input(
  platform = CredentialPlatform.INSTAGRAM,
): SocialAnalyticsCollectionInput {
  return {
    attemptKey: 'attempt-1',
    posts: [
      {
        brandId: 'brand-1',
        credentialId: 'cred-1',
        externalId: 'external-1',
        id: 'post-1',
        organizationId: 'org-1',
        platform,
      },
    ],
  };
}

describe('AnalyticsSocialCollectionService', () => {
  it('attributes Reddit scores to the selected account', async () => {
    const h = createHarness();
    h.findOne.mockResolvedValue({
      brandId: 'brand-1',
      organizationId: 'org-1',
      id: 'cred-1',
      platform: 'REDDIT',
    });
    await h.service.collect(
      input(CredentialPlatform.REDDIT),
      analyticsCollectionAuthorizationFixture,
    );
    expect(h.postAnalytics.processRedditAnalytics).toHaveBeenCalledWith(
      'post-1',
      { score: 7, comments: 2 },
      expect.objectContaining({
        credentialId: 'cred-1',
        brandId: 'brand-1',
        organizationId: 'org-1',
      }),
      analyticsCollectionAuthorizationFixture,
    );
  });
  it.each([
    CredentialPlatform.INSTAGRAM,
    CredentialPlatform.TIKTOK,
    CredentialPlatform.PINTEREST,
    CredentialPlatform.LINKEDIN,
    CredentialPlatform.MASTODON,
  ])(
    'propagates a native denial after %s returns without recording provider failure',
    async (platform) => {
      const h = createHarness();
      h.findOne.mockResolvedValue({
        brandId: 'brand-1',
        id: 'cred-1',
        organizationId: 'org-1',
        platform: platform.toUpperCase(),
      });
      const denied = new Error('key_revoked');
      let revoked = false;
      const authorization = {
        ...analyticsCollectionAuthorizationFixture,
        admit: vi.fn(async () => {
          if (revoked) throw denied;
        }),
      };
      h.socialAnalytics.getMediaAnalytics.mockImplementation(async () => {
        revoked = true;
        return { views: 42 };
      });
      await expect(
        h.service.collect(input(platform), authorization),
      ).rejects.toBe(denied);
      expect(h.socialAnalytics.getMediaAnalytics).toHaveBeenCalledOnce();
      for (const process of [
        h.postAnalytics.processInstagramAnalytics,
        h.postAnalytics.processTikTokAnalytics,
        h.postAnalytics.processPinterestAnalytics,
        h.postAnalytics.processLinkedInAnalytics,
        h.postAnalytics.processMastodonAnalytics,
      ])
        expect(process).not.toHaveBeenCalled();
      expect(h.collectionState.markFailed).not.toHaveBeenCalled();
      expect(h.collectionState.markReady).not.toHaveBeenCalled();
      expect(h.posts.patch).not.toHaveBeenCalled();
      expect(h.accountSnapshots.upsertDailySnapshot).not.toHaveBeenCalled();
    },
  );
  describe('media Instagram cannot find', () => {
    const missingMedia = Object.assign(new Error('Request failed'), {
      response: {
        data: {
          error: {
            code: 100,
            error_subcode: 33,
            message:
              "Unsupported get request. Object with ID 'external-1' does not exist, cannot be loaded due to missing permissions, or does not support this operation.",
            type: 'GraphMethodException',
          },
        },
        status: 400,
      },
    });

    it('records the sighting and keeps asking about the post', async () => {
      const h = createHarness();
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(missingMedia);

      await h.service.collect(input(), analyticsCollectionAuthorizationFixture);

      expect(h.collectionState.markMissing).toHaveBeenCalledWith(
        expect.objectContaining({ attemptKey: 'attempt-1', id: 'post-1' }),
        {
          code: 'analytics.post_missing',
          isRetryable: true,
          message: 'Instagram could not find this post.',
        },
        expect.any(Function),
      );
      expect(h.collectionState.markFailed).not.toHaveBeenCalled();
      expect(h.collectionState.markReady).not.toHaveBeenCalled();
      expect(h.posts.patch).not.toHaveBeenCalled();
    });

    it('proves the login with the account the post was published from', async () => {
      const h = createHarness();
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(missingMedia);
      h.socialAnalytics.isAccountReadable.mockResolvedValue(false);

      await h.service.collect(input(), analyticsCollectionAuthorizationFixture);

      const isAccountReadable =
        h.collectionState.markMissing.mock.calls[0]?.[2];
      await expect(isAccountReadable()).resolves.toBe(false);
      expect(h.socialAnalytics.isAccountReadable).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'cred-1',
      );
    });

    it('proves nothing for a post that does not name its account', async () => {
      const h = createHarness();
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(missingMedia);
      const data = input();
      for (const post of data.posts) {
        post.credentialId = undefined;
      }

      await expect(
        h.service.collect(data, analyticsCollectionAuthorizationFixture),
      ).rejects.toBe(missingMedia);
      expect(h.collectionState.markMissing).not.toHaveBeenCalled();
    });

    it.each([
      ['an expired login', { code: 190, type: 'OAuthException' }, 400],
      ['a rate limit', { code: 4, type: 'OAuthException' }, 429],
      ['an outage', { code: 2, type: 'OAuthException' }, 503],
      ['an unknown field', { code: 100, type: 'OAuthException' }, 400],
    ])('does not take %s for a missing post', async (_name, error, status) => {
      const h = createHarness();
      const failure = Object.assign(new Error('Request failed'), {
        response: { data: { error }, status },
      });
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(failure);

      await expect(
        h.service.collect(input(), analyticsCollectionAuthorizationFixture),
      ).rejects.toBe(failure);
      expect(h.collectionState.markMissing).not.toHaveBeenCalled();
      expect(h.collectionState.markFailed).toHaveBeenCalledOnce();
    });
  });

  describe('a status Mastodon cannot find', () => {
    const answer = (status: number) =>
      Object.assign(new Error('Request failed'), { response: { status } });

    it('records the sighting and proves the login with the same account', async () => {
      const h = createHarness();
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(answer(404));
      h.findOne.mockResolvedValue({
        brandId: 'brand-1',
        id: 'cred-1',
        organizationId: 'org-1',
        platform: 'MASTODON',
      });

      await h.service.collect(
        input(CredentialPlatform.MASTODON),
        analyticsCollectionAuthorizationFixture,
      );

      const [target, failure, isAccountReadable] =
        h.collectionState.markMissing.mock.calls[0] ?? [];
      expect(target).toMatchObject({ id: 'post-1' });
      expect(failure).toMatchObject({
        message: 'Mastodon could not find this post.',
      });
      await isAccountReadable();
      expect(h.socialAnalytics.isAccountReadable).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'cred-1',
      );
    });
  });

  it.each([
    CredentialPlatform.TIKTOK,
    CredentialPlatform.PINTEREST,
    CredentialPlatform.LINKEDIN,
  ])(
    'never marks a %s post missing: its answer does not prove it',
    async (platform) => {
      const h = createHarness();
      const failure = Object.assign(new Error('Request failed'), {
        response: { status: 404 },
      });
      h.socialAnalytics.getMediaAnalytics.mockRejectedValue(failure);
      h.findOne.mockResolvedValue({
        brandId: 'brand-1',
        id: 'cred-1',
        organizationId: 'org-1',
        platform: platform.toUpperCase(),
      });

      await expect(
        h.service.collect(
          input(platform),
          analyticsCollectionAuthorizationFixture,
        ),
      ).rejects.toBe(failure);
      expect(h.collectionState.markMissing).not.toHaveBeenCalled();
    },
  );

  it('collects and finalizes exactly one action item', async () => {
    const harness = createHarness();

    await harness.service.collect(
      input(),
      analyticsCollectionAuthorizationFixture,
    );

    expect(harness.socialAnalytics.getMediaAnalytics).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'external-1',
      'cred-1',
    );
    expect(
      harness.postAnalytics.processInstagramAnalytics,
    ).toHaveBeenCalledWith(
      'post-1',
      { mediaType: undefined, views: 42 },
      {
        brandId: 'brand-1',
        credentialId: 'cred-1',
        learningObservation: {
          receivedAt: expect.any(Date),
          requestStartedAt: expect.any(Date),
          sourceAttemptId: expect.any(String),
        },
        organizationId: 'org-1',
      },
      analyticsCollectionAuthorizationFixture,
    );
    expect(
      harness.postAnalytics.processInstagramAnalytics.mock.calls[0]?.[2]
        ?.learningObservation,
    ).not.toHaveProperty('publicationSource');
    expect(harness.collectionState.markReady).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1', organizationId: 'org-1' }),
    );
    expect(harness.accountSnapshots.upsertDailySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        credentialId: 'cred-1',
        organizationId: 'org-1',
        platform: CredentialPlatform.INSTAGRAM,
      }),
    );
  });

  it('saves the metrics a comment has for an Instagram thread child', async () => {
    const harness = createHarness();
    harness.socialAnalytics.getMediaAnalytics.mockRejectedValue(
      new Error('Tried accessing nonexisting field (comments_count)'),
    );
    const child = input();
    child.posts[0].isComment = true;

    await harness.service.collect(
      child,
      analyticsCollectionAuthorizationFixture,
    );

    expect(
      harness.postAnalytics.processInstagramAnalytics,
    ).toHaveBeenCalledWith(
      'post-1',
      { comments: 1, likes: 4, mediaType: undefined },
      expect.objectContaining({ credentialId: 'cred-1' }),
      analyticsCollectionAuthorizationFixture,
    );
    expect(harness.collectionState.markReady).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'post-1' }),
    );
  });

  it.each([
    ['keeps measuring a post whose account login expired', 401, []],
    [
      'stops measuring a post the provider rejects',
      422,
      [['post-1', { isAnalyticsEnabled: false }]],
    ],
  ])('%s', async (_name, status, patches) => {
    const harness = createHarness();
    const error = Object.assign(new Error('provider rejected'), { status });
    vi.mocked(harness.socialAnalytics.getMediaAnalytics).mockRejectedValue(
      error,
    );

    await expect(
      harness.service.collect(input(), analyticsCollectionAuthorizationFixture),
    ).rejects.toBe(error);

    expect(harness.collectionState.markFailed).toHaveBeenCalled();
    expect(harness.posts.patch.mock.calls).toEqual(patches);
  });

  it('rejects batch-shaped inputs at the action boundary', async () => {
    const harness = createHarness();
    const batch = input();
    const post = batch.posts[0];
    if (!post) {
      throw new Error('test fixture requires a post');
    }
    batch.posts.push({ ...post, id: 'post-2' });

    await expect(
      harness.service.collect(batch, analyticsCollectionAuthorizationFixture),
    ).rejects.toThrow('requires exactly one post');
  });
});

function collectionSource(
  platform: Platform,
  organizationId: string,
  brandId: string,
  credentialId: string,
  postId: string,
  externalId: string,
): LearningPublicationSourceV1 {
  const association = {
    version: 1 as const,
    organizationId,
    brandId,
    credentialId,
    postId,
    externalId,
    platform,
    approvalId: 'approval',
    approvalOperationId: 'operation',
    versionPinId: 'pin',
    publishedAt: '2026-09-28T12:00:00.000Z',
    contentDigest: `sha256:v1:${'a'.repeat(64)}`,
    postSourceVersion: learningPublicationPostVersionV1({
      organizationId,
      brandId,
      credentialId,
      postId,
      externalId,
      platform,
      publishedAt: '2026-09-28T12:00:00.000Z',
      description: 'text',
    }),
  };
  return {
    ...association,
    finalizationId: 'finalization',
    finalizationVersion: learningPublicationFinalizationVersionV1(association),
    approvalVersion: learningHash(['approval']),
  };
}

describe('C3 social source preparation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it('prepares exact resolved attribution before provider and transports canonical proof', async () => {
    const h = createHarness(),
      data = input(),
      post = data.posts[0];
    if (!post) throw new Error('Missing fixture post');
    const source = collectionSource(
        Platform.INSTAGRAM,
        post.organizationId,
        post.brandId,
        'cred-1',
        post.id,
        post.externalId,
      ),
      trace: string[] = [];
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-30T11:59:59Z'));
    h.postAnalytics.prepareLearningObservation.mockImplementation(async () => {
      trace.push('prepare');
      vi.setSystemTime(new Date('2026-09-30T12:00:00Z'));
      return source;
    });
    h.socialAnalytics.getMediaAnalytics.mockImplementation(async () => {
      trace.push('provider');
      vi.setSystemTime(new Date('2026-09-30T12:00:01Z'));
      return { views: 42 };
    });
    h.postAnalytics.processInstagramAnalytics.mockImplementation(async () => {
      trace.push('persist');
    });
    await h.service.collect(data, analyticsCollectionAuthorizationFixture);
    expect(trace).toEqual(['prepare', 'provider', 'persist']);
    expect(
      h.postAnalytics.prepareLearningObservation,
    ).toHaveBeenCalledExactlyOnceWith({
      organizationId: post.organizationId,
      brandId: post.brandId,
      credentialId: 'cred-1',
      postId: post.id,
      platform: post.platform,
      externalId: post.externalId,
    });
    expect(h.postAnalytics.processInstagramAnalytics).toHaveBeenCalledWith(
      post.id,
      expect.objectContaining({ views: 42 }),
      expect.objectContaining({
        learningObservation: expect.objectContaining({
          publicationSource: source,
        }),
      }),
      analyticsCollectionAuthorizationFixture,
    );
    expect(
      h.postAnalytics.processInstagramAnalytics.mock.calls[0]?.[2]
        ?.learningObservation,
    ).toMatchObject({
      requestStartedAt: new Date('2026-09-30T12:00:00Z'),
      receivedAt: new Date('2026-09-30T12:00:01Z'),
    });
    expect(h.socialAnalytics.getMediaAnalytics).toHaveBeenCalledOnce();
  });
  it('preparation failure prevents provider IO', async () => {
    const h = createHarness(),
      error = new Error('preparation DB');
    h.postAnalytics.prepareLearningObservation.mockRejectedValue(error);
    await expect(
      h.service.collect(input(), analyticsCollectionAuthorizationFixture),
    ).rejects.toBe(error);
    expect(h.socialAnalytics.getMediaAnalytics).not.toHaveBeenCalled();
  });
});
