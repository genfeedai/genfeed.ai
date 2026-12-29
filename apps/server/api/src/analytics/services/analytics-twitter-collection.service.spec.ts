import { AnalyticsBatch } from '@api/analytics/analytics-batch';
import type { TwitterAnalyticsCollectionInput } from '@api/analytics/analytics-collection-action.types';
import {
  createAnalyticsCollectionWorld,
  createPublicationSource,
  createRevocableAuthorization,
} from '@api/analytics/services/analytics-collection.world.testing';
import { AnalyticsTwitterCollectionService } from '@api/analytics/services/analytics-twitter-collection.service';
import type {
  ServerCapturedReplyAnalytics,
  ServerTwitterAnalytics,
} from '@api/server.dependencies';
import { CredentialPlatform, Platform } from '@genfeedai/contracts';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-09-30T12:00:00.000Z');
const METRICS = {
  bookmarks: 1,
  comments: 2,
  followersCount: 840,
  likes: 5,
  retweets: 3,
  views: 42,
};

const failWith = (values: Record<string, unknown>) =>
  Object.assign(new Error('Request failed'), values);

function createWorld() {
  const world = createAnalyticsCollectionWorld();
  world.addPost('post-1', { platform: CredentialPlatform.TWITTER });
  world.addAccount('cred-1', 'TWITTER');

  /** What was asked of X. */
  const reads: unknown[][] = [];
  const refreshes: unknown[][] = [];
  const x = {
    accessToken: EncryptionUtil.encrypt('token-1') as string | null,
    answer: async (): Promise<Map<string, unknown>> =>
      new Map([['tweet-1', METRICS]]),
    refresh: async (): Promise<string | null> =>
      EncryptionUtil.encrypt('token-2'),
  };
  const twitter: ServerTwitterAnalytics = {
    getMediaAnalyticsBatch: async (tweetIds, accessToken) => {
      reads.push([tweetIds, accessToken]);
      return x.answer();
    },
    getValidCredential: async () => ({ accessToken: x.accessToken }),
    refreshToken: async (...request) => {
      refreshes.push(request);
      return { accessToken: await x.refresh() };
    },
  };
  const service = new AnalyticsTwitterCollectionService(
    twitter,
    world.postAnalytics,
    world.credentials,
    world.collectionState,
    world.logger,
    world.accountSnapshots,
  );
  const input = (
    values: Partial<TwitterAnalyticsCollectionInput> = {},
  ): TwitterAnalyticsCollectionInput => ({
    attemptKey: 'attempt-1',
    credentialId: 'cred-1',
    posts: [
      {
        brandId: 'brand-1',
        externalId: 'tweet-1',
        id: 'post-1',
        organizationId: 'org-1',
      },
    ],
    ...values,
  });
  const access = createRevocableAuthorization();
  return {
    ...world,
    access,
    collect: (values?: Partial<TwitterAnalyticsCollectionInput>) =>
      service.collect(input(values), access.authorization),
    collectReply: (replies: ServerCapturedReplyAnalytics) =>
      service.collectReply(input(), replies, access.authorization),
    input,
    reads,
    refreshes,
    x,
  };
}

describe('AnalyticsTwitterCollectionService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stores the post's metrics and follower count, read with the account's own token", async () => {
    const world = createWorld();

    await expect(world.collect()).resolves.toEqual({
      brandId: 'brand-1',
      credentialId: 'cred-1',
      organizationId: 'org-1',
    });

    expect(world.reads).toEqual([[['tweet-1'], 'token-1']]);
    expect(world.metrics()).toEqual([
      expect.objectContaining({
        credentialId: 'cred-1',
        organizationId: 'org-1',
        platform: 'TWITTER',
        postId: 'post-1',
        totalComments: 2,
        totalLikes: 5,
        totalSaves: 1,
        totalShares: 3,
        totalViews: 42,
      }),
    ]);
    expect(world.post()).toMatchObject({
      analyticsCollectionState: 'ready',
    });
    expect(world.snapshots()).toEqual([
      expect.objectContaining({
        credentialId: 'cred-1',
        followers: 840,
        organizationId: 'org-1',
        platform: 'TWITTER',
      }),
    ]);
  });

  it('takes exactly one post per run and marks every post it was given', async () => {
    const world = createWorld();
    world.addPost('post-2', { platform: CredentialPlatform.TWITTER });
    const [post] = world.input().posts;

    await expect(
      world.collect({ posts: [post, { ...post, id: 'post-2' }] }),
    ).rejects.toThrow('requires exactly one post');

    expect(world.reads).toEqual([]);
    expect(world.post('post-2')).toMatchObject({
      analyticsCollectionState: 'failed',
    });
  });

  it.each([
    ['another organization', { organizationId: 'org-2' }],
    ['another brand', { brandId: 'brand-2' }],
    ['another platform', { platform: 'INSTAGRAM' }],
  ])('reads nothing with an account of %s', async (_name, values) => {
    const world = createWorld();
    world.addAccount('cred-2', 'TWITTER', values);

    await expect(world.collect({ credentialId: 'cred-2' })).rejects.toThrow(
      'Credential cred-2 not found',
    );

    expect(world.reads).toEqual([]);
    expect(world.post()).toMatchObject({ analyticsCollectionState: 'failed' });
  });

  it('does not ask X without a token', async () => {
    const world = createWorld();
    world.x.accessToken = null;

    await expect(world.collect()).rejects.toThrow(
      'Twitter analytics credential missing accessToken',
    );

    expect(world.reads).toEqual([]);
    expect(world.post()).toMatchObject({ analyticsCollectionState: 'failed' });
  });

  describe('a rejected token', () => {
    it('is refreshed once and only the successful read is stored', async () => {
      const world = createWorld();
      world.x.answer = async () => {
        if (world.reads.length === 1) throw failWith({ code: 401 });
        return new Map([['tweet-1', METRICS]]);
      };

      await world.collect();

      expect(world.refreshes).toEqual([['org-1', 'brand-1', 'cred-1']]);
      expect(world.reads.map(([, token]) => token)).toEqual([
        'token-1',
        'token-2',
      ]);
      expect(world.metrics()).toHaveLength(1);
      expect(world.post()).toMatchObject({ analyticsCollectionState: 'ready' });
    });

    it.each([
      [401, 2, 1],
      [403, 1, 0],
    ])(
      'gives up on a repeated %s after %s reads',
      async (code, readCount, refreshCount) => {
        const world = createWorld();
        const refused = failWith({ code });
        world.x.answer = async () => {
          throw refused;
        };

        await expect(world.collect()).rejects.toBe(refused);

        expect(world.reads).toHaveLength(readCount);
        expect(world.refreshes).toHaveLength(refreshCount);
        expect(world.metrics()).toEqual([]);
      },
    );

    it('keeps the refusal when no new token can be had', async () => {
      const world = createWorld();
      const refused = failWith({ code: 401 });
      world.x.answer = async () => {
        throw refused;
      };
      world.x.refresh = async () => null;

      await expect(world.collect()).rejects.toBe(refused);

      expect(world.reads).toHaveLength(1);
    });
  });

  describe('when access is taken away', () => {
    it('touches nothing for an actor already refused', async () => {
      const world = createWorld();
      const denied = new Error('key_revoked');
      world.access.revoke(denied);

      await expect(world.collect()).rejects.toBe(denied);

      expect(world.reads).toEqual([]);
      expect(world.post()).toMatchObject({
        analyticsCollectionState: 'pending',
      });
    });

    it('stores nothing from a read during which access was lost', async () => {
      const world = createWorld();
      const denied = new Error('membership_revoked');
      world.x.answer = async () => {
        world.access.revoke(denied);
        return new Map([['tweet-1', METRICS]]);
      };

      await expect(world.collect()).rejects.toBe(denied);

      expect(world.metrics()).toEqual([]);
      expect(world.snapshots()).toEqual([]);
      expect(world.post()).toMatchObject({
        analyticsCollectionState: 'pending',
      });
    });

    it.each([
      ['the refused read', 'read', 0],
      ['the token refresh', 'refresh', 1],
    ])(
      'stops the recovery when brand access is lost during %s',
      async (_name, stage, refreshCount) => {
        const world = createWorld();
        const denied = new Error('brand_revoked');
        const revoke = () => world.access.revoke(denied, { brandOnly: true });
        world.x.answer = async () => {
          if (stage === 'read') revoke();
          throw failWith({ code: 401 });
        };
        world.x.refresh = async () => {
          revoke();
          return EncryptionUtil.encrypt('token-2');
        };

        await expect(world.collect()).rejects.toBe(denied);

        expect(world.refreshes).toHaveLength(refreshCount);
        expect(world.reads).toHaveLength(1);
        expect(world.post()).toMatchObject({
          analyticsCollectionState: 'pending',
        });
      },
    );
  });

  it('leaves a post X has no numbers for yet to be tried again, without a fault', async () => {
    const world = createWorld();
    world.x.answer = async () => new Map();

    await expect(world.collect()).resolves.toMatchObject({
      credentialId: 'cred-1',
    });

    expect(world.post()).toMatchObject({
      analyticsCollectionError: expect.objectContaining({
        code: 'analytics.metrics_delayed',
        isRetryable: true,
      }),
      analyticsCollectionState: 'failed',
    });
    expect(world.metrics()).toEqual([]);
    expect(world.snapshots()).toEqual([]);
  });

  it('notes a post X says does not exist, and removes it on a later miss without another read', async () => {
    const world = createWorld();
    world.x.answer = async () => {
      const batch = new AnalyticsBatch<unknown>();
      batch.missingIds.add('tweet-1');
      return batch;
    };

    await world.collect();

    expect(world.post()).toMatchObject({
      analyticsCollectionError: expect.objectContaining({
        code: 'analytics.post_missing',
      }),
      missingFromPlatformSince: NOW,
      removedFromPlatformAt: null,
    });

    const nextDay = new Date(NOW.getTime() + 86_400_000);
    vi.setSystemTime(nextDay);
    Object.assign(world.post() ?? {}, {
      analyticsCollectionAttemptKey: 'attempt-1',
    });
    await world.collect();

    expect(world.post()).toMatchObject({ removedFromPlatformAt: nextDay });
    expect(world.reads).toHaveLength(2);
  });

  it.each([
    ['no credits left', { code: 402, data: { title: 'CreditsDepleted' } }],
    [
      'a reached spend cap',
      {
        code: 403,
        data: { type: 'https://api.x.com/2/problems/spend-cap-reached' },
      },
    ],
    ['a rate limit', { code: 429, rateLimit: { remaining: '0' } }],
  ])('never takes %s for a missing post', async (_name, values) => {
    const world = createWorld();
    const failure = failWith(values);
    world.x.answer = async () => {
      throw failure;
    };

    await expect(world.collect()).rejects.toBe(failure);

    expect(world.post()).toMatchObject({
      analyticsCollectionState: 'failed',
      missingFromPlatformSince: null,
    });
  });

  it('records an outage as a failure to retry', async () => {
    const world = createWorld();
    const unavailable = failWith({ status: 503 });
    world.x.answer = async () => {
      throw unavailable;
    };

    await expect(world.collect()).rejects.toBe(unavailable);

    expect(world.post()).toMatchObject({
      analyticsCollectionError: expect.objectContaining({
        code: 'analytics.provider_unavailable',
        isRetryable: true,
      }),
    });
  });

  it('marks the post failed and reports the error when storing its metrics fails', async () => {
    const world = createWorld();
    // The account is gone by the time the metrics are stored.
    world.x.answer = async () => {
      Object.assign(world.post() ?? {}, { credentialId: 'cred-other' });
      return new Map([['tweet-1', METRICS]]);
    };

    await expect(world.collect()).rejects.toThrow('unambiguous credential');

    expect(world.metrics()).toEqual([]);
    expect(world.snapshots()).toEqual([]);
    expect(world.post()).toMatchObject({ analyticsCollectionState: 'failed' });
  });

  describe('a captured reply', () => {
    const REPLY = {
      brandId: 'brand-1',
      credentialId: 'cred-1',
      id: 'post-1',
      organizationId: 'org-1',
    };
    /** What was handed to the comment's own numbers. */
    function createReplies() {
      const stored: unknown[] = [];
      const failed: unknown[] = [];
      return {
        failed,
        record: async (...args: unknown[]) => {
          stored.push(args);
        },
        recordFailure: async (...args: unknown[]) => {
          failed.push(args);
        },
        stored,
      };
    }

    it('gives the numbers to the comment and leaves the posts alone', async () => {
      const world = createWorld();
      const replies = createReplies();

      await expect(world.collectReply(replies)).resolves.toEqual({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        organizationId: 'org-1',
      });

      expect(replies.stored).toEqual([[REPLY, METRICS]]);
      expect(replies.failed).toEqual([]);
      expect(world.metrics()).toEqual([]);
      expect(world.post()).toMatchObject({
        analyticsCollectionState: 'pending',
      });
    });

    it('plans another try when X has no numbers yet or refuses the read', async () => {
      const world = createWorld();
      const replies = createReplies();
      world.x.answer = async () => new Map();
      await world.collectReply(replies);
      world.x.answer = async () => {
        throw new Error('X is down');
      };
      await expect(world.collectReply(replies)).rejects.toThrow('X is down');

      expect(replies.stored).toEqual([]);
      expect(replies.failed).toEqual([
        [REPLY, expect.objectContaining({ isRetryable: true })],
        [REPLY, expect.objectContaining({ isRetryable: true })],
      ]);
    });

    it('reads nothing once the caller lost its access', async () => {
      const world = createWorld();
      const replies = createReplies();
      const denied = new Error('key_revoked');
      world.access.revoke(denied);

      await expect(world.collectReply(replies)).rejects.toBe(denied);
      expect(world.reads).toEqual([]);
      expect(replies.failed).toEqual([]);
    });
  });

  describe('content learning', () => {
    const withLearning = async () =>
      new Map([['tweet-1', { ...METRICS, learningMetrics: { metrics: {} } }]]);

    it('records the publication proof taken before the read, with the read window', async () => {
      const world = createWorld();
      const source = createPublicationSource(Platform.TWITTER, 'tweet-1');
      const prepared: unknown[] = [];
      vi.spyOn(
        world.postAnalytics,
        'prepareLearningObservation',
      ).mockImplementation(async (input) => {
        prepared.push(input);
        vi.setSystemTime(new Date('2026-09-30T12:00:01Z'));
        return source;
      });
      world.x.answer = async () => {
        vi.setSystemTime(new Date('2026-09-30T12:00:02Z'));
        return withLearning();
      };

      await world.collect();

      expect(prepared).toEqual([
        {
          brandId: 'brand-1',
          credentialId: 'cred-1',
          externalId: 'tweet-1',
          organizationId: 'org-1',
          platform: CredentialPlatform.TWITTER,
          postId: 'post-1',
        },
      ]);
      expect(world.observations).toEqual([
        expect.objectContaining({
          publicationSource: source,
          receivedAt: new Date('2026-09-30T12:00:02Z'),
          requestStartedAt: new Date('2026-09-30T12:00:01Z'),
        }),
      ]);
    });

    it('stores metrics without a learning record when there is no proof', async () => {
      const world = createWorld();
      world.x.answer = withLearning;

      await world.collect();

      expect(world.metrics()).toHaveLength(1);
      expect(world.observations).toEqual([]);
    });

    it('does not ask X when preparing the proof fails', async () => {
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
