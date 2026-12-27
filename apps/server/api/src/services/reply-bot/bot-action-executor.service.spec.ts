import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';

vi.mock(
  '@api/collections/social-inbox/services/comments/upsert-comment',
  () => ({ upsertComment: vi.fn() }),
);

const { mockTweet, MockTwitterApi } = vi.hoisted(() => {
  const mockTweet = vi.fn();
  const MockTwitterApi = vi.fn(function TwitterApiMock() {
    return {
      v2: {
        tweet: mockTweet,
      },
    };
  });

  return { mockTweet, MockTwitterApi };
});

vi.mock('twitter-api-v2', () => ({
  TwitterApi: MockTwitterApi,
}));

const runtime = vi.hoisted(() => ({ cloud: false }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

import { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import { BotActionExecutorService } from '@api/services/reply-bot/bot-action-executor.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { MemberRole, ReplyBotPlatform } from '@genfeedai/contracts';
import type {
  IReplyBotContentData,
  IReplyBotCredentialData,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

type BotActionExecutorRouting = {
  postTwitterReply: BotActionExecutorService['postReply'];
  sendTwitterDm: BotActionExecutorService['sendDm'];
};

const SENDER = {
  actorUserId: 'user-1',
  brandId: 'brand-1',
  organizationId: 'org-1',
};

describe('BotActionExecutorService', () => {
  let service: BotActionExecutorService;

  const mockConfigService = {
    get: vi.fn(() => 'test-value'),
  };

  const mockLoggerService = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };

  const mockInstagramService = {
    postComment: vi.fn(),
    replyToComment: vi.fn(),
    sendPrivateReply: vi.fn(),
    sendDirectMessage: vi.fn(),
  };

  const mockYoutubeService = {
    replyToComment: vi.fn(),
  };

  const mockTwitterService = {
    postTweet: vi.fn(),
  };

  const mockPrisma = {
    member: { findFirst: vi.fn() },
  };

  beforeEach(async () => {
    runtime.cloud = false;
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BotActionExecutorService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: LoggerService, useValue: mockLoggerService },
        { provide: InstagramService, useValue: mockInstagramService },
        { provide: PrismaService, useValue: mockPrisma },
        { provide: YoutubeService, useValue: mockYoutubeService },
        { provide: TwitterService, useValue: mockTwitterService },
      ],
    }).compile();

    service = module.get<BotActionExecutorService>(BotActionExecutorService);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe.each([
    ['is assigned the brand', ['brand-1'], true],
    ['is assigned another brand', ['brand-2'], false],
    ['has no brand', [] as string[], false],
  ])('hosted, when the sender %s', (_label, brandIds, isSent) => {
    const credential = {
      accessToken: 'token',
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform: ReplyBotPlatform.INSTAGRAM,
    } as IReplyBotCredentialData;

    beforeEach(() => {
      runtime.cloud = true;
      mockPrisma.member.findFirst.mockResolvedValue({
        brands: brandIds.map((id) => ({ id })),
        role: { key: MemberRole.CREATOR },
      });
      mockInstagramService.postComment.mockResolvedValue({ commentId: 'c-1' });
      mockInstagramService.sendPrivateReply.mockResolvedValue('m-1');
    });

    it('replies only when assigned', async () => {
      const result = await service.postReply(
        credential,
        {
          authorId: 'author-1',
          authorUsername: 'user1',
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          id: 'media-1',
          text: 'question',
        },
        'answer',
        SENDER,
      );

      expect(result.success).toBe(isSent);
      expect(mockInstagramService.postComment.mock.calls.length > 0).toBe(
        isSent,
      );
    });

    it('sends a direct message only when assigned', async () => {
      const result = await service.sendDm(
        credential,
        'recipient-1',
        'hello',
        SENDER,
        'comment-1',
      );

      expect(result.success).toBe(isSent);
      expect(mockInstagramService.sendPrivateReply.mock.calls.length > 0).toBe(
        isSent,
      );
    });
  });

  describe('the stored comment of a sent reply', () => {
    const credential = {
      accessToken: 'token',
      brandId: 'brand-1',
      id: 'credential-1',
      organizationId: 'org-1',
      platform: ReplyBotPlatform.INSTAGRAM,
    } as IReplyBotCredentialData;
    const target: IReplyBotContentData = {
      authorId: 'author-1',
      authorUsername: 'user1',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      id: 'comment-1',
      parentContentId: 'media-1',
      text: 'question',
    };
    const send = () => service.postReply(credential, target, 'answer', SENDER);

    beforeEach(() => {
      mockInstagramService.replyToComment.mockResolvedValue({
        commentId: 'reply-1',
      });
    });

    it('is the brand’s outbound reply under the comment it answers', async () => {
      vi.mocked(upsertComment).mockResolvedValue({
        conversationId: 'thread-1',
        id: 'message-1',
        isCreated: true,
      });

      expect(await send()).toEqual({
        contentId: 'reply-1',
        socialMessageId: 'message-1',
        success: true,
      });
      expect(upsertComment).toHaveBeenCalledWith(
        mockPrisma,
        expect.objectContaining({
          body: 'answer',
          brandId: 'brand-1',
          direction: 'outbound',
          externalMessageId: 'reply-1',
          externalParentMessageId: 'comment-1',
          organizationId: 'org-1',
          origin: 'REPLY_BOT',
          postExternalId: 'media-1',
        }),
      );
      // An Instagram thread is named after its first comment, not the post.
      expect(vi.mocked(upsertComment).mock.calls[0][1]).not.toHaveProperty(
        'conversationExternalId',
      );
    });

    it('stands in the X conversation of the first post', async () => {
      vi.spyOn(
        service as unknown as BotActionExecutorRouting,
        'postTwitterReply',
      ).mockResolvedValue({ contentId: 'reply-1', success: true });

      await service.postReply(
        { ...credential, platform: ReplyBotPlatform.TWITTER },
        { ...target, rootContentId: 'root-1' },
        'answer',
        SENDER,
      );

      expect(vi.mocked(upsertComment).mock.calls[0][1]).toMatchObject({
        conversationExternalId: 'root-1',
        externalParentMessageId: 'comment-1',
      });
    });

    it('never turns a sent reply into a failed one', async () => {
      vi.mocked(upsertComment).mockRejectedValue(new Error('database down'));

      expect(await send()).toEqual({ contentId: 'reply-1', success: true });
      expect(mockLoggerService.error).toHaveBeenCalled();
    });

    it('is absent when nothing was sent', async () => {
      mockInstagramService.replyToComment.mockRejectedValue(new Error('no'));

      expect(await send()).toMatchObject({ success: false });
      expect(upsertComment).not.toHaveBeenCalled();
    });
  });

  describe('postReply', () => {
    const targetContent: IReplyBotContentData = {
      authorId: 'author-1',
      authorUsername: 'user1',
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      id: 'content-123',
      text: 'Original content',
    };

    it.each([
      { isSupported: true, platform: ReplyBotPlatform.TWITTER },
      { isSupported: true, platform: ReplyBotPlatform.INSTAGRAM },
      { isSupported: false, platform: ReplyBotPlatform.TIKTOK },
      { isSupported: false, platform: ReplyBotPlatform.REDDIT },
      { isSupported: false, platform: 'unknown' },
    ])(
      'routes reply actions fail-closed for $platform',
      async ({ isSupported, platform }) => {
        const postTwitterReply = vi
          .spyOn(
            service as unknown as BotActionExecutorRouting,
            'postTwitterReply',
          )
          .mockResolvedValue({ contentId: 'reply-1', success: true });
        mockInstagramService.postComment.mockResolvedValue({
          commentId: 'reply-1',
        });
        mockYoutubeService.replyToComment.mockResolvedValue({
          commentId: 'reply-1',
        });
        const credential = {
          accessToken: 'token',
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform,
        } as IReplyBotCredentialData;

        const result = await service.postReply(
          credential,
          targetContent,
          'Nice post!',
          SENDER,
        );

        expect(result.success).toBe(isSupported);
        if (isSupported) {
          expect(result.error).toBeUndefined();
          if (platform === ReplyBotPlatform.TWITTER) {
            expect(postTwitterReply).toHaveBeenCalledOnce();
          } else if (platform === ReplyBotPlatform.INSTAGRAM) {
            expect(mockInstagramService.postComment).toHaveBeenCalledOnce();
          } else {
            expect(mockYoutubeService.replyToComment).toHaveBeenCalledOnce();
          }
        } else {
          expect(result.error).toBe(
            `Unsupported reply bot platform: ${platform}`,
          );
          expect(postTwitterReply).not.toHaveBeenCalled();
          expect(mockInstagramService.postComment).not.toHaveBeenCalled();
          expect(mockYoutubeService.replyToComment).not.toHaveBeenCalled();
        }
      },
    );

    it('should route to Instagram when platform is instagram', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'encrypted-token',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.INSTAGRAM,
      };
      const targetContent: IReplyBotContentData = {
        authorId: 'author-1',
        authorUsername: 'user1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        id: 'media-123',
        text: 'Original content',
      };
      mockInstagramService.postComment.mockResolvedValue({
        commentId: 'comment-1',
      });

      const result = await service.postReply(
        credential,
        targetContent,
        'Nice post!',
        SENDER,
      );

      expect(result.success).toBe(true);
      expect(result.contentId).toBe('comment-1');
      expect(mockInstagramService.postComment).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'media-123',
        'Nice post!',
        undefined,
      );
    });

    it('should return error for Instagram when organizationId is missing', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'token',
        platform: ReplyBotPlatform.INSTAGRAM,
      };
      const targetContent: IReplyBotContentData = {
        authorId: 'author-1',
        authorUsername: 'user1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        id: 'media-123',
        text: 'Original content',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'reply',
        SENDER,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('organizationId and brandId required');
    });

    it('never replies on YouTube without a member, and says a member must approve it', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'token',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.YOUTUBE,
      };
      const targetContent: IReplyBotContentData = {
        authorId: 'author-1',
        authorUsername: 'viewer1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        id: 'comment-123',
        text: 'Original comment',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'Thanks for watching!',
        SENDER,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain(
        'A member must approve this YouTube reply',
      );
      expect(mockYoutubeService.replyToComment).not.toHaveBeenCalled();
    });

    it('should return error for YouTube when organizationId is missing', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'token',
        platform: ReplyBotPlatform.YOUTUBE,
      };
      const targetContent: IReplyBotContentData = {
        authorId: 'author-1',
        authorUsername: 'viewer1',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        id: 'comment-123',
        text: 'Original comment',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'reply',
        SENDER,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('organizationId and brandId required');
    });

    it('routes OAuth2 brand send through TwitterService.postTweet', async () => {
      mockTwitterService.postTweet.mockResolvedValue('tweet-99');
      const credential: IReplyBotCredentialData = {
        accessToken: 'oauth2-access',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        refreshToken: 'oauth2-refresh',
        username: 'brandx',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'Thanks!',
        SENDER,
      );

      expect(result).toEqual({
        contentId: 'tweet-99',
        contentUrl: 'https://x.com/user1/status/tweet-99',
        success: true,
      });
      expect(mockTwitterService.postTweet).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'Thanks!',
        'content-123',
        {},
        undefined,
      );
      expect(MockTwitterApi).not.toHaveBeenCalled();
    });

    it('never constructs OAuth1 from a refresh token', async () => {
      mockTweet.mockResolvedValue({ data: { id: 'tweet-fallback' } });
      const credential: IReplyBotCredentialData = {
        accessToken: 'oauth2-access',
        platform: ReplyBotPlatform.TWITTER,
        refreshToken: 'oauth2-refresh',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'Thanks!',
        SENDER,
      );

      expect(result.success).toBe(true);
      expect(result.contentId).toBe('tweet-fallback');
      expect(mockTwitterService.postTweet).not.toHaveBeenCalled();
      expect(MockTwitterApi).toHaveBeenCalledWith('oauth2-access');
      expect(MockTwitterApi).not.toHaveBeenCalledWith(
        expect.objectContaining({ accessSecret: 'oauth2-refresh' }),
      );
    });

    it('strips tracking parameters from YouTube links in a direct reply', async () => {
      mockTweet.mockResolvedValue({ data: { id: 'tweet-1' } });

      await service.postReply(
        { accessToken: 'oauth2-access', platform: ReplyBotPlatform.TWITTER },
        targetContent,
        'See https://youtu.be/dQw4w9WgXcQ?utm_source=x',
        SENDER,
      );

      expect(mockTweet.mock.lastCall?.[0]).toBe(
        'See https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      );
    });

    it('keeps a real OAuth1 client when accessTokenSecret is present', async () => {
      mockTweet.mockResolvedValue({ data: { id: 'oauth1-tweet' } });
      const credential: IReplyBotCredentialData = {
        accessToken: 'oauth1-access',
        accessTokenSecret: 'oauth1-secret',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        refreshToken: 'must-not-become-secret',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'Legacy reply',
        SENDER,
      );

      expect(result.success).toBe(true);
      expect(result.contentId).toBe('oauth1-tweet');
      expect(mockTwitterService.postTweet).not.toHaveBeenCalled();
      expect(MockTwitterApi).toHaveBeenCalledWith(
        expect.objectContaining({
          accessSecret: 'oauth1-secret',
          accessToken: 'oauth1-access',
        }),
      );
      expect(MockTwitterApi).not.toHaveBeenCalledWith(
        expect.objectContaining({ accessSecret: 'must-not-become-secret' }),
      );
    });

    it('returns the provider error when OAuth2 send is rejected', async () => {
      mockTwitterService.postTweet.mockRejectedValue(
        new Error('401 Unauthorized'),
      );
      const credential: IReplyBotCredentialData = {
        accessToken: 'oauth2-access',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        refreshToken: 'oauth2-refresh',
      };

      const result = await service.postReply(
        credential,
        targetContent,
        'Thanks!',
        SENDER,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe('401 Unauthorized');
      expect(result.contentId).toBeUndefined();
    });
  });

  describe('postTweet', () => {
    it('routes OAuth2 brand tweets through TwitterService.postTweet', async () => {
      mockTwitterService.postTweet.mockResolvedValue('orig-1');
      const credential: IReplyBotCredentialData = {
        accessToken: 'oauth2-access',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        refreshToken: 'oauth2-refresh',
        username: 'brandx',
      };

      const result = await service.postTweet(credential, 'Hello X');

      expect(result).toEqual({
        contentId: 'orig-1',
        contentUrl: 'https://x.com/brandx/status/orig-1',
        success: true,
      });
      expect(mockTwitterService.postTweet).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'Hello X',
        undefined,
        {},
        undefined,
      );
      expect(MockTwitterApi).not.toHaveBeenCalled();
    });
  });

  it('routes Instagram comment replies to the comment replies edge', async () => {
    mockInstagramService.replyToComment.mockResolvedValueOnce({
      commentId: 'reply',
    });
    const result = await service.postReply(
      {
        id: 'credential',
        organizationId: 'org',
        brandId: 'brand',
        platform: ReplyBotPlatform.INSTAGRAM,
      } as IReplyBotCredentialData,
      {
        id: 'comment',
        parentContentId: 'media',
        authorId: 'author',
        authorUsername: 'user',
        createdAt: new Date(),
        text: 'question',
      },
      'answer',
      SENDER,
    );
    expect(result).toMatchObject({ success: true, contentId: 'reply' });
    expect(mockInstagramService.replyToComment).toHaveBeenCalledWith(
      'org',
      'brand',
      'comment',
      'answer',
      'credential',
    );
  });

  it('routes Instagram initial comment DMs to private replies rather than recipient IDs', async () => {
    mockInstagramService.sendPrivateReply.mockResolvedValueOnce('reply');
    const result = await service.sendDm(
      {
        id: 'credential',
        organizationId: 'org',
        brandId: 'brand',
        platform: ReplyBotPlatform.INSTAGRAM,
      } as IReplyBotCredentialData,
      'author',
      'hello',
      SENDER,
      'comment',
    );
    expect(result).toMatchObject({ success: true, contentId: 'reply' });
    expect(mockInstagramService.sendPrivateReply).toHaveBeenCalledWith(
      'org',
      'brand',
      'comment',
      'hello',
      'credential',
    );
    expect(mockInstagramService.sendDirectMessage).not.toHaveBeenCalled();
  });

  describe('sendDm', () => {
    it.each([
      { isSupported: true, platform: ReplyBotPlatform.TWITTER },
      { isSupported: true, platform: ReplyBotPlatform.INSTAGRAM },
      { isSupported: false, platform: ReplyBotPlatform.TIKTOK },
      { isSupported: false, platform: ReplyBotPlatform.YOUTUBE },
      { isSupported: false, platform: ReplyBotPlatform.REDDIT },
      { isSupported: false, platform: 'unknown' },
    ])(
      'routes DM actions fail-closed for $platform',
      async ({ isSupported, platform }) => {
        const sendTwitterDm = vi
          .spyOn(
            service as unknown as BotActionExecutorRouting,
            'sendTwitterDm',
          )
          .mockResolvedValue({ success: true });
        mockInstagramService.sendDirectMessage.mockResolvedValue('message-1');
        const credential = {
          accessToken: 'token',
          brandId: 'brand-1',
          organizationId: 'org-1',
          platform,
        } as IReplyBotCredentialData;

        const result = await service.sendDm(
          credential,
          'recipient-1',
          'Hello!',
          SENDER,
        );

        expect(result.success).toBe(isSupported);
        if (isSupported) {
          expect(result.error).toBeUndefined();
          if (platform === ReplyBotPlatform.TWITTER) {
            expect(sendTwitterDm).toHaveBeenCalledOnce();
          } else {
            expect(
              mockInstagramService.sendDirectMessage,
            ).toHaveBeenCalledOnce();
          }
        } else {
          expect(result.error).toBe(
            `Unsupported reply bot platform: ${platform}`,
          );
          expect(sendTwitterDm).not.toHaveBeenCalled();
          expect(mockInstagramService.sendDirectMessage).not.toHaveBeenCalled();
        }
      },
    );

    it('should route to Instagram DM when platform is instagram', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'token',
        brandId: 'brand-1',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.INSTAGRAM,
      };
      mockInstagramService.sendDirectMessage.mockResolvedValue('message-1');

      const result = await service.sendDm(
        credential,
        'recipient-1',
        'Hello!',
        SENDER,
      );

      expect(result.success).toBe(true);
      expect(mockInstagramService.sendDirectMessage).toHaveBeenCalledWith(
        'org-1',
        'brand-1',
        'recipient-1',
        'Hello!',
        undefined,
      );
    });

    it('should return error for Instagram DM when organizationId is missing', async () => {
      const credential: IReplyBotCredentialData = {
        accessToken: 'token',
        platform: ReplyBotPlatform.INSTAGRAM,
      };

      const result = await service.sendDm(
        credential,
        'recipient-1',
        'Hello!',
        SENDER,
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain('organizationId and brandId required');
    });
  });

  describe('validateCredential', () => {
    it('should return true for valid credential with accessTokenSecret', () => {
      const credential = { accessToken: 'token', accessTokenSecret: 'secret' };

      expect(service.validateCredential(credential)).toBe(true);
    });

    it('should return true for valid credential with refreshToken', () => {
      const credential = { accessToken: 'token', refreshToken: 'refresh' };

      expect(service.validateCredential(credential)).toBe(true);
    });

    it('should return true for OAuth2 bearer-only credential', () => {
      const credential = { accessToken: 'token' };

      expect(service.validateCredential(credential)).toBe(true);
    });

    it('should return false when accessToken is missing', () => {
      const credential = {
        accessTokenSecret: 'secret',
      } as unknown as IReplyBotCredentialData;

      expect(service.validateCredential(credential)).toBe(false);
    });
  });
});
