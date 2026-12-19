import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { TwitterSocialAdapter } from '@api/collections/workflows/services/adapters/twitter-social.adapter';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isSelfHostedDeployment } = vi.hoisted(() => ({
  isSelfHostedDeployment: vi.fn(() => false),
}));

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment,
}));

const organizationId = testId('org');

describe('TwitterSocialAdapter', () => {
  let adapter: TwitterSocialAdapter;
  let mockTwitterService: {
    getFollowers: ReturnType<typeof vi.fn>;
    getMediaAnalyticsBatch: ReturnType<typeof vi.fn>;
    getTweetLikingUsers: ReturnType<typeof vi.fn>;
    getTweetRetweetedBy: ReturnType<typeof vi.fn>;
    getUserByUsername: ReturnType<typeof vi.fn>;
    postTweet: ReturnType<typeof vi.fn>;
    searchRecentTweets: ReturnType<typeof vi.fn>;
    sendCommentReplyDm: ReturnType<typeof vi.fn>;
    uploadMedia: ReturnType<typeof vi.fn>;
  };
  let mockCredentialsService: {
    findOne: ReturnType<typeof vi.fn>;
    resolveBrandAccount: ReturnType<typeof vi.fn>;
  };
  let mockLogger: MockLogger;

  beforeEach(() => {
    isSelfHostedDeployment.mockReturnValue(false);
    mockTwitterService = {
      getFollowers: vi.fn().mockResolvedValue([]),
      getMediaAnalyticsBatch: vi.fn().mockResolvedValue(new Map()),
      getTweetLikingUsers: vi.fn().mockResolvedValue([]),
      getTweetRetweetedBy: vi.fn().mockResolvedValue([]),
      getUserByUsername: vi.fn().mockResolvedValue(null),
      postTweet: vi.fn().mockResolvedValue('tweet_reply_456'),
      searchRecentTweets: vi.fn().mockResolvedValue([]),
      sendCommentReplyDm: vi.fn().mockResolvedValue(undefined),
      uploadMedia: vi.fn().mockResolvedValue('tweet_123'),
    };
    mockCredentialsService = {
      findOne: vi.fn().mockResolvedValue(null),
      resolveBrandAccount: vi.fn().mockResolvedValue(null),
    };
    mockLogger = createMockLogger();
    adapter = new TwitterSocialAdapter(
      mockTwitterService as unknown as TwitterService,
      mockCredentialsService as unknown as CredentialsService,
      mockLogger,
    );
  });

  describe('createDmSender', () => {
    it('should send a DM via TwitterService', async () => {
      const sender = adapter.createDmSender();
      const result = await sender({
        organizationId: organizationId,
        platform: 'twitter',
        recipientId: 'user456',
        text: 'Hello!',
        brandId: 'brand1',
        userId: 'user1',
        workflowRunId: 'workflow-run-1',
      });

      expect(mockTwitterService.sendCommentReplyDm).toHaveBeenCalledWith(
        organizationId,
        'brand1',
        'user456',
        'Hello!',
        undefined,
      );
      expect(result.messageId).toBeDefined();
    });
  });

  describe('createReplyPublisher', () => {
    it('should reply with media via uploadMedia', async () => {
      const publisher = adapter.createReplyPublisher();
      const result = await publisher({
        mediaUrl: 'https://example.com/image.jpg',
        organizationId: organizationId,
        platform: 'twitter',
        postId: 'tweet_original',
        text: 'Nice tweet!',
        brandId: 'brand1',
        userId: 'user1',
        workflowRunId: 'workflow-run-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'workflow-version-1',
        isAutoSendEnabled: true,
      });

      expect(mockTwitterService.uploadMedia).toHaveBeenCalledWith(
        organizationId,
        'brand1',
        ['https://example.com/image.jpg'],
        'Nice tweet!',
        'image/jpeg',
        undefined,
        {},
        undefined,
        'external',
        'tweet_original',
      );
      expect(result.replyId).toBe('tweet_123');
      expect(result.replyUrl).toContain('tweet_123');
    });

    it('trusts the configured media origin on self-hosted installs', async () => {
      isSelfHostedDeployment.mockReturnValue(true);
      const publisher = adapter.createReplyPublisher();
      await publisher({
        mediaUrl: 'http://localhost:9000/media/image.jpg',
        organizationId: organizationId,
        platform: 'twitter',
        postId: 'tweet_original',
        text: 'Nice tweet!',
        brandId: 'brand1',
        userId: 'user1',
        workflowRunId: 'workflow-run-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'workflow-version-1',
        isAutoSendEnabled: true,
      });

      expect(mockTwitterService.uploadMedia).toHaveBeenCalledWith(
        organizationId,
        'brand1',
        ['http://localhost:9000/media/image.jpg'],
        'Nice tweet!',
        'image/jpeg',
        undefined,
        {},
        undefined,
        'publisher',
        'tweet_original',
      );
    });

    it('should reply with text-only via postTweet', async () => {
      const publisher = adapter.createReplyPublisher();
      const result = await publisher({
        organizationId: organizationId,
        platform: 'twitter',
        postId: 'tweet_original',
        text: 'Nice tweet!',
        brandId: 'brand1',
        userId: 'user1',
        workflowRunId: 'workflow-run-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'workflow-version-1',
        isAutoSendEnabled: true,
      });

      expect(mockTwitterService.postTweet).toHaveBeenCalledWith(
        organizationId,
        'brand1',
        'Nice tweet!',
        'tweet_original',
        {},
        undefined,
      );
      expect(result.replyId).toBe('tweet_reply_456');
      expect(result.replyUrl).toContain('tweet_reply_456');
    });

    it('should reply as the named account when the brand holds several', async () => {
      const publisher = adapter.createReplyPublisher();

      await publisher({
        brandId: 'brand1',
        credentialId: 'credential-second-account',
        organizationId: organizationId,
        platform: 'twitter',
        postId: 'tweet_original',
        text: 'Nice tweet!',
        userId: 'user1',
        workflowRunId: 'workflow-run-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'workflow-version-1',
        isAutoSendEnabled: true,
      });

      expect(mockTwitterService.postTweet).toHaveBeenCalledWith(
        organizationId,
        'brand1',
        'Nice tweet!',
        'tweet_original',
        {},
        'credential-second-account',
      );
    });
  });

  describe('createMentionChecker', () => {
    it('should return null when no credentials found', async () => {
      const checker = adapter.createMentionChecker();
      const result = await checker({
        brandId: 'brand1',
        lastMentionId: null,
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).toBeNull();
    });

    it('should search for mentions and return newest', async () => {
      mockCredentialsService.resolveBrandAccount.mockResolvedValue({
        externalHandle: 'testuser',
      });
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorUsername: 'mentioner',
          createdAt: '2026-02-23T10:00:00Z',
          id: '999',
          text: '@testuser hello!',
        },
      ]);

      const checker = adapter.createMentionChecker();
      const result = await checker({
        brandId: 'brand1',
        lastMentionId: null,
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).not.toBeNull();
      expect(result?.postId).toBe('999');
      expect(result?.authorUsername).toBe('mentioner');
      expect(result?.platform).toBe('twitter');
    });

    it('should return null when no new mentions since lastMentionId', async () => {
      mockCredentialsService.resolveBrandAccount.mockResolvedValue({
        externalHandle: 'testuser',
      });
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorUsername: 'mentioner',
          createdAt: '2026-02-23T10:00:00Z',
          id: '100',
          text: '@testuser hello!',
        },
      ]);

      const checker = adapter.createMentionChecker();
      const result = await checker({
        brandId: 'brand1',
        lastMentionId: '999',
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).toBeNull();
    });

    it('should watch the named account when the brand holds several', async () => {
      mockCredentialsService.resolveBrandAccount.mockResolvedValue({
        externalHandle: 'second_account',
      });
      mockTwitterService.searchRecentTweets.mockResolvedValue([]);

      const checker = adapter.createMentionChecker();
      await checker({
        brandId: 'brand1',
        credentialId: 'credential-second-account',
        lastMentionId: null,
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(mockCredentialsService.resolveBrandAccount).toHaveBeenCalledWith({
        brandId: 'brand1',
        credentialId: 'credential-second-account',
        organizationId: organizationId,
        platform: 'twitter',
      });
      expect(mockCredentialsService.findOne).not.toHaveBeenCalled();
      expect(mockTwitterService.searchRecentTweets).toHaveBeenCalledWith(
        '@second_account',
        expect.anything(),
      );
    });
  });

  describe('trigger checkers', () => {
    beforeEach(() => {
      // Use the in-process analyzer. Shared teardown clears env stubs after each test.
      vi.stubEnv('RECHECK_SYNC_BACKEND', 'pure');
    });

    it('createFollowerChecker should return newest follower', async () => {
      mockCredentialsService.resolveBrandAccount.mockResolvedValue({
        externalHandle: 'brand_handle',
      });
      mockTwitterService.getUserByUsername.mockResolvedValue({
        id: '100',
        username: 'brand_handle',
      });
      mockTwitterService.getFollowers.mockResolvedValue([
        {
          followersCount: 200,
          id: '102',
          name: 'Follower',
          username: 'new_follower',
        },
      ]);

      const checker = adapter.createFollowerChecker();
      const result = await checker({
        brandId: 'brand1',
        lastFollowerId: null,
        minFollowerCount: 100,
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).toEqual(
        expect.objectContaining({
          followerId: '102',
          followerUsername: 'new_follower',
          platform: 'twitter',
        }),
      );
    });

    it('createLikeChecker should return newest like across monitored posts', async () => {
      mockTwitterService.getTweetLikingUsers
        .mockResolvedValueOnce([
          {
            followersCount: 150,
            id: '200',
            name: 'Liker One',
            username: 'liker_one',
          },
        ])
        .mockResolvedValueOnce([
          {
            followersCount: 220,
            id: '220',
            name: 'Liker Two',
            username: 'liker_two',
          },
        ]);

      const checker = adapter.createLikeChecker();
      const result = await checker({
        lastLikeId: null,
        minLikerFollowerCount: 100,
        organizationId: organizationId,
        platform: 'twitter',
        postIds: ['postA', 'postB'],
      });

      expect(result).toEqual(
        expect.objectContaining({
          likerId: '220',
          likerUsername: 'liker_two',
          platform: 'twitter',
          postId: 'postB',
        }),
      );
    });

    it('createRepostChecker should return newest repost', async () => {
      mockTwitterService.getTweetRetweetedBy.mockResolvedValue([
        {
          followersCount: 400,
          id: '321',
          name: 'Reposter',
          username: 'reposter_one',
        },
      ]);

      const checker = adapter.createRepostChecker();
      const result = await checker({
        lastRepostId: null,
        minReposterFollowerCount: 100,
        organizationId: organizationId,
        platform: 'twitter',
        postIds: ['postA'],
      });

      expect(result).toEqual(
        expect.objectContaining({
          platform: 'twitter',
          postId: 'postA',
          reposterId: '321',
          reposterUsername: 'reposter_one',
        }),
      );
    });

    it('createKeywordChecker should return matched keyword result', async () => {
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorName: 'Author',
          authorUsername: 'author_one',
          createdAt: '2026-02-25T02:00:00Z',
          engagement: 12,
          id: '901',
          likes: 5,
          quotes: 1,
          replies: 2,
          retweets: 4,
          text: 'We are shipping content workflows today',
        },
      ]);

      const checker = adapter.createKeywordChecker();
      const result = await checker({
        caseSensitive: false,
        excludeKeywords: [],
        keywords: ['workflows'],
        lastPostId: null,
        matchMode: 'contains',
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).toEqual(
        expect.objectContaining({
          matchedKeyword: 'workflows',
          platform: 'twitter',
          postId: '901',
        }),
      );
    });

    it('createKeywordChecker regex matchMode — safe pattern matches', async () => {
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorName: 'Author',
          authorUsername: 'author_one',
          createdAt: '2026-06-10T00:00:00Z',
          engagement: 5,
          id: '902',
          likes: 3,
          quotes: 0,
          replies: 1,
          retweets: 1,
          text: 'We ship 42 features every week',
        },
      ]);

      const checker = adapter.createKeywordChecker();
      const result = await checker({
        caseSensitive: false,
        excludeKeywords: [],
        keywords: ['\\d+ features'],
        lastPostId: null,
        matchMode: 'regex',
        organizationId: organizationId,
        platform: 'twitter',
      });

      expect(result).toEqual(
        expect.objectContaining({
          matchedKeyword: '\\d+ features',
          platform: 'twitter',
          postId: '902',
        }),
      );
    });

    it('createKeywordChecker regex matchMode — ReDoS keyword falls back to includes()', async () => {
      const redosKeyword = '(a+)+b';
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorName: 'Author',
          authorUsername: 'author_one',
          createdAt: '2026-06-10T00:00:00Z',
          engagement: 5,
          id: '903',
          likes: 3,
          quotes: 0,
          replies: 1,
          retweets: 1,
          // Contains the literal string "(a+)+b" so includes() will still match
          text: `contains literal (a+)+b in text`,
        },
      ]);

      const checker = adapter.createKeywordChecker();
      const checkerInput = {
        caseSensitive: false,
        excludeKeywords: [],
        keywords: [redosKeyword],
        lastPostId: null,
        matchMode: 'regex' as const,
        organizationId: organizationId,
        platform: 'twitter' as const,
      };

      // First call pays one-time analyzer initialization; the safety verdict
      // is cached afterwards. Time the cached path.
      await checker(checkerInput);

      const start = performance.now();
      const result = await checker(checkerInput);
      expect(performance.now() - start).toBeLessThan(10);

      // Falls back to includes() — literal substring present so it still matches
      expect(result).toEqual(
        expect.objectContaining({
          matchedKeyword: redosKeyword,
          platform: 'twitter',
          postId: '903',
        }),
      );
    });

    it('createKeywordChecker regex matchMode — ReDoS keyword with no substring match returns null', async () => {
      const redosKeyword = '(a+)+b';
      mockTwitterService.searchRecentTweets.mockResolvedValue([
        {
          authorName: 'Author',
          authorUsername: 'author_one',
          createdAt: '2026-06-10T00:00:00Z',
          engagement: 5,
          id: '904',
          likes: 3,
          quotes: 0,
          replies: 1,
          retweets: 1,
          text: 'This text does not contain the literal keyword',
        },
      ]);

      const checker = adapter.createKeywordChecker();
      const checkerInput = {
        caseSensitive: false,
        excludeKeywords: [],
        keywords: [redosKeyword],
        lastPostId: null,
        matchMode: 'regex' as const,
        organizationId: organizationId,
        platform: 'twitter' as const,
      };

      // Warm the cached safety verdict, then time the cached path.
      await checker(checkerInput);

      const start = performance.now();
      const result = await checker(checkerInput);
      expect(performance.now() - start).toBeLessThan(10);

      // Falls back to includes() — substring not present so no match
      expect(result).toBeNull();
    });

    it('createEngagementChecker should return threshold match', async () => {
      mockTwitterService.getMediaAnalyticsBatch.mockResolvedValue(
        new Map([
          [
            'postA',
            {
              comments: 20,
              likes: 150,
              views: 600,
            },
          ],
        ]),
      );

      const checker = adapter.createEngagementChecker();
      const result = await checker({
        lastCheckedPostId: null,
        metricType: 'likes',
        organizationId: organizationId,
        platform: 'twitter',
        postIds: ['postA'],
        threshold: 100,
      });

      expect(result).toEqual(
        expect.objectContaining({
          currentValue: 150,
          metricType: 'likes',
          platform: 'twitter',
          postId: 'postA',
          threshold: 100,
        }),
      );
    });
  });

  describe('steps without a brand', () => {
    const run = {
      organizationId,
      platform: 'twitter' as const,
      text: 'Hello!',
      userId: 'user1',
      workflowRunId: 'workflow-run-1',
    };

    beforeEach(() => {
      // The organization does hold an X account, of some other brand.
      mockCredentialsService.findOne.mockResolvedValue({
        externalHandle: 'other_brand',
      });
    });

    it('refuses to send a DM', async () => {
      await expect(
        adapter.createDmSender()({ ...run, recipientId: 'user456' }),
      ).rejects.toThrow('brandId is required for Twitter DM sending');
      expect(mockTwitterService.sendCommentReplyDm).not.toHaveBeenCalled();
    });

    it.each([undefined, 'https://example.com/image.jpg'])(
      'refuses to publish a reply (media: %s)',
      async (mediaUrl) => {
        await expect(
          adapter.createReplyPublisher()({
            ...run,
            isAutoSendEnabled: true,
            mediaUrl,
            postId: 'tweet_original',
            workflowId: 'workflow-1',
            workflowVersionId: 'workflow-version-1',
          }),
        ).rejects.toThrow('brandId is required for Twitter reply publishing');
        expect(mockTwitterService.postTweet).not.toHaveBeenCalled();
        expect(mockTwitterService.uploadMedia).not.toHaveBeenCalled();
      },
    );

    it('refuses to watch mentions of another brand', async () => {
      await expect(
        adapter.createMentionChecker()({
          lastMentionId: null,
          organizationId,
          platform: 'twitter',
        }),
      ).rejects.toThrow('brandId is required to watch an X account');
      expect(mockTwitterService.searchRecentTweets).not.toHaveBeenCalled();
    });

    it('refuses to watch followers of another brand', async () => {
      await expect(
        adapter.createFollowerChecker()({
          credentialId: 'credential-1',
          lastFollowerId: null,
          organizationId,
          platform: 'twitter',
        }),
      ).rejects.toThrow('brandId is required to watch an X account');
      expect(mockTwitterService.getFollowers).not.toHaveBeenCalled();
    });
  });
});
