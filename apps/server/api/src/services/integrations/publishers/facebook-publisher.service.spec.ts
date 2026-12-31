/**
 * @fileoverview Tests for FacebookPublisherService
 * @description Comprehensive tests covering all public methods, error handling, and edge cases
 */

import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { FacebookPublisherService } from '@api/services/integrations/publishers/facebook-publisher.service';
import type {
  MediaInfo,
  PublishContext,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { ChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('FacebookPublisherService', () => {
  let service: FacebookPublisherService;
  let _configService: vi.Mocked<ConfigService>;
  let logger: vi.Mocked<LoggerService>;
  let facebookService: vi.Mocked<FacebookService>;
  let postsService: vi.Mocked<PostsService>;

  // Test IDs
  const mockOrganizationId = testId('org');
  const mockBrandId = testId('brand');
  const mockPostId = testId('post');
  const mockUserId = testId('user');
  const mockCredentialId = testId('credential');
  const mockIngredientId = testId('ingredient');
  const mockPageId = 'page-123456789';

  const mockCredential = {
    id: mockCredentialId,
    accessToken: 'encrypted-access-token',
    brandId: mockBrandId,
    externalHandle: 'testpage',
    externalId: mockPageId,
    isDeleted: false,
    organizationId: mockOrganizationId,
    platform: CredentialPlatform.FACEBOOK,
    userId: mockUserId,
  } as unknown as CredentialDocument;

  const mockOrganization = {
    id: mockOrganizationId,
    isDeleted: false,
    name: 'Test Organization',
  } as unknown as OrganizationDocument;

  // Mock Facebook page response
  const mockPageResponse = {
    accessToken: 'page-access-token-123',
    id: mockPageId,
    name: 'Test Page',
  };

  // Mock post for text-only
  const mockTextPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.TEXT,
    description: '<p>Test Facebook content</p>',
    ingredients: [],
    isDeleted: false,
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with image
  const mockImagePost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.IMAGE,
    description: '<p>Test image post</p>',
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
    description: '<p>Test video post</p>',
    ingredients: [
      {
        id: mockIngredientId,
        mediaUrl:
          'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
      },
    ],
    isDeleted: false,
    label: 'Video Title',
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with multiple images (carousel - not supported)
  const mockCarouselPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.IMAGE,
    description: '<p>Carousel post</p>',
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
    ],
    isDeleted: false,
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  const createPublishContext = (
    post: PostEntity,
    settings: ChannelTargetSettings = {},
    credential: CredentialDocument = mockCredential,
  ): PublishContext => ({
    brandId: mockBrandId.toString(),
    credential,
    organization: mockOrganization,
    organizationId: mockOrganizationId.toString(),
    post,
    postId: mockPostId.toString(),
    settings,
  });

  beforeEach(async () => {
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FacebookPublisherService,
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn().mockReturnValue('test-value'),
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
          provide: FacebookService,
          useValue: {
            createTextPost: vi.fn(),
            getUserPages: vi.fn(),
            postComment: vi.fn(),
            uploadImage: vi.fn(),
            uploadVideo: vi.fn(),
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

    service = module.get<FacebookPublisherService>(FacebookPublisherService);
    _configService = module.get(ConfigService) as vi.Mocked<ConfigService>;
    logger = module.get(LoggerService) as vi.Mocked<LoggerService>;
    facebookService = module.get(FacebookService) as vi.Mocked<FacebookService>;
    postsService = module.get(PostsService) as vi.Mocked<PostsService>;
  });

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should have correct platform', () => {
      expect(service.platform).toBe(CredentialPlatform.FACEBOOK);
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

    it('should NOT support carousel', () => {
      expect(service.supportsCarousel).toBe(false);
    });

    it('should support threads', () => {
      expect(service.supportsThreads).toBe(true);
    });
  });

  describe('validatePost caption length', () => {
    const imageMediaInfo: MediaInfo = {
      hasIngredients: true,
      ingredientIds: [mockIngredientId],
      isCarousel: false,
      isImagePost: true,
      mediaUrls: [
        `https://api.test.com/ingredients/images/${mockIngredientId}`,
      ],
    };

    it('should pass a caption exactly at the 63206-character Facebook limit', () => {
      const context = createPublishContext({
        ...mockImagePost,
        description: 'a'.repeat(63_206),
      } as unknown as PostEntity);
      const result = service.validatePost(context, imageMediaInfo);
      expect(result.valid).toBe(true);
    });

    it('should fail an over-limit caption with a structured caption_too_long error', () => {
      const context = createPublishContext({
        ...mockImagePost,
        description: 'a'.repeat(63_207),
      } as unknown as PostEntity);
      const result = service.validatePost(context, imageMediaInfo);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('caption_too_long');
      expect(result.error).toContain('Facebook');
      expect(result.error).toContain('63207');
      expect(result.error).toContain('63206');
    });
  });

  describe('publish', () => {
    beforeEach(() => {
      facebookService.getUserPages.mockResolvedValue([mockPageResponse]);
    });

    describe('text-only posts', () => {
      it('publishes the plain text to the connected Page', async () => {
        facebookService.createTextPost.mockResolvedValue('page_post-2');

        const result = await service.publish(
          createPublishContext(mockTextPost),
        );

        expect(result).toMatchObject({
          externalId: 'page_post-2',
          success: true,
          url: 'https://www.facebook.com/page_post-2',
        });
        expect(facebookService.createTextPost).toHaveBeenCalledWith(
          mockPageId,
          mockPageResponse.accessToken,
          'Test Facebook content',
        );
      });

      it('refuses a post with neither text nor media', async () => {
        const result = await service.publish(
          createPublishContext({
            ...mockTextPost,
            description: '<p> </p>',
          } as unknown as PostEntity),
        );

        expect(result.success).toBe(false);
        expect(result.error).toBe('Facebook posts need text or media');
      });

      it.each([PostCategory.IMAGE, PostCategory.VIDEO])(
        'refuses a %s post that lost its media',
        async (category) => {
          const result = await service.publish(
            createPublishContext({
              ...mockTextPost,
              category,
            } as unknown as PostEntity),
          );

          expect(result.success).toBe(false);
          expect(result.error).toContain('need their media attached');
        },
      );
    });

    describe('image posts', () => {
      it('should publish a single image successfully', async () => {
        const context = createPublishContext(mockImagePost);
        const mockPostIdResult = 'fb-post-123456789';

        facebookService.uploadImage.mockResolvedValue(mockPostIdResult);

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockPostIdResult);
        expect(result.platform).toBe(CredentialPlatform.FACEBOOK);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toContain(mockPostIdResult);
        expect(facebookService.uploadImage).toHaveBeenCalledWith(
          mockPageId,
          mockPageResponse.accessToken,
          expect.stringContaining('/images/'),
          expect.any(String),
        );
      });

      it('should handle HTML in description by converting to plain text', async () => {
        const postWithHtml = {
          ...mockImagePost,
          description: '<p>Hello <strong>world</strong></p>',
        };
        const context = createPublishContext(postWithHtml);

        facebookService.uploadImage.mockResolvedValue('fb-post-123');

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(facebookService.uploadImage).toHaveBeenCalled();
      });
    });

    describe('connected Page', () => {
      it('publishes to the Page the credential is connected to', async () => {
        // A user can manage several Pages; the credential is bound to one, so
        // its Page token is the one used.
        const otherPage = {
          accessToken: 'other-page-token',
          id: 'page-987654321',
          name: 'Other Page',
        };
        facebookService.getUserPages.mockResolvedValue([
          otherPage,
          mockPageResponse,
        ]);
        facebookService.uploadImage.mockResolvedValue('fb-post-1');

        await service.publish(createPublishContext(mockImagePost));

        expect(facebookService.uploadImage).toHaveBeenCalledWith(
          mockPageId,
          mockPageResponse.accessToken,
          expect.any(String),
          expect.any(String),
        );
      });

      it('fails when the credential is not bound to a managed Page', async () => {
        // A connection made before Pages were chosen holds the user id, which
        // is not a Page: the post must fail loudly instead of reaching another
        // Page the user happens to manage.
        facebookService.getUserPages.mockResolvedValue([mockPageResponse]);
        const userLevelCredential = {
          ...mockCredential,
          externalId: 'user-profile-1',
        } as CredentialDocument;

        const result = await service.publish(
          createPublishContext(mockImagePost, {}, userLevelCredential),
        );

        expect(result.success).toBe(false);
        expect(result.error).toContain('choose the Page to post to');
        expect(facebookService.uploadImage).not.toHaveBeenCalled();
      });
    });

    describe('video posts', () => {
      it('should publish a video successfully', async () => {
        const context = createPublishContext(mockVideoPost);
        const mockVideoId = 'fb-video-123456789';

        facebookService.uploadVideo.mockResolvedValue(mockVideoId);

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockVideoId);
        expect(facebookService.uploadVideo).toHaveBeenCalledWith(
          mockPageId,
          mockPageResponse.accessToken,
          expect.stringContaining('/videos/'),
          mockVideoPost.label,
          expect.any(String),
        );
      });

      it('should handle video post without label', async () => {
        const videoWithoutLabel = {
          ...mockVideoPost,
          label: undefined,
        } as unknown as PostEntity;
        const context = createPublishContext(videoWithoutLabel);

        facebookService.uploadVideo.mockResolvedValue('fb-video-123');

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(facebookService.uploadVideo).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(String),
          expect.any(String),
          '',
          expect.any(String),
        );
      });
    });

    describe('carousel posts (not supported)', () => {
      it('should return failed result for carousel posts', async () => {
        const context = createPublishContext(mockCarouselPost);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toContain('does not support carousel posts');
      });
    });

    describe('credential handling', () => {
      it('should post as the page on the context, not a sibling account', async () => {
        // Two Facebook pages under one brand: the post goes to the page whose
        // credential the publish pipeline resolved, and the page access token
        // is fetched for that same credential id.
        const secondPageId = 'page-987654321';
        const secondAccount = {
          ...mockCredential,
          id: testId('credential-2'),
          externalId: secondPageId,
        } as unknown as CredentialDocument;

        facebookService.getUserPages.mockResolvedValue([
          { accessToken: 'second-page-token', id: secondPageId },
        ]);
        facebookService.uploadImage.mockResolvedValue('fb-post-2');

        await service.publish(
          createPublishContext(mockImagePost, {}, secondAccount),
        );

        expect(facebookService.getUserPages).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          secondAccount.id,
        );
        expect(facebookService.uploadImage).toHaveBeenCalledWith(
          secondPageId,
          'second-page-token',
          expect.any(String),
          expect.any(String),
        );
      });

      it('should return failed result when credential not found', async () => {
        const context = {
          ...createPublishContext(mockImagePost),
          credential: undefined as unknown as CredentialDocument,
        };

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Facebook credential or page ID not found');
      });

      it('should return failed result when credential has no access token', async () => {
        const context = createPublishContext(mockImagePost, {}, {
          ...mockCredential,
          accessToken: null,
        } as unknown as CredentialDocument);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Facebook credential or page ID not found');
      });

      it('should return failed result when page access token not found', async () => {
        const context = createPublishContext(mockImagePost);

        facebookService.getUserPages.mockResolvedValue([
          { accessToken: 'token', id: 'different-page-id' },
        ]);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toContain('Facebook page access token not found');
        expect(result.errorKind).toBe('channel_disconnected');
      });
    });

    describe('error handling', () => {
      it('should return failed result when externalId is null', async () => {
        const context = createPublishContext(mockImagePost);

        facebookService.uploadImage.mockResolvedValue(
          null as unknown as string,
        );

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to get external ID');
        expect(result.errorKind).toBe('outcome_unknown');
      });

      it('should throw error when Facebook API fails', async () => {
        const context = createPublishContext(mockImagePost);
        const error = new Error('Facebook API error');

        facebookService.uploadImage.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toThrow(
          'Facebook API error',
        );
        expect(logger.error).toHaveBeenCalled();
      });

      it('reports an expired Page token as one that must be refreshed', async () => {
        const context = createPublishContext(mockImagePost);
        facebookService.uploadImage.mockRejectedValue(
          Object.assign(new Error('Request failed with status code 400'), {
            isAxiosError: true,
            response: {
              data: { error: { code: 190, message: 'Session has expired' } },
              headers: {},
              status: 400,
            },
          }),
        );

        await expect(service.publish(context)).rejects.toMatchObject({
          httpStatus: 400,
          kind: 'token_must_refresh',
          name: 'PublishError',
        });
      });

      it('reports a dropped connection as an unknown outcome', async () => {
        const context = createPublishContext(mockImagePost);
        facebookService.uploadImage.mockRejectedValue(
          Object.assign(new Error('socket hang up'), {
            code: 'ECONNRESET',
            isAxiosError: true,
          }),
        );

        await expect(service.publish(context)).rejects.toMatchObject({
          kind: 'outcome_unknown',
        });
      });
    });
  });

  describe('buildPostUrl', () => {
    it('should build correct Facebook URL', () => {
      const externalId = '123456789_987654321';

      const result = service.buildPostUrl(externalId, mockCredential);

      expect(result).toBe(`https://www.facebook.com/${externalId}`);
    });
  });

  describe('publishThreadChildren', () => {
    const mockParentExternalId = 'fb-post-parent123';

    const mockChildren = [
      {
        id: testId('child', 1),
        category: PostCategory.TEXT,
        description: '<p>Comment 1</p>',
        order: 1,
      },
      {
        id: testId('child', 2),
        category: PostCategory.TEXT,
        description: '<p>Comment 2</p>',
        order: 2,
      },
      {
        id: testId('child', 3),
        category: PostCategory.IMAGE,
        description: '<p>Image child - should be ignored</p>',
        ingredients: [
          {
            id: mockIngredientId,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ],
        order: 3,
      },
    ];

    it('should post every child as a comment', async () => {
      const context = createPublishContext(mockImagePost);

      facebookService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mockChildren,
        mockParentExternalId,
      );

      expect(facebookService.postComment).toHaveBeenCalledTimes(3);
      expect(postsService.patch).toHaveBeenCalledTimes(3);
    });

    it('should attach the image this channel accepts on a comment', async () => {
      const context = createPublishContext(mockImagePost);
      const imageChildren = [
        {
          id: testId('child', 4),
          category: PostCategory.IMAGE,
          description: '<p>Image</p>',
          ingredients: [
            {
              id: mockIngredientId,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ],
          order: 1,
        },
      ];

      facebookService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        imageChildren,
        mockParentExternalId,
      );

      expect(facebookService.postComment).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        mockParentExternalId,
        'Image',
        expect.anything(),
        expect.objectContaining({
          attachmentUrl:
            'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
        }),
      );
    });

    it('should sort children by order before posting', async () => {
      const context = createPublishContext(mockImagePost);
      const unorderedChildren = [
        {
          id: testId('child', 5),
          category: PostCategory.TEXT,
          description: '<p>Second</p>',
          order: 2,
        },
        {
          id: testId('child', 6),
          category: PostCategory.TEXT,
          description: '<p>First</p>',
          order: 1,
        },
      ];

      facebookService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        unorderedChildren,
        mockParentExternalId,
      );

      // First call should be for order 1
      expect(postsService.patch.mock.calls[0][0]).toBe(
        unorderedChildren[1].id.toString(),
      );
    });

    it('should mark child as failed when comment post fails', async () => {
      const context = createPublishContext(mockImagePost);
      const singleChild = [mockChildren[0]];

      facebookService.postComment.mockResolvedValue({ commentId: '' });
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

    it('should continue with other children when one fails', async () => {
      const context = createPublishContext(mockImagePost);
      const textChildren = mockChildren.filter(
        (c) => c.category === PostCategory.TEXT,
      );

      facebookService.postComment
        .mockRejectedValueOnce(new Error('API error'))
        .mockResolvedValueOnce({ commentId: 'comment-2' });

      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        textChildren,
        mockParentExternalId,
      );

      // Both children should be patched
      expect(postsService.patch).toHaveBeenCalledTimes(2);
    });

    it('should update child with externalId and PUBLIC status on success', async () => {
      const context = createPublishContext(mockImagePost);
      const singleChild = [mockChildren[0]];

      facebookService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        singleChild,
        mockParentExternalId,
      );

      expect(postsService.patch).toHaveBeenCalledWith(
        singleChild[0].id.toString(),
        expect.objectContaining({
          externalId: 'comment-123',
          publicationDate: expect.any(Date),
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      );
    });

    it('should log completion of comment posting', async () => {
      const context = createPublishContext(mockImagePost);
      const singleChild = [mockChildren[0]];

      facebookService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        singleChild,
        mockParentExternalId,
      );

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('completed posting comments'),
        expect.any(Object),
      );
    });
  });

  describe('validation', () => {
    it('should fail validation for carousel posts', () => {
      const context = createPublishContext(mockCarouselPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: ['1', '2'],
        isCarousel: true,
        isImagePost: true,
        mediaUrls: [
          'https://api.test.com/ingredients/images/1',
          'https://api.test.com/ingredients/images/2',
        ],
      };

      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(false);
      expect(result.error).toContain('does not support carousel posts');
    });

    it('should pass validation for single image posts', () => {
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

    it('should pass validation for video posts', () => {
      const context = createPublishContext(mockVideoPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: [mockIngredientId.toString()],
        isCarousel: false,
        isImagePost: false,
        mediaUrls: ['https://api.test.com/ingredients/videos/123'],
      };

      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(true);
    });
  });

  describe('logging', () => {
    beforeEach(() => {
      facebookService.getUserPages.mockResolvedValue([mockPageResponse]);
    });

    it('should log publish attempt', async () => {
      const context = createPublishContext(mockImagePost);

      facebookService.uploadImage.mockResolvedValue('fb-post-123');

      await service.publish(context);

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('publishing to'),
        expect.objectContaining({
          category: mockImagePost.category,
          postId: context.postId,
        }),
      );
    });

    it('should log error on publish failure', async () => {
      const context = createPublishContext(mockImagePost);
      const error = new Error('API failure');

      facebookService.uploadImage.mockRejectedValue(error);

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
});
