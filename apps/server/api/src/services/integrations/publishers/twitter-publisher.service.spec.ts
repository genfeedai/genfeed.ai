/**
 * @fileoverview Tests for TwitterPublisherService
 * @description Comprehensive tests covering all public methods, error handling, and edge cases
 */

// Mock twitter-api-v2 before imports
const mockTweet = vi.fn();
const mockSingleTweet = vi.fn();
const mockUploadMedia = vi.fn();

vi.mock('@libs/security/destination-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@libs/security/destination-guard')>();
  return { ...actual, safeFetch: vi.fn() };
});

vi.mock('twitter-api-v2', () => ({
  TwitterApi: vi.fn().mockImplementation(() => ({
    v2: {
      singleTweet: mockSingleTweet,
      tweet: mockTweet,
      uploadMedia: mockUploadMedia,
    },
  })),
}));

import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type {
  MediaInfo,
  PublishContext,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { TwitterPublisherService } from '@api/services/integrations/publishers/twitter-publisher.service';
import {
  TwitterArticleMediaScopeError,
  TwitterService,
} from '@api/services/integrations/twitter/services/twitter.service';
import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  type ChannelTargetSettings,
  X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY,
  X_ARTICLE_INVALID_CONTENT_CODE,
  X_ARTICLE_PREMIUM_REQUIRED_CODE,
  X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY,
  X_ARTICLE_SCOPE_MISSING_CODE,
  X_POST_FORMAT_ARTICLE,
  X_POST_FORMAT_SETTING_KEY,
} from '@genfeedai/contracts/api-types/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { safeFetch } from '@libs/security/destination-guard';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { HttpService } from '@nestjs/axios';
import { Test, TestingModule } from '@nestjs/testing';
import { of } from 'rxjs';

describe('TwitterPublisherService', () => {
  let service: TwitterPublisherService;
  let _configService: vi.Mocked<ConfigService>;
  let logger: vi.Mocked<LoggerService>;
  let httpService: vi.Mocked<HttpService>;
  let twitterService: vi.Mocked<TwitterService>;
  let credentialsService: vi.Mocked<CredentialsService>;
  let postsService: vi.Mocked<PostsService>;

  // Test IDs
  const mockOrganizationId = testId('org');
  const mockBrandId = testId('brand');
  const mockPostId = testId('post');
  const mockUserId = testId('user');
  const mockCredentialId = testId('credential');
  const mockIngredientId = testId('ingredient');

  const mockCredential = {
    id: mockCredentialId,
    accessToken: 'encrypted-access-token',
    accessTokenSecret: 'encrypted-access-secret',
    brandId: mockBrandId,
    externalHandle: 'testuser',
    isDeleted: false,
    organizationId: mockOrganizationId,
    platform: CredentialPlatform.TWITTER,
    refreshToken: 'encrypted-refresh-token',
    userId: mockUserId,
  } as unknown as CredentialDocument;

  const mockOrganization = {
    id: mockOrganizationId,
    isDeleted: false,
    name: 'Test Organization',
  } as unknown as OrganizationDocument;

  // Mock post for text-only
  const mockTextPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.TEXT,
    description: '<p>Test tweet content</p>',
    ingredients: [],
    isDeleted: false,
    organizationId: mockOrganizationId,
    quoteTweetId: undefined,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with image
  const mockImagePost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.IMAGE,
    description: '<p>Test image tweet</p>',
    ingredients: [
      {
        id: mockIngredientId,
        mediaUrl:
          'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      },
    ],
    isDeleted: false,
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with video
  const mockVideoPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.VIDEO,
    description: '<p>Test video tweet</p>',
    ingredients: [
      {
        id: mockIngredientId,
        mediaUrl:
          'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
      },
    ],
    isDeleted: false,
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with multiple images (carousel)
  const mockCarouselPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.IMAGE,
    description: '<p>Carousel tweet</p>',
    ingredients: [
      {
        id: testId('ingredient', 2),
        mediaUrl:
          'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      },
      {
        id: testId('ingredient', 3),
        mediaUrl:
          'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      },
      {
        id: testId('ingredient', 4),
        mediaUrl:
          'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      },
    ],
    isDeleted: false,
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  const createPublishContext = (
    post: PublishContext['post'],
    settings: ChannelTargetSettings = {},
  ): PublishContext => ({
    brandId: mockBrandId.toString(),
    credential: mockCredential,
    organization: mockOrganization,
    organizationId: mockOrganizationId.toString(),
    post,
    postId: mockPostId.toString(),
    settings,
  });

  beforeEach(async () => {
    // Reset all mocks
    vi.clearAllMocks();
    vi.mocked(safeFetch).mockReset();
    vi.mocked(safeFetch).mockImplementation(
      async () => new Response(new TextEncoder().encode('fake-image-data')),
    );

    vi.spyOn(EncryptionUtil, 'decrypt').mockImplementation((value) => {
      return `decrypted-${value}`;
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TwitterPublisherService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockImplementation((key: string) => {
              const config: Record<string, string> = {
                TWITTER_CONSUMER_KEY: 'test-consumer-key',
                TWITTER_CONSUMER_SECRET: 'test-consumer-secret',
              };
              return config[key] || '';
            }),
            ingredientsEndpoint: 'https://api.test.com/ingredients',
            isAuthorizedMediaDeliveryEnabled: true,
          },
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
        {
          provide: HttpService,
          useValue: {
            get: vi.fn(),
          },
        },
        {
          provide: TwitterService,
          useValue: {
            buildTweetUrl: vi.fn(),
            createArticleDraft: vi.fn(),
            publishArticle: vi.fn(),
            uploadArticleImage: vi.fn(),
            uploadMedia: vi.fn(),
          },
        },
        {
          provide: CredentialsService,
          useValue: {
            findOne: vi.fn(),
          },
        },
        {
          provide: PostsService,
          useValue: {
            patch: vi.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<TwitterPublisherService>(TwitterPublisherService);
    vi.spyOn(
      service as unknown as {
        getTwitterClientFromCredential: TwitterPublisherService['getTwitterClientFromCredential'];
      },
      'getTwitterClientFromCredential',
    ).mockResolvedValue({
      v2: {
        singleTweet: mockSingleTweet,
        tweet: mockTweet,
        uploadMedia: mockUploadMedia,
      },
    } as unknown as Awaited<
      ReturnType<TwitterPublisherService['getTwitterClientFromCredential']>
    >);
    _configService = module.get(ConfigService) as vi.Mocked<ConfigService>;
    logger = module.get(LoggerService) as vi.Mocked<LoggerService>;
    httpService = module.get(HttpService) as vi.Mocked<HttpService>;
    twitterService = module.get(TwitterService) as vi.Mocked<TwitterService>;
    credentialsService = module.get(
      CredentialsService,
    ) as vi.Mocked<CredentialsService>;
    postsService = module.get(PostsService) as vi.Mocked<PostsService>;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should have correct platform', () => {
      expect(service.platform).toBe(CredentialPlatform.TWITTER);
    });

    it('should support text-only posts', () => {
      expect(service.supportsTextOnly).toBe(true);
    });

    it('should support images', () => {
      expect(service.supportsImages).toBe(true);
    });

    it('should support videos', () => {
      expect(service.supportsVideos).toBe(true);
    });

    it('should support carousel', () => {
      expect(service.supportsCarousel).toBe(true);
    });

    it('should support threads', () => {
      expect(service.supportsThreads).toBe(true);
    });
  });

  describe('validatePost caption length', () => {
    const emptyMediaInfo: MediaInfo = {
      hasIngredients: false,
      ingredientIds: [],
      isCarousel: false,
      isImagePost: false,
      mediaUrls: [],
    };

    it('should pass a caption exactly at the 280-character standard length', () => {
      const context = createPublishContext({
        ...mockTextPost,
        description: 'a'.repeat(280),
      } as unknown as PostEntity);
      const result = service.validatePost(context, emptyMediaInfo);
      expect(result.valid).toBe(true);
    });

    it('should pass a long caption past 280 and leave the decision to X', () => {
      const context = createPublishContext({
        ...mockTextPost,
        description: 'a'.repeat(1_200),
      } as unknown as PostEntity);
      const result = service.validatePost(context, emptyMediaInfo);
      expect(result.valid).toBe(true);
    });

    it('should fail a caption over the long-post ceiling with a structured caption_too_long error', () => {
      const context = createPublishContext({
        ...mockTextPost,
        description: 'a'.repeat(25_001),
      } as unknown as PostEntity);
      const result = service.validatePost(context, emptyMediaInfo);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('caption_too_long');
      expect(result.error).toContain('X (Twitter)');
      expect(result.error).toContain('25001');
      expect(result.error).toContain('25000');
    });
  });

  describe('publish', () => {
    describe('text-only posts', () => {
      it('should publish a text-only tweet successfully', async () => {
        const context = createPublishContext(mockTextPost);
        const mockTweetId = '1234567890';

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockResolvedValue({
          data: { id: mockTweetId },
        });

        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockTweetId);
        expect(result.platform).toBe(CredentialPlatform.TWITTER);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toContain(mockTweetId);
      });

      it('should publish text-only tweet with quote tweet', async () => {
        const postWithQuote = {
          ...mockTextPost,
          quoteTweetId: '9876543210',
        };
        const context = createPublishContext(postWithQuote);
        const mockTweetId = '1234567890';

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockResolvedValue({
          data: { id: mockTweetId },
        });

        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(mockTweet).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ quote_tweet_id: '9876543210' }),
        );
      });

      it('should send the reply policy on a text-only tweet', async () => {
        // A text-only tweet takes the options object only when something needs
        // it, so the reply policy has to be what turns it on here.
        const context = createPublishContext(mockTextPost, {
          replyPolicy: 'following',
        });

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);
        mockTweet.mockResolvedValue({ data: { id: '1234567890' } });
        twitterService.buildTweetUrl.mockReturnValue('https://x.com/t/1');

        await service.publish(context);

        expect(mockTweet).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ reply_settings: 'following' }),
        );
      });

      it('should omit reply settings for the everyone policy', async () => {
        // Twitter expresses "everyone" by leaving `reply_settings` off; sending
        // the literal value rejects the whole tweet.
        const context = createPublishContext(mockTextPost, {
          replyPolicy: 'everyone',
        });

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);
        mockTweet.mockResolvedValue({ data: { id: '1234567890' } });
        twitterService.buildTweetUrl.mockReturnValue('https://x.com/t/1');

        await service.publish(context);

        expect(mockTweet).toHaveBeenCalledWith(expect.any(String));
      });

      it('should handle HTML in description by converting to plain text', async () => {
        const postWithHtml = {
          ...mockTextPost,
          description:
            '<p>Hello <strong>world</strong></p><p>Second paragraph</p>',
        };
        const context = createPublishContext(postWithHtml);
        const mockTweetId = '1234567890';

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockResolvedValue({
          data: { id: mockTweetId },
        });

        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        // Verify tweet was called (HTML should be converted to plain text)
        expect(mockTweet).toHaveBeenCalled();
      });
    });

    describe('media posts', () => {
      it.each([true, false])(
        'marks only internal publisher media trusted when authorized delivery is %s',
        async (enabled) => {
          Object.assign(_configService, {
            isAuthorizedMediaDeliveryEnabled: enabled,
            ingredientsEndpoint: 'http://media.internal:9000/ingredients',
          });
          twitterService.uploadMedia.mockResolvedValue('tweet');
          twitterService.buildTweetUrl.mockReturnValue('https://x.com/tweet');
          await service.publish(createPublishContext(mockImagePost));
          expect(twitterService.uploadMedia.mock.calls[0]?.at(-1)).toBe(
            'publisher',
          );
        },
      );

      it('should forward the target settings to uploadMedia', async () => {
        // The media path builds its tweet inside `TwitterService`, so the
        // settings have to travel with the call rather than be applied here.
        const context = createPublishContext(mockImagePost, {
          replyPolicy: 'mentioned',
        });

        twitterService.uploadMedia.mockResolvedValue('1234567890');
        twitterService.buildTweetUrl.mockReturnValue('https://x.com/t/1');

        await service.publish(context);

        expect(twitterService.uploadMedia).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(String),
          expect.any(Array),
          expect.any(String),
          'image/jpeg',
          undefined,
          { replyPolicy: 'mentioned' },
          mockCredential.id,
          'publisher',
        );
      });

      it('should publish an image post successfully', async () => {
        const context = createPublishContext(mockImagePost);
        const mockTweetId = '1234567890';

        twitterService.uploadMedia.mockResolvedValue(mockTweetId);
        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockTweetId);
        expect(twitterService.uploadMedia).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          [expect.stringContaining('/images/')],
          mockImagePost.description,
          'image/jpeg',
          undefined,
          {},
          mockCredential.id,
          'publisher',
        );
      });

      it('should publish a video post successfully', async () => {
        const context = createPublishContext(mockVideoPost);
        const mockTweetId = '1234567890';

        twitterService.uploadMedia.mockResolvedValue(mockTweetId);
        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockTweetId);
        expect(twitterService.uploadMedia).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          [expect.stringContaining('/videos/')],
          mockVideoPost.description,
          'video/mp4',
          undefined,
          {},
          mockCredential.id,
          'publisher',
        );
      });

      it('should publish a carousel post with multiple images', async () => {
        const context = createPublishContext(mockCarouselPost);
        const mockTweetId = '1234567890';

        twitterService.uploadMedia.mockResolvedValue(mockTweetId);
        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockTweetId);
        // For carousel, should pass array of URLs
        expect(twitterService.uploadMedia).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          expect.arrayContaining([expect.stringContaining('/images/')]),
          mockCarouselPost.description,
          'image/jpeg',
          undefined,
          {},
          mockCredential.id,
          'publisher',
        );
      });

      it('should treat TEXT post with ingredients as IMAGE post', async () => {
        const textPostWithIngredient = {
          ...mockTextPost,
          ingredients: [
            {
              id: mockIngredientId,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ],
        };
        const context = createPublishContext(textPostWithIngredient);
        const mockTweetId = '1234567890';

        twitterService.uploadMedia.mockResolvedValue(mockTweetId);
        twitterService.buildTweetUrl.mockReturnValue(
          `https://x.com/testuser/status/${mockTweetId}`,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(twitterService.uploadMedia).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(String),
          [expect.stringContaining('/images/')],
          expect.any(String),
          'image/jpeg',
          undefined,
          {},
          mockCredential.id,
          'publisher',
        );
      });
    });

    describe('error handling', () => {
      it('should return failed result when validation fails', async () => {
        // Create a service with different capabilities for testing
        const mockService = Object.create(service);
        mockService.supportsTextOnly = false;

        // The actual service supports text, so we need to test validation differently
        // Test with a post that might fail validation
        const context = createPublishContext(mockTextPost);

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockResolvedValue({
          data: { id: '' }, // No ID returned
        });

        twitterService.buildTweetUrl.mockReturnValue('');

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.executionState).toBe(TargetExecutionState.FAILED);
        expect(result.errorKind).toBe('outcome_unknown');
      });

      it('should throw error when publishing fails', async () => {
        const context = createPublishContext(mockTextPost);
        const error = new Error('Twitter API error');

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toThrow(
          'Twitter API error',
        );
        expect(logger.error).toHaveBeenCalled();
      });

      it('keeps the reason X returned when the SDK message omits it', async () => {
        const context = createPublishContext(mockTextPost);
        const error = Object.assign(new Error('Request failed with code 403'), {
          code: 403,
          data: {
            detail:
              'You are not allowed to create a Tweet with duplicate content.',
            title: 'Forbidden',
          },
        });

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);

        mockTweet.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toMatchObject({
          httpStatus: 403,
          kind: 'content_rejected',
          message:
            'Request failed with code 403 - You are not allowed to create a Tweet with duplicate content.',
        });
      });

      it('reports an X duplicate-content refusal once, as a warning with its provider code', async () => {
        const context = createPublishContext(mockTextPost);
        const error = Object.assign(new Error('Request failed with code 403'), {
          code: 403,
          data: {
            detail:
              'You are not allowed to create a Tweet with duplicate content.',
            title: 'Forbidden',
          },
        });
        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);
        mockTweet.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toMatchObject({
          kind: 'content_rejected',
          providerCode: 'duplicate_content',
        });
        expect(logger.error).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('failed to publish'),
          expect.objectContaining({
            httpStatus: 403,
            kind: 'content_rejected',
            providerCode: 'duplicate_content',
          }),
        );
      });

      it('reports an out-of-credits X account as a refusal no retry can fix', async () => {
        const context = createPublishContext(mockTextPost);
        const error = Object.assign(new Error('Request failed with code 402'), {
          code: 402,
          data: { detail: 'No credits.', title: 'CreditsDepleted' },
        });

        credentialsService.findOne.mockResolvedValue({
          ...mockCredential,
          accessToken: 'encrypted-token',
        } as unknown as CredentialDocument);
        mockTweet.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toMatchObject({
          kind: 'provider_credits_depleted',
          message: 'Genfeed could not post to X. Nothing was published.',
        });
      });

      describe('quote posts', () => {
        const quotedId = '9876543210';
        const quotePost = { ...mockTextPost, quoteTweetId: quotedId };

        beforeEach(() => {
          credentialsService.findOne.mockResolvedValue({
            ...mockCredential,
            accessToken: 'encrypted-token',
          } as unknown as CredentialDocument);
        });

        it('fails with a readable reason when the quoted post is gone', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Request failed with code 400'), {
              code: 400,
            }),
          );
          mockSingleTweet.mockResolvedValue({
            errors: [
              {
                resource_id: quotedId,
                title: 'Not Found Error',
                type: 'https://api.twitter.com/2/problems/resource-not-found',
              },
            ],
          });

          const result = await service.publish(createPublishContext(quotePost));

          expect(result).toMatchObject({
            errorCode: 'x_quoted_post_unavailable',
            executionState: TargetExecutionState.FAILED,
            success: false,
          });
          expect(logger.error).toHaveBeenCalledWith(
            expect.stringContaining('quote post was not published'),
            expect.objectContaining({ code: 'x_quoted_post_unavailable' }),
          );
          expect(result.error).toBe(
            `The quoted X post ${quotedId} no longer exists (it may have been deleted), so this quote post was not published.`,
          );
        });

        it('explains an author or mention restriction without suggesting a plan upgrade', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Forbidden'), {
              code: 403,
              data: {
                detail:
                  'Quote denied. The account must be mentioned or be the author.',
              },
            }),
          );
          mockSingleTweet.mockResolvedValue({ data: { id: quotedId } });
          const result = await service.publish(createPublishContext(quotePost));
          expect(result.errorCode).toBe('x_quote_refused');
          expect(result.error).toContain('mentions');
          expect(result.error).not.toContain('Enterprise');
        });

        it('reports a 403 on a quote as X refusing the quote', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Request failed with code 403'), {
              code: 403,
              data: { detail: 'Forbidden', title: 'Forbidden' },
            }),
          );
          mockSingleTweet.mockResolvedValue({ data: { id: quotedId } });

          const result = await service.publish(createPublishContext(quotePost));

          expect(result).toMatchObject({
            success: false,
            executionState: TargetExecutionState.FAILED,
            errorCode: 'x_quote_refused',
            externalId: null,
          });
          expect(logger.warn).toHaveBeenCalledWith(
            expect.stringContaining('quote post was not published'),
            expect.objectContaining({ code: 'x_quote_refused' }),
          );
          expect(logger.error).not.toHaveBeenCalled();
          expect(result.error).toContain('Enterprise API plans');
          expect(result.error).toContain('Request failed with code 403');
        });

        it('still reports a 403 refusal that carries quota headers as X refusing the quote', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Request failed with code 403'), {
              code: 403,
              data: { detail: 'Forbidden', title: 'Forbidden' },
              rateLimit: { limit: 100, remaining: 99, reset: 1800000000 },
            }),
          );
          mockSingleTweet.mockResolvedValue({ data: { id: quotedId } });

          const result = await service.publish(createPublishContext(quotePost));

          expect(result.errorCode).toBe('x_quote_refused');
        });

        it('keeps a duplicate-content 403 on a quote as duplicate content, not a quote refusal', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Request failed with code 403'), {
              code: 403,
              data: {
                detail:
                  'You are not allowed to create a Tweet with duplicate content.',
                title: 'Forbidden',
              },
            }),
          );
          mockSingleTweet.mockResolvedValue({ data: { id: quotedId } });

          await expect(
            service.publish(createPublishContext(quotePost)),
          ).rejects.toMatchObject({
            kind: 'content_rejected',
            providerCode: 'duplicate_content',
          });
        });

        it('leaves a rate limit on a quote to the normal retry path', async () => {
          mockTweet.mockRejectedValue(
            Object.assign(new Error('Too Many Requests'), { code: 429 }),
          );

          await expect(
            service.publish(createPublishContext(quotePost)),
          ).rejects.toMatchObject({ httpStatus: 429, kind: 'rate_limited' });
          expect(mockSingleTweet).not.toHaveBeenCalled();
        });

        it('does not look up a quoted post when a plain post fails', async () => {
          mockTweet.mockRejectedValue(new Error('Twitter API error'));

          await expect(
            service.publish(createPublishContext(mockTextPost)),
          ).rejects.toThrow('Twitter API error');
          expect(mockSingleTweet).not.toHaveBeenCalled();
        });
      });

      it('should return failed result when externalId is null', async () => {
        const context = createPublishContext(mockImagePost);

        twitterService.uploadMedia.mockResolvedValue(null as unknown as string);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to get external ID');
        expect(result.errorKind).toBe('outcome_unknown');
      });

      it('should handle credential not found error', async () => {
        const context = createPublishContext(mockTextPost);

        credentialsService.findOne.mockResolvedValue(null);

        await expect(service.publish(context)).rejects.toThrow(
          'Twitter credential not found or invalid',
        );
      });

      it('fails closed when the credential id is missing', async () => {
        const context = createPublishContext(mockTextPost);
        context.credential = {
          ...mockCredential,
          id: undefined,
        } as unknown as CredentialDocument;

        await expect(service.publish(context)).rejects.toThrow(
          "Twitter credential is missing a resolvable 'id' id",
        );
        expect(credentialsService.findOne).not.toHaveBeenCalled();
      });

      it('does not look up a credential from the Document _id alias', async () => {
        const context = createPublishContext(mockTextPost);
        context.credential = {
          ...mockCredential,
          _id: mockCredentialId,
          id: undefined,
        } as unknown as CredentialDocument;

        await expect(service.publish(context)).rejects.toThrow(
          "Twitter credential is missing a resolvable 'id' id",
        );
        expect(credentialsService.findOne).not.toHaveBeenCalled();
      });
    });
  });

  describe('publishThreadChildren', () => {
    const mockParentExternalId = 'parent-tweet-123';

    const mockChildren = [
      {
        id: testId('post', 2),
        category: PostCategory.TEXT,
        description: '<p>Child 1</p>',
        ingredients: [],
        order: 1,
      },
      {
        id: testId('post', 3),
        category: PostCategory.IMAGE,
        description: '<p>Child 2</p>',
        ingredients: [
          {
            id: mockIngredientId,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ],
        order: 2,
      },
    ];

    beforeEach(() => {
      credentialsService.findOne.mockResolvedValue({
        ...mockCredential,
        accessToken: 'encrypted-token',
      } as unknown as CredentialDocument);
    });

    it.each([true, false])(
      'uses the guarded exact-origin exception for trusted thread media in mode %s',
      async (enabled) => {
        Object.assign(_configService, {
          isAuthorizedMediaDeliveryEnabled: enabled,
          ingredientsEndpoint: 'http://media.internal:9000/ingredients',
        });
        mockUploadMedia.mockResolvedValue('media');
        mockTweet.mockResolvedValue({ data: { id: 'child' } });
        postsService.patch.mockResolvedValue({} as unknown as PostDocument);
        const child = {
          ...mockChildren[1],
          ingredients: [
            {
              id: mockIngredientId,
              mediaUrl:
                'http://media.internal:9000/ingredients/images/key?signature=valid',
            },
          ],
        };
        await service.publishThreadChildren(
          createPublishContext(mockTextPost),
          [child],
          mockParentExternalId,
        );
        expect(safeFetch).toHaveBeenCalledWith(
          expect.stringContaining(
            'http://media.internal:9000/ingredients/images/',
          ),
          { signal: expect.any(AbortSignal) },
          {
            allowedSchemes: ['http:', 'https:'],
            allowedOrigins: ['http://media.internal:9000'],
            allowPrivateNetwork: true,
          },
        );
        expect(mockUploadMedia).toHaveBeenCalledWith(
          Buffer.from('fake-image-data'),
          { media_type: 'image/jpeg' },
        );
        expect(mockTweet).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            reply: { in_reply_to_tweet_id: mockParentExternalId },
          }),
        );
      },
    );

    it('marks a rejected thread transfer failed before uploading that media or tweeting', async () => {
      vi.mocked(safeFetch).mockRejectedValue(new Error('destination rejected'));
      mockUploadMedia.mockResolvedValue('media');
      mockTweet.mockResolvedValue({ data: { id: 'child' } });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);
      await service.publishThreadChildren(
        createPublishContext(mockTextPost),
        [mockChildren[1]],
        mockParentExternalId,
      );
      expect(mockUploadMedia).not.toHaveBeenCalled();
      expect(mockTweet).not.toHaveBeenCalled();
      expect(postsService.patch).toHaveBeenCalledWith(
        mockChildren[1].id,
        expect.objectContaining({
          targetExecutionState: TargetExecutionState.FAILED,
        }),
      );
    });

    it('should publish thread children as replies in order', async () => {
      const context = createPublishContext(mockTextPost);

      mockTweet.mockResolvedValueOnce({ data: { id: 'child-1-id' } });
      mockUploadMedia.mockResolvedValue('mock-media-id');
      mockTweet.mockResolvedValueOnce({ data: { id: 'child-2-id' } });

      httpService.get.mockReturnValue(
        of({
          data: Buffer.from('fake-image-data'),
        }) as unknown as ReturnType<typeof of>,
      );

      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mockChildren,
        mockParentExternalId,
      );

      // Should update both children with their external IDs
      expect(postsService.patch).toHaveBeenCalledTimes(2);
      expect(postsService.patch).toHaveBeenCalledWith(
        mockChildren[0].id.toString(),
        expect.objectContaining({
          externalId: expect.any(String),
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      );
    });

    it('should sort children by order before publishing', async () => {
      const context = createPublishContext(mockTextPost);
      const unorderedChildren = [
        { ...mockChildren[1], order: 2 },
        { ...mockChildren[0], order: 1 },
      ];

      mockTweet.mockResolvedValue({ data: { id: 'child-id' } });
      mockUploadMedia.mockResolvedValue('mock-media-id');

      httpService.get.mockReturnValue(
        of({
          data: Buffer.from('fake-image-data'),
        }) as unknown as ReturnType<typeof of>,
      );

      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        unorderedChildren,
        mockParentExternalId,
      );

      // First patch should be for the child with order 1
      expect(postsService.patch.mock.calls[0][0]).toBe(
        mockChildren[0].id.toString(),
      );
    });

    it('should mark child as failed when publishing fails', async () => {
      const context = createPublishContext(mockTextPost);
      const singleChild = [mockChildren[0]];

      mockTweet.mockResolvedValue({ data: { id: '' } });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        singleChild,
        mockParentExternalId,
      );

      expect(postsService.patch).toHaveBeenCalledWith(
        singleChild[0].id.toString(),
        expect.objectContaining({
          targetExecutionState: TargetExecutionState.FAILED,
        }),
      );
    });

    it('does not patch a thread child that only has a Document _id alias', async () => {
      const context = createPublishContext(mockTextPost);

      await service.publishThreadChildren(
        context,
        [
          {
            _id: testId('post', 4),
            category: PostCategory.TEXT,
            description: '<p>Alias only</p>',
            ingredients: [],
            order: 1,
          } as never,
        ],
        mockParentExternalId,
      );

      expect(mockTweet).not.toHaveBeenCalled();
      expect(postsService.patch).not.toHaveBeenCalled();
    });

    it('should continue publishing other children when one fails', async () => {
      const context = createPublishContext(mockTextPost);

      // First child fails, second succeeds
      mockTweet
        .mockRejectedValueOnce(new Error('API error'))
        .mockResolvedValueOnce({ data: { id: 'child-2-id' } });

      mockUploadMedia.mockResolvedValue('mock-media-id');

      httpService.get.mockReturnValue(
        of({
          data: Buffer.from('fake-image-data'),
        }) as unknown as ReturnType<typeof of>,
      );

      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mockChildren,
        mockParentExternalId,
      );

      // Both children should be patched (first as failed, second as success)
      expect(postsService.patch).toHaveBeenCalledTimes(2);
    });

    it('should log completion of thread children publishing', async () => {
      const context = createPublishContext(mockTextPost);
      const singleChild = [mockChildren[0]];

      mockTweet.mockResolvedValue({ data: { id: 'child-id' } });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        singleChild,
        mockParentExternalId,
      );

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('completed publishing thread children'),
        expect.any(Object),
      );
    });
  });

  describe('buildPostUrl', () => {
    it('should build correct Twitter URL', () => {
      const externalId = '1234567890';
      const expectedUrl = `https://x.com/testuser/status/${externalId}`;

      twitterService.buildTweetUrl.mockReturnValue(expectedUrl);

      const result = service.buildPostUrl(externalId, mockCredential);

      expect(result).toBe(expectedUrl);
      expect(twitterService.buildTweetUrl).toHaveBeenCalledWith(
        externalId,
        mockCredential.externalHandle,
      );
    });

    it('should handle missing externalShortcode parameter', () => {
      const externalId = '1234567890';
      const expectedUrl = `https://x.com/testuser/status/${externalId}`;

      twitterService.buildTweetUrl.mockReturnValue(expectedUrl);

      const result = service.buildPostUrl(
        externalId,
        mockCredential,
        undefined,
      );

      expect(result).toBe(expectedUrl);
    });
  });

  describe('validation', () => {
    it('should validate post successfully for supported content', () => {
      const context = createPublishContext(mockTextPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: false,
        ingredientIds: [],
        isCarousel: false,
        isImagePost: false,
        mediaUrls: [],
      };

      // Access protected method through type assertion
      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(true);
    });

    it('should validate image post correctly', () => {
      const context = createPublishContext(mockImagePost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: [mockIngredientId.toString()],
        isCarousel: false,
        isImagePost: true,
        mediaUrls: ['https://api.test.com/ingredients/images/123'],
      };

      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(true);
    });

    it('should validate carousel post correctly', () => {
      const context = createPublishContext(mockCarouselPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: ['1', '2', '3'],
        isCarousel: true,
        isImagePost: true,
        mediaUrls: [
          'https://api.test.com/ingredients/images/1',
          'https://api.test.com/ingredients/images/2',
          'https://api.test.com/ingredients/images/3',
        ],
      };

      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(true);
    });
  });

  describe('extractMediaInfo', () => {
    it('should extract media info for post with no ingredients', () => {
      const result = service['extractMediaInfo'](mockTextPost);

      expect(result.hasIngredients).toBe(false);
      expect(result.ingredientIds).toEqual([]);
      expect(result.mediaUrls).toEqual([]);
      expect(result.isCarousel).toBe(false);
    });

    it('should extract media info for image post', () => {
      const result = service['extractMediaInfo'](mockImagePost);

      expect(result.hasIngredients).toBe(true);
      expect(result.ingredientIds.length).toBe(1);
      expect(result.isImagePost).toBe(true);
      expect(result.isCarousel).toBe(false);
      expect(result.mediaUrls[0]).toContain('/images/');
    });

    it('should extract media info for video post', () => {
      const result = service['extractMediaInfo'](mockVideoPost);

      expect(result.hasIngredients).toBe(true);
      expect(result.isImagePost).toBe(false);
      expect(result.mediaUrls[0]).toContain('/videos/');
    });

    it('should extract media info for carousel post', () => {
      const result = service['extractMediaInfo'](mockCarouselPost);

      expect(result.hasIngredients).toBe(true);
      expect(result.ingredientIds.length).toBe(3);
      expect(result.isCarousel).toBe(true);
      expect(result.mediaUrls.length).toBe(3);
    });

    it('should handle populated ingredient objects', () => {
      const postWithPopulatedIngredients = {
        ...mockImagePost,
        ingredients: [
          {
            id: mockIngredientId,
            name: 'Test Ingredient',
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ],
      };

      const result = service['extractMediaInfo'](postWithPopulatedIngredients);

      expect(result.ingredientIds[0]).toBe(mockIngredientId.toString());
    });
  });

  describe('createSuccessResult and createFailedResult', () => {
    it('should create correct success result', () => {
      const result = service['createSuccessResult'](
        'tweet-123',
        CredentialPlatform.TWITTER,
        'https://x.com/user/status/tweet-123',
      );

      expect(result).toEqual({
        executionState: TargetExecutionState.PUBLISHED,
        externalId: 'tweet-123',
        externalShortcode: undefined,
        platform: CredentialPlatform.TWITTER,
        success: true,
        url: 'https://x.com/user/status/tweet-123',
      });
    });

    it('should create correct failed result', () => {
      const result = service['createFailedResult'](
        CredentialPlatform.TWITTER,
        'Publishing failed',
      );

      expect(result).toEqual({
        error: 'Publishing failed',
        executionState: TargetExecutionState.FAILED,
        externalId: null,
        platform: CredentialPlatform.TWITTER,
        success: false,
        url: '',
      });
    });
  });

  describe('logging', () => {
    it('should log publish attempt', async () => {
      const context = createPublishContext(mockTextPost);

      credentialsService.findOne.mockResolvedValue({
        ...mockCredential,
        accessToken: 'encrypted-token',
      } as unknown as CredentialDocument);

      mockTweet.mockResolvedValue({
        data: { id: 'tweet-123' },
      });

      twitterService.buildTweetUrl.mockReturnValue('https://x.com/test/123');

      await service.publish(context);

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('publishing to'),
        expect.objectContaining({
          category: mockTextPost.category,
          postId: context.postId,
        }),
      );
    });

    it('should log error on publish failure', async () => {
      const context = createPublishContext(mockTextPost);
      const error = new Error('API failure');

      credentialsService.findOne.mockResolvedValue({
        ...mockCredential,
        accessToken: 'encrypted-token',
      } as unknown as CredentialDocument);

      mockTweet.mockRejectedValue(error);

      await expect(service.publish(context)).rejects.toThrow();

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('failed to publish'),
        expect.objectContaining({
          error: error.message,
          postId: context.postId,
        }),
      );
    });
  });

  describe('native X Articles publishing', () => {
    const mockArticlePost = {
      id: mockPostId,
      brandId: mockBrandId,
      category: PostCategory.TEXT,
      description:
        '<h2>Why Native X Articles Win</h2><p>Read <strong>carefully</strong> and see <img src="https://cdn.example.com/inline.png" alt="Diagram" />.</p>',
      ingredients: [],
      isDeleted: false,
      label: 'Why Native X Articles Win',
      organizationId: mockOrganizationId,
      status: PostStatus.DRAFT,
      userId: mockUserId,
    } as unknown as PostEntity;

    const articleSettings: ChannelTargetSettings = {
      [X_ARTICLE_COVER_IMAGE_URL_SETTING_KEY]:
        'https://cdn.example.com/cover.png',
      [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
    };

    it('uploads cover and inline images, persists article draft ID before publish, and returns live seed post URL', async () => {
      const callOrder: string[] = [];
      twitterService.uploadArticleImage
        .mockImplementationOnce(async () => {
          callOrder.push('upload-cover');
          return 'media-cover-1';
        })
        .mockImplementationOnce(async () => {
          callOrder.push('upload-inline');
          return 'media-inline-1';
        });
      twitterService.createArticleDraft.mockImplementation(async () => {
        callOrder.push('create-draft');
        return { id: '189000123456', title: 'Why Native X Articles Win' };
      });
      postsService.patch.mockImplementation(async () => {
        callOrder.push('persist-draft-id');
        return {} as never;
      });
      twitterService.publishArticle.mockImplementation(async () => {
        callOrder.push('publish-article');
        return { postId: '1999888777666' };
      });
      twitterService.buildTweetUrl.mockReturnValue(
        'https://x.com/testuser/status/1999888777666',
      );

      const result = await service.publish(
        createPublishContext(mockArticlePost, articleSettings),
      );

      expect(callOrder).toEqual([
        'upload-cover',
        'upload-inline',
        'create-draft',
        'persist-draft-id',
        'publish-article',
      ]);
      expect(twitterService.createArticleDraft).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
        expect.objectContaining({
          cover_media: {
            media_category: 'tweet_image',
            media_id: 'media-cover-1',
          },
          title: 'Why Native X Articles Win',
        }),
        mockCredentialId,
      );
      expect(postsService.patch).toHaveBeenCalledWith(mockPostId, {
        externalShortcode: '189000123456',
      });
      expect(twitterService.publishArticle).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
        '189000123456',
        mockCredentialId,
      );
      expect(result).toEqual({
        executionState: TargetExecutionState.PUBLISHED,
        externalId: '1999888777666',
        externalShortcode: '189000123456',
        platform: CredentialPlatform.TWITTER,
        success: true,
        url: 'https://x.com/testuser/status/1999888777666',
      });
    });

    it('reuses persisted externalShortcode draft ID on retry without creating a duplicate draft', async () => {
      const retryPost = {
        ...mockArticlePost,
        externalShortcode: '189000123456',
      } as unknown as PostEntity;
      twitterService.publishArticle.mockResolvedValue({
        postId: '1999888777999',
      });
      twitterService.buildTweetUrl.mockReturnValue(
        'https://x.com/testuser/status/1999888777999',
      );

      const result = await service.publish(
        createPublishContext(retryPost, articleSettings),
      );

      expect(twitterService.uploadArticleImage).not.toHaveBeenCalled();
      expect(twitterService.createArticleDraft).not.toHaveBeenCalled();
      expect(twitterService.publishArticle).toHaveBeenCalledWith(
        mockOrganizationId,
        mockBrandId,
        '189000123456',
        mockCredentialId,
      );
      expect(result).toMatchObject({
        externalId: '1999888777999',
        externalShortcode: '189000123456',
        success: true,
      });
    });

    it('creates a fresh draft once if a reused draft ID returns 404 from X', async () => {
      const retryPost = {
        ...mockArticlePost,
        description: '<p>Plain article body</p>',
        externalShortcode: '189000123456',
      } as unknown as PostEntity;
      twitterService.publishArticle
        .mockRejectedValueOnce({ code: 404, message: 'Not Found' })
        .mockResolvedValueOnce({ postId: '1999888778000' });
      twitterService.createArticleDraft.mockResolvedValue({
        id: '189000999999',
        title: 'Why Native X Articles Win',
      });
      twitterService.buildTweetUrl.mockReturnValue(
        'https://x.com/testuser/status/1999888778000',
      );

      const result = await service.publish(
        createPublishContext(retryPost, {
          [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
        }),
      );

      expect(twitterService.createArticleDraft).toHaveBeenCalledTimes(1);
      expect(twitterService.publishArticle).toHaveBeenCalledTimes(2);
      expect(result).toMatchObject({
        externalId: '1999888778000',
        externalShortcode: '189000999999',
        success: true,
      });
    });

    it('creates an X Article draft without publishing when saveAsDraft is true', async () => {
      twitterService.createArticleDraft.mockResolvedValue({
        id: '189000555555',
        title: 'Why Native X Articles Win',
      });

      const result = await service.publish(
        createPublishContext(
          {
            ...mockArticlePost,
            description: '<p>Draft body</p>',
          } as unknown as PostEntity,
          {
            [X_ARTICLE_SAVE_AS_DRAFT_SETTING_KEY]: true,
            [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE,
          },
        ),
      );

      expect(twitterService.publishArticle).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        externalId: '189000555555',
        externalShortcode: '189000555555',
        isProviderDraft: true,
        success: true,
      });
    });

    it('maps X Premium 403 errors to x_article_premium_required', async () => {
      twitterService.createArticleDraft.mockRejectedValue({
        code: 403,
        data: { detail: 'X Premium subscription required to create Articles.' },
        message: 'Request failed with code 403',
      });

      const result = await service.publish(
        createPublishContext(
          {
            ...mockArticlePost,
            description: '<p>Body</p>',
          } as unknown as PostEntity,
          { [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE },
        ),
      );

      expect(result).toMatchObject({
        errorCode: X_ARTICLE_PREMIUM_REQUIRED_CODE,
        errorKind: PublishErrorKind.CONTENT_REJECTED,
        success: false,
      });
    });

    it('maps missing media.write scope errors to x_article_scope_missing', async () => {
      twitterService.uploadArticleImage.mockRejectedValue(
        new TwitterArticleMediaScopeError(),
      );

      const result = await service.publish(
        createPublishContext(mockArticlePost, articleSettings),
      );

      expect(result).toMatchObject({
        errorCode: X_ARTICLE_SCOPE_MISSING_CODE,
        errorKind: PublishErrorKind.CHANNEL_DISCONNECTED,
        success: false,
      });
    });

    it('maps X 400 schema errors to x_article_invalid_content', async () => {
      twitterService.createArticleDraft.mockRejectedValue({
        code: 400,
        data: { detail: 'Invalid content_state block range' },
        message: 'Request failed with code 400',
      });

      const result = await service.publish(
        createPublishContext(
          {
            ...mockArticlePost,
            description: '<p>Body</p>',
          } as unknown as PostEntity,
          { [X_POST_FORMAT_SETTING_KEY]: X_POST_FORMAT_ARTICLE },
        ),
      );

      expect(result).toMatchObject({
        errorCode: X_ARTICLE_INVALID_CONTENT_CODE,
        errorKind: PublishErrorKind.CONTENT_REJECTED,
        success: false,
      });
    });

    it('refuses timeline verification for X Articles so unconfirmed publishes never double-post', async () => {
      await expect(
        service.verifyPublished(
          createPublishContext(mockArticlePost, articleSettings),
          new Date(),
        ),
      ).rejects.toThrow('X Articles');
    });
  });
});
