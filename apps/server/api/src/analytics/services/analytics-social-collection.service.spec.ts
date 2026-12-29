import type { SocialAnalyticsCollectionInput } from '@api/analytics/analytics-collection-action.types';
import {
  createAnalyticsCollectionWorld,
  createPublicationSource,
  createRevocableAuthorization,
} from '@api/analytics/services/analytics-collection.world.testing';
import { AnalyticsSocialCollectionService } from '@api/analytics/services/analytics-social-collection.service';
import type {
  ServerInstagramAnalytics,
  ServerRemovalAwareAnalytics,
  ServerSocialAnalytics,
} from '@api/server.dependencies';
import { CredentialPlatform, Platform } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-30T12:00:00.000Z');

const PLATFORMS = [
  [CredentialPlatform.INSTAGRAM, 'INSTAGRAM'],
  [CredentialPlatform.TIKTOK, 'TIKTOK'],
  [CredentialPlatform.PINTEREST, 'PINTEREST'],
  [CredentialPlatform.LINKEDIN, 'LINKEDIN'],
  [CredentialPlatform.MASTODON, 'MASTODON'],
] as const;

const answerWith = (status: number, error?: Record<string, unknown>) =>
  Object.assign(new Error('Request failed'), {
    response: { data: error ? { error } : undefined, status },
  });

/** What Meta answers for a media id that no longer exists. */
const missingInstagramMedia = answerWith(400, {
  code: 100,
  error_subcode: 33,
  message:
    "Unsupported get request. Object with ID 'external-1' does not exist, cannot be loaded due to missing permissions, or does not support this operation.",
  type: 'GraphMethodException',
});

function createWorld(
  platform: CredentialPlatform = CredentialPlatform.INSTAGRAM,
  stored: string = 'INSTAGRAM',
) {
  const world = createAnalyticsCollectionWorld();
  world.addPost('post-1', { platform });
  world.addAccount('cred-1', stored);

  /** What was asked of each network. */
  const reads: unknown[][] = [];
  const logins: unknown[][] = [];
  const network = {
    answer: async (): Promise<Record<string, unknown>> => ({
      comments: 2,
      likes: 5,
      views: 42,
    }),
    isReadable: true,
  };
  const social = (name: string) => ({
    getMediaAnalytics: async (...request: unknown[]) => {
      reads.push([name, 'media', ...request]);
      return network.answer();
    },
  });
  const removalAware = (name: string) => ({
    ...social(name),
    isAccountReadable: async (...request: unknown[]) => {
      logins.push([name, ...request]);
      return network.isReadable;
    },
  });
  const instagram = {
    ...removalAware('instagram'),
    getCommentAnalytics: async (...request: unknown[]) => {
      reads.push(['instagram', 'comment', ...request]);
      return { comments: 1, likes: 4 };
    },
  } as unknown as ServerInstagramAnalytics;
  const service = new AnalyticsSocialCollectionService(
    instagram,
    social('linkedin') as unknown as ServerSocialAnalytics,
    removalAware('mastodon') as unknown as ServerRemovalAwareAnalytics,
    social('tiktok') as unknown as ServerSocialAnalytics,
    social('pinterest') as unknown as ServerSocialAnalytics,
    world.postAnalytics,
    world.collectionState,
    world.credentials,
    world.logger,
    world.accountSnapshots,
    {
      getPostAnalytics: async (externalId: string) => {
        reads.push(['reddit', 'media', externalId]);
        return { comments: 2, score: 7 };
      },
    },
  );
  const input = (
    values: Partial<SocialAnalyticsCollectionInput['posts'][number]> = {},
  ): SocialAnalyticsCollectionInput => ({
    attemptKey: 'attempt-1',
    posts: [
      {
        brandId: 'brand-1',
        credentialId: 'cred-1',
        externalId: 'external-1',
        id: 'post-1',
        organizationId: 'org-1',
        platform,
        ...values,
      },
    ],
  });
  const access = createRevocableAuthorization();
  return {
    ...world,
    access,
    collect: (
      values?: Parameters<typeof input>[0],
      authorization = access.authorization,
    ) => service.collect(input(values), authorization),
    input,
    logins,
    network,
    reads,
    service,
  };
}

describe('AnalyticsSocialCollectionService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('collecting a post', () => {
    it.each(PLATFORMS)(
      'stores what %s answers for the account that published the post',
      async (platform, stored) => {
        const world = createWorld(platform, stored);

        await expect(world.collect()).resolves.toEqual({
          brandId: 'brand-1',
          credentialId: 'cred-1',
          organizationId: 'org-1',
        });

        expect(world.reads).toEqual([
          [platform, 'media', 'org-1', 'brand-1', 'external-1', 'cred-1'],
        ]);
        expect(world.metrics()).toEqual([
          expect.objectContaining({
            brandId: 'brand-1',
            credentialId: 'cred-1',
            organizationId: 'org-1',
            platform: stored,
            postId: 'post-1',
            totalComments: 2,
            totalLikes: 5,
          }),
        ]);
        expect(world.post()).toMatchObject({
          analyticsCollectedAt: NOW,
          analyticsCollectionAttemptKey: null,
          analyticsCollectionState: 'ready',
        });
        expect(world.snapshots()).toEqual([
          expect.objectContaining({
            credentialId: 'cred-1',
            organizationId: 'org-1',
            platform: stored,
          }),
        ]);
      },
    );

    it('stores Reddit scores under the selected account', async () => {
      const world = createWorld(CredentialPlatform.REDDIT, 'REDDIT');

      await world.collect();

      expect(world.metrics()).toEqual([
        expect.objectContaining({
          credentialId: 'cred-1',
          organizationId: 'org-1',
          totalComments: 2,
          totalLikes: 7,
        }),
      ]);
      expect(world.post()).toMatchObject({ analyticsCollectionState: 'ready' });
    });

    it('records the follower count an answer carries', async () => {
      const world = createWorld();
      world.network.answer = async () => ({
        comments: 0,
        followersCount: 840,
        likes: 0,
        views: 1,
      });

      await world.collect();

      expect(world.snapshots()).toEqual([
        expect.objectContaining({ followers: 840 }),
      ]);
    });

    it.each([
      ['REELS', 'reel'],
      ['CAROUSEL_ALBUM', 'carousel'],
      ['IMAGE', 'image'],
      ['VIDEO', 'video'],
    ])('names an Instagram %s as a %s', async (answered, stored) => {
      const world = createWorld();
      world.network.answer = async () => ({
        comments: 0,
        learningMetrics: { metrics: {} },
        likes: 0,
        mediaType: answered,
      });
      const seen: unknown[] = [];
      const persist = world.postAnalytics.processInstagramAnalytics.bind(
        world.postAnalytics,
      );
      vi.spyOn(
        world.postAnalytics,
        'processInstagramAnalytics',
      ).mockImplementation(async (postId, analytics, context, actor) => {
        seen.push((analytics as { mediaType?: string }).mediaType);
        await persist(postId, analytics, context, actor);
      });

      await world.collect();

      expect(seen).toEqual([stored]);
    });

    it('reads an Instagram thread child as a comment', async () => {
      const world = createWorld();
      world.network.answer = async () => {
        throw new Error('Tried accessing nonexisting field (comments_count)');
      };

      await world.collect({ isComment: true });

      expect(world.reads).toEqual([
        ['instagram', 'comment', 'org-1', 'brand-1', 'external-1', 'cred-1'],
      ]);
      expect(world.metrics()).toEqual([
        expect.objectContaining({ totalComments: 1, totalLikes: 4 }),
      ]);
      expect(world.post()).toMatchObject({ analyticsCollectionState: 'ready' });
    });

    it('takes exactly one post per run', async () => {
      const world = createWorld();
      const batch = world.input();
      batch.posts.push({ ...world.input().posts[0], id: 'post-2' });

      await expect(
        world.service.collect(batch, world.access.authorization),
      ).rejects.toThrow('requires exactly one post');

      expect(world.reads).toEqual([]);
    });

    it('rejects a platform it cannot read', async () => {
      const world = createWorld(CredentialPlatform.YOUTUBE, 'YOUTUBE');

      await expect(world.collect()).rejects.toThrow(
        'Unsupported social analytics platform',
      );

      expect(world.post()).toMatchObject({
        analyticsCollectionState: 'failed',
      });
    });
  });

  describe('choosing the account', () => {
    it('uses the only connected account for a post that names none', async () => {
      const world = createWorld();

      await world.collect({ credentialId: undefined });

      expect(world.metrics()).toEqual([
        expect.objectContaining({ credentialId: 'cred-1' }),
      ]);
    });

    it.each([
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
      ['another platform', { platform: 'TIKTOK' }],
    ])('reads nothing with an account of %s', async (_name, accountValues) => {
      const world = createWorld();
      world.addAccount('cred-2', 'INSTAGRAM', accountValues);

      await expect(
        world.collect({ credentialId: 'cred-2' }),
      ).rejects.toMatchObject({ status: 409 });

      expect(world.reads).toEqual([]);
      expect(world.metrics()).toEqual([]);
      expect(world.post()).toMatchObject({
        analyticsCollectionError: expect.objectContaining({
          code: 'analytics.account_mismatch',
        }),
        analyticsCollectionState: 'failed',
      });
    });

    it('does not guess between two connected accounts', async () => {
      const world = createWorld();
      world.addAccount('cred-2', 'INSTAGRAM');

      await expect(
        world.collect({ credentialId: undefined }),
      ).rejects.toMatchObject({ status: 409 });

      expect(world.reads).toEqual([]);
      expect(world.post()).toMatchObject({
        analyticsCollectionError: expect.objectContaining({
          code: 'analytics.account_ambiguous',
        }),
      });
    });
  });

  describe('when access is taken away', () => {
    it.each(PLATFORMS)(
      'keeps nothing from %s once the actor lost access during the read',
      async (platform, stored) => {
        const world = createWorld(platform, stored);
        const denied = new Error('key_revoked');
        world.network.answer = async () => {
          world.access.revoke(denied);
          return { comments: 2, likes: 5, views: 42 };
        };

        await expect(world.collect()).rejects.toBe(denied);

        expect(world.metrics()).toEqual([]);
        expect(world.snapshots()).toEqual([]);
        expect(world.post()).toMatchObject({
          analyticsCollectionError: null,
          analyticsCollectionState: 'pending',
        });
      },
    );

    it('refuses an actor of another organization before reading', async () => {
      const world = createWorld();

      await expect(world.collect({ organizationId: 'org-2' })).rejects.toThrow(
        'analytics_collection_actor_scope_changed',
      );

      expect(world.reads).toEqual([]);
    });
  });

  describe('when the read fails', () => {
    it('records a rejection as a failure to retry, not the end of the post', async () => {
      const world = createWorld();
      const rejected = Object.assign(new Error('provider rejected'), {
        status: 422,
      });
      world.network.answer = async () => {
        throw rejected;
      };

      await expect(world.collect()).rejects.toBe(rejected);

      expect(world.post()).toMatchObject({
        analyticsCollectionError: expect.objectContaining({
          isRetryable: true,
        }),
        analyticsCollectionState: 'failed',
        analyticsFailureCount: 1,
        removedFromPlatformAt: null,
      });
    });

    it.each([
      ['an expired login', { code: 190, type: 'OAuthException' }, 400],
      ['a rate limit', { code: 4, type: 'OAuthException' }, 429],
      ['an outage', { code: 2, type: 'OAuthException' }, 503],
      ['an unknown field', { code: 100, type: 'OAuthException' }, 400],
    ])('does not take %s for a missing post', async (_name, error, status) => {
      const world = createWorld();
      const failure = answerWith(status, error);
      world.network.answer = async () => {
        throw failure;
      };

      await expect(world.collect()).rejects.toBe(failure);

      expect(world.post()).toMatchObject({
        analyticsCollectionState: 'failed',
        missingFromPlatformSince: null,
      });
    });

    it.each(PLATFORMS.slice(1, 4))(
      'never marks a %s post missing: its answer does not prove it',
      async (platform, stored) => {
        const world = createWorld(platform, stored);
        const failure = answerWith(404);
        world.network.answer = async () => {
          throw failure;
        };

        await expect(world.collect()).rejects.toBe(failure);

        expect(world.post()).toMatchObject({ missingFromPlatformSince: null });
      },
    );
  });

  describe.each([
    ['Instagram', PLATFORMS[0], missingInstagramMedia],
    ['Mastodon', PLATFORMS[4], answerWith(404)],
  ])('a post %s cannot find', (name, [platform, stored], missing) => {
    const createMissingWorld = () => {
      const world = createWorld(platform, stored);
      world.network.answer = async () => {
        throw missing;
      };
      return world;
    };
    const DAY_AGO = new Date(NOW.getTime() - 86_400_000);

    it('is only noted the first time, and the run ends normally', async () => {
      const world = createMissingWorld();

      await expect(world.collect()).resolves.toEqual({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        organizationId: 'org-1',
      });

      expect(world.post()).toMatchObject({
        analyticsCollectionError: expect.objectContaining({
          code: 'analytics.post_missing',
          isRetryable: true,
          message: `${name} could not find this post.`,
        }),
        analyticsCollectionState: 'failed',
        missingFromPlatformSince: NOW,
        removedFromPlatformAt: null,
      });
      expect(world.logins).toEqual([]);
    });

    it('counts as removed when the same account still reads and misses it again', async () => {
      const world = createMissingWorld();
      Object.assign(world.post() ?? {}, { missingFromPlatformSince: DAY_AGO });

      await world.collect();

      expect(world.logins).toEqual([[platform, 'org-1', 'brand-1', 'cred-1']]);
      expect(world.post()).toMatchObject({ removedFromPlatformAt: NOW });
    });

    it('stays published when the login can no longer read the account', async () => {
      const world = createMissingWorld();
      Object.assign(world.post() ?? {}, { missingFromPlatformSince: DAY_AGO });
      world.network.isReadable = false;

      await world.collect();

      expect(world.post()).toMatchObject({ removedFromPlatformAt: null });
    });

    it('does not ask about the login for an actor who lost access', async () => {
      const world = createMissingWorld();
      Object.assign(world.post() ?? {}, { missingFromPlatformSince: DAY_AGO });
      const denied = new Error('key_revoked');
      world.network.answer = async () => {
        world.access.revoke(denied);
        throw missing;
      };

      await expect(world.collect()).rejects.toBe(denied);

      expect(world.logins).toEqual([]);
      expect(world.post()).toMatchObject({ removedFromPlatformAt: null });
    });

    it('proves nothing for a post that does not name its account', async () => {
      const world = createMissingWorld();

      await expect(world.collect({ credentialId: undefined })).rejects.toBe(
        missing,
      );

      expect(world.post()).toMatchObject({ missingFromPlatformSince: null });
    });
  });

  describe('content learning', () => {
    const learningMetrics = { metrics: {} };

    it('records the publication proof taken before the read, with the read window', async () => {
      const world = createWorld();
      const source = createPublicationSource(Platform.INSTAGRAM, 'external-1');
      const prepared: unknown[] = [];
      vi.spyOn(
        world.postAnalytics,
        'prepareLearningObservation',
      ).mockImplementation(async (input) => {
        prepared.push(input);
        vi.setSystemTime(new Date('2026-09-30T12:00:01Z'));
        return source;
      });
      world.network.answer = async () => {
        vi.setSystemTime(new Date('2026-09-30T12:00:02Z'));
        return { comments: 0, learningMetrics, likes: 0, views: 42 };
      };

      await world.collect();

      expect(prepared).toEqual([
        {
          brandId: 'brand-1',
          credentialId: 'cred-1',
          externalId: 'external-1',
          organizationId: 'org-1',
          platform: CredentialPlatform.INSTAGRAM,
          postId: 'post-1',
        },
      ]);
      expect(world.observations).toEqual([
        expect.objectContaining({
          credentialId: 'cred-1',
          organizationId: 'org-1',
          postId: 'post-1',
          publicationSource: source,
          receivedAt: new Date('2026-09-30T12:00:02Z'),
          requestStartedAt: new Date('2026-09-30T12:00:01Z'),
        }),
      ]);
    });

    it('stores metrics without a learning record when there is no proof', async () => {
      const world = createWorld();
      world.network.answer = async () => ({
        comments: 0,
        learningMetrics,
        likes: 0,
        views: 42,
      });

      await world.collect();

      expect(world.metrics()).toHaveLength(1);
      expect(world.observations).toEqual([]);
    });

    it('does not read the network when preparing the proof fails', async () => {
      const world = createWorld();
      const failure = new Error('preparation DB');
      vi.spyOn(
        world.postAnalytics,
        'prepareLearningObservation',
      ).mockRejectedValue(failure);

      await expect(world.collect()).rejects.toBe(failure);

      expect(world.reads).toEqual([]);
    });
  });
});
