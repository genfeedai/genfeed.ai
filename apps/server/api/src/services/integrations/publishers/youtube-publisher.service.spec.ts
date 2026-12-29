/**
 * @fileoverview Tests for YouTubePublisherService
 * @description Comprehensive tests covering all public methods, error handling, and edge cases
 */

import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import type {
  MediaInfo,
  PublishContext,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { YouTubePublisherService } from '@api/services/integrations/publishers/youtube-publisher.service';
import { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  PostVisibility,
  PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { ChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import {
  type PublishError,
  readPublishErrorKind,
} from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

const PUBLIC_SETTINGS: ChannelTargetSettings = { privacyStatus: 'public' };

describe('YouTubePublisherService', () => {
  let service: YouTubePublisherService;
  let _configService: vi.Mocked<ConfigService>;
  let logger: vi.Mocked<LoggerService>;
  let youtubeService: vi.Mocked<YoutubeService>;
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
    brandId: mockBrandId,
    externalHandle: '@testchannel',
    externalId: 'youtube-channel-123',
    isDeleted: false,
    organizationId: mockOrganizationId,
    platform: CredentialPlatform.YOUTUBE,
    refreshToken: 'encrypted-refresh-token',
    userId: mockUserId,
  } as unknown as CredentialDocument;

  const mockOrganization = {
    id: mockOrganizationId,
    isDeleted: false,
    name: 'Test Organization',
  } as unknown as OrganizationDocument;

  // Mock post for text-only (not supported on YouTube)
  const mockTextPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.TEXT,
    description: '<p>Test YouTube content</p>',
    ingredients: [],
    isDeleted: false,
    organizationId: mockOrganizationId,
    scheduledDate: new Date(),
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with image (not supported on YouTube)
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
    scheduledDate: new Date(),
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
    scheduledDate: new Date(),
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with video but no scheduled date
  const mockVideoPostNoSchedule = {
    ...mockVideoPost,
    scheduledDate: undefined,
  } as unknown as PostEntity;

  // Mock post with multiple videos (not supported)
  const mockMultiVideoPost = {
    id: mockPostId,
    brandId: mockBrandId,
    category: PostCategory.VIDEO,
    description: '<p>Multi video post</p>',
    ingredients: [
      {
        id: testId('ingredient', 2),
        mediaUrl:
          'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
      },
      {
        id: testId('ingredient', 3),
        mediaUrl:
          'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
      },
    ],
    isDeleted: false,
    organizationId: mockOrganizationId,
    scheduledDate: new Date(),
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  const createPublishContext = (
    post: PostEntity,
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
    vi.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        YouTubePublisherService,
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
          provide: YoutubeService,
          useValue: {
            listPublishVerificationPage: vi.fn(),
            postComment: vi.fn(),
            publishImagePost: vi.fn(),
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

    service = module.get<YouTubePublisherService>(YouTubePublisherService);
    _configService = module.get(ConfigService) as vi.Mocked<ConfigService>;
    logger = module.get(LoggerService) as vi.Mocked<LoggerService>;
    youtubeService = module.get(YoutubeService) as vi.Mocked<YoutubeService>;
    postsService = module.get(PostsService) as vi.Mocked<PostsService>;
  });

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should have correct platform', () => {
      expect(service.platform).toBe(CredentialPlatform.YOUTUBE);
    });

    it('should NOT support text-only posts', () => {
      expect(service.supportsTextOnly).toBe(false);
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

  describe('validatePost', () => {
    it('should pass validation for single image posts without requiring scheduledDate', () => {
      const context = createPublishContext(
        {
          ...mockImagePost,
          scheduledDate: undefined,
        } as unknown as PostEntity,
        PUBLIC_SETTINGS,
      );
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: [mockIngredientId.toString()],
        isCarousel: false,
        isImagePost: true,
        mediaUrls: ['https://api.test.com/ingredients/images/123'],
      };

      const result = service.validatePost(context, mediaInfo);

      expect(result.valid).toBe(true);
    });

    it.each([2, 5, 10])(
      'should pass validation for a %i-image carousel',
      (count) => {
        const ids = Array.from({ length: count }, (_, i) => `img-${i + 1}`);
        const context = createPublishContext(mockImagePost, PUBLIC_SETTINGS);
        const mediaInfo: MediaInfo = {
          hasIngredients: true,
          ingredientIds: ids,
          isCarousel: true,
          isImagePost: true,
          mediaUrls: ids.map(
            (id) => `https://api.test.com/ingredients/images/${id}`,
          ),
        };

        const result = service.validatePost(context, mediaInfo);

        expect(result.valid).toBe(true);
      },
    );

    it('should fail validation for an image carousel exceeding 10 images', () => {
      const ids = Array.from({ length: 11 }, (_, i) => `img-${i + 1}`);
      const context = createPublishContext(mockImagePost, PUBLIC_SETTINGS);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: ids,
        isCarousel: true,
        isImagePost: true,
        mediaUrls: ids.map(
          (id) => `https://api.test.com/ingredients/images/${id}`,
        ),
      };

      const result = service.validatePost(context, mediaInfo);

      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('carousel_image_count');
      expect(result.error).toBe('YouTube carousels take 2-10 images');
    });

    it('should fail validation for multiple videos (carousel)', () => {
      const context = createPublishContext(mockMultiVideoPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: ['1', '2'],
        isCarousel: true,
        isImagePost: false,
        mediaUrls: [
          'https://api.test.com/ingredients/videos/1',
          'https://api.test.com/ingredients/videos/2',
        ],
      };

      const result = service.validatePost(context, mediaInfo);

      expect(result.valid).toBe(false);
      expect(result.error).toBe('YouTube does not support multiple videos');
    });

    it('should fail validation when scheduledDate is missing', () => {
      const context = createPublishContext(mockVideoPostNoSchedule);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: [mockIngredientId.toString()],
        isCarousel: false,
        isImagePost: false,
        mediaUrls: ['https://api.test.com/ingredients/videos/123'],
      };

      const result = service.validatePost(context, mediaInfo);

      expect(result.valid).toBe(false);
      expect(result.error).toBe('YouTube requires a scheduled date');
    });

    it('should pass validation for single video with scheduledDate', () => {
      const context = createPublishContext(mockVideoPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: true,
        ingredientIds: [mockIngredientId.toString()],
        isCarousel: false,
        isImagePost: false,
        mediaUrls: ['https://api.test.com/ingredients/videos/123'],
      };

      const result = service.validatePost(context, mediaInfo);

      expect(result.valid).toBe(true);
    });
  });

  describe('validatePost caption length', () => {
    const videoMediaInfo: MediaInfo = {
      hasIngredients: true,
      ingredientIds: [mockIngredientId.toString()],
      isCarousel: false,
      isImagePost: false,
      mediaUrls: ['https://api.test.com/ingredients/videos/123'],
    };

    it('should pass a description exactly at the 5000-character YouTube limit', () => {
      const context = createPublishContext({
        ...mockVideoPost,
        description: 'a'.repeat(5000),
      } as unknown as PostEntity);
      const result = service.validatePost(context, videoMediaInfo);
      expect(result.valid).toBe(true);
    });

    it('should fail an over-limit description with a structured caption_too_long error', () => {
      const context = createPublishContext({
        ...mockVideoPost,
        description: 'a'.repeat(5001),
      } as unknown as PostEntity);
      const result = service.validatePost(context, videoMediaInfo);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('caption_too_long');
      expect(result.error).toContain('YouTube');
      expect(result.error).toContain('5001');
      expect(result.error).toContain('5000');
    });
  });

  describe('publish', () => {
    describe('text-only posts (not supported)', () => {
      it('should return failed result for text-only posts', async () => {
        const context = createPublishContext(mockTextPost);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        // Text-only posts fail at the supportsTextOnly check or image check
        expect(result.executionState).toBe(TargetExecutionState.FAILED);
      });
    });

    describe('image and carousel posts', () => {
      it.each([
        ['private settings', undefined, { privacyStatus: 'private' }],
        ['unlisted settings', undefined, { privacyStatus: 'unlisted' }],
        ['no privacy setting', undefined, {}],
        ['an unknown privacy setting', undefined, { privacyStatus: 'friends' }],
        ['a private post', PostVisibility.PRIVATE, PUBLIC_SETTINGS],
        ['a post with an unknown audience', 'organization', PUBLIC_SETTINGS],
      ])(
        'refuses %s before calling YouTube, which would make it public',
        async (_label, visibility, settings) => {
          const result = await service.publish(
            createPublishContext(
              { ...mockImagePost, visibility } as unknown as PostEntity,
              settings,
            ),
          );

          expect(result.success).toBe(false);
          expect(result.error).toContain('always public');
          expect(youtubeService.publishImagePost).not.toHaveBeenCalled();
        },
      );

      it('should publish a single image post and return its Community post URL', async () => {
        const context = createPublishContext(mockImagePost, PUBLIC_SETTINGS);
        youtubeService.publishImagePost.mockResolvedValue('UgkxPost123');

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe('UgkxPost123');
        expect(result.visibility).toBe(PostVisibility.PUBLIC);
        expect(result.platform).toBe(CredentialPlatform.YOUTUBE);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toBe('https://www.youtube.com/post/UgkxPost123');
        expect(youtubeService.publishImagePost).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          'youtube-channel-123',
          [
            'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          ],
          mockImagePost.description,
          mockCredential.id,
        );
        expect(youtubeService.uploadVideo).not.toHaveBeenCalled();
      });

      it('should publish a multi-image carousel in slide order', async () => {
        const slideIds = [
          testId('ingredient', 10),
          testId('ingredient', 11),
          testId('ingredient', 12),
        ];
        const carouselPost = {
          ...mockImagePost,
          ingredients: slideIds.map((id) => ({
            id,
            mediaUrl: `https://authorized.test/ingredients/images/${id}?signature=fixture`,
          })),
        } as unknown as PostEntity;
        const context = createPublishContext(carouselPost, PUBLIC_SETTINGS);
        youtubeService.publishImagePost.mockResolvedValue('UgkxCarousel456');

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe('UgkxCarousel456');
        expect(result.url).toBe('https://www.youtube.com/post/UgkxCarousel456');
        expect(youtubeService.publishImagePost).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          'youtube-channel-123',
          slideIds.map(
            (id) =>
              `https://authorized.test/ingredients/images/${id}?signature=fixture`,
          ),
          carouselPost.description,
          mockCredential.id,
        );
      });

      it('should reject an 11-image carousel before calling YouTube', async () => {
        const slideIds = Array.from({ length: 11 }, (_, idx) =>
          testId('ingredient', 20 + idx),
        );
        const oversizedCarousel = {
          ...mockImagePost,
          ingredients: slideIds.map((id) => ({
            id,
            mediaUrl: `https://authorized.test/ingredients/images/${id}?signature=fixture`,
          })),
        } as unknown as PostEntity;

        const result = await service.publish(
          createPublishContext(oversizedCarousel, PUBLIC_SETTINGS),
        );

        expect(result.success).toBe(false);
        expect(result.errorCode).toBe('carousel_image_count');
        expect(result.error).toBe('YouTube carousels take 2-10 images');
        expect(youtubeService.publishImagePost).not.toHaveBeenCalled();
      });

      it('should fail when channel externalId is missing for an image post', async () => {
        const context = {
          ...createPublishContext(mockImagePost, PUBLIC_SETTINGS),
          credential: {
            ...mockCredential,
            externalId: '',
          } as unknown as CredentialDocument,
        };

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe(
          'YouTube channel ID is required to publish image posts',
        );
        expect(youtubeService.publishImagePost).not.toHaveBeenCalled();
      });
    });

    describe('video posts', () => {
      it('should publish a video successfully', async () => {
        const context = createPublishContext(mockVideoPost);
        const mockVideoId = 'dQw4w9WgXcQ';

        youtubeService.uploadVideo.mockResolvedValue(mockVideoId);

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockVideoId);
        expect(result.platform).toBe(CredentialPlatform.YOUTUBE);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toBe(
          `https://www.youtube.com/watch?v=${mockVideoId}`,
        );
        expect(youtubeService.uploadVideo).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          mockIngredientId.toString(),
          mockVideoPost,
          {},
          mockCredential.id,
        );
      });

      it.each([
        ['public', undefined, 'public'],
        ['public', 'private', 'private'],
        ['public', 'unlisted', 'unlisted'],
        ['private', 'public', 'private'],
        [null, 'private', 'private'],
      ])(
        'reports the audience YouTube applied for post %s and channel privacy %s',
        async (postVisibility, privacyStatus, expected) => {
          const context = createPublishContext(
            { ...mockVideoPost, visibility: postVisibility } as PostEntity,
            privacyStatus ? ({ privacyStatus } as ChannelTargetSettings) : {},
          );
          youtubeService.uploadVideo.mockResolvedValue('dQw4w9WgXcQ');

          const result = await service.publish(context);

          expect(result.visibility).toBe(expected);
        },
      );

      it('should fail when scheduled date is missing', async () => {
        const context = createPublishContext(mockVideoPostNoSchedule);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('YouTube requires a scheduled date');
      });
    });

    describe('error handling', () => {
      it('should return failed result when externalId is null', async () => {
        const context = createPublishContext(mockVideoPost);

        youtubeService.uploadVideo.mockResolvedValue(null as unknown as string);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to get external ID');
      });

      it('should throw error when YouTube API fails', async () => {
        const context = createPublishContext(mockVideoPost);
        const error = new Error('YouTube API error');

        youtubeService.uploadVideo.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toThrow(
          'YouTube API error',
        );
        expect(logger.error).toHaveBeenCalled();
      });
    });
  });

  describe('buildPostUrl', () => {
    it('should build correct YouTube URL', () => {
      const externalId = 'dQw4w9WgXcQ';

      const result = service.buildPostUrl(externalId, mockCredential);

      expect(result).toBe(`https://www.youtube.com/watch?v=${externalId}`);
    });
  });

  describe('publishThreadChildren', () => {
    const mockParentExternalId = 'youtube-video-parent123';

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
        category: PostCategory.VIDEO,
        description: '<p>Video child - should be ignored</p>',
        ingredients: [
          {
            id: mockIngredientId,
            mediaUrl:
              'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
          },
        ],
        order: 3,
      },
    ];

    it('should post every child as a comment', async () => {
      const context = createPublishContext(mockVideoPost);

      youtubeService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mockChildren,
        mockParentExternalId,
      );

      expect(youtubeService.postComment).toHaveBeenCalledTimes(3);
      expect(postsService.patch).toHaveBeenCalledTimes(3);
    });

    it('should publish the text and drop media this channel refuses', async () => {
      const context = createPublishContext(mockVideoPost);
      const mediaChildren = [
        {
          id: testId('child', 4),
          category: PostCategory.VIDEO,
          description: '<p>Video</p>',
          ingredients: [
            {
              id: mockIngredientId,
              mediaUrl:
                'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
            },
          ],
          order: 1,
        },
      ];

      youtubeService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mediaChildren,
        mockParentExternalId,
      );

      expect(youtubeService.postComment).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        mockParentExternalId,
        'Video',
        expect.anything(),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('comment media dropped by channel'),
        expect.any(Object),
      );
    });

    it('should sort children by order before posting', async () => {
      const context = createPublishContext(mockVideoPost);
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

      youtubeService.postComment.mockResolvedValue({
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
      const context = createPublishContext(mockVideoPost);
      const singleChild = [mockChildren[0]];

      youtubeService.postComment.mockResolvedValue({ commentId: '' });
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
      const context = createPublishContext(mockVideoPost);
      const textChildren = mockChildren.filter(
        (c) => c.category === PostCategory.TEXT,
      );

      youtubeService.postComment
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
      const context = createPublishContext(mockVideoPost);
      const singleChild = [mockChildren[0]];

      youtubeService.postComment.mockResolvedValue({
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
      const context = createPublishContext(mockVideoPost);
      const singleChild = [mockChildren[0]];

      youtubeService.postComment.mockResolvedValue({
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

  describe('logging', () => {
    it('should log publish attempt', async () => {
      const context = createPublishContext(mockVideoPost);

      youtubeService.uploadVideo.mockResolvedValue('video-123');

      await service.publish(context);

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('publishing to'),
        expect.objectContaining({
          category: mockVideoPost.category,
          postId: context.postId,
        }),
      );
    });

    it('should log successful video upload', async () => {
      const context = createPublishContext(mockVideoPost);
      const videoId = 'video-123';

      youtubeService.uploadVideo.mockResolvedValue(videoId);

      await service.publish(context);

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining(`YouTube video uploaded with ID: ${videoId}`),
      );
    });

    it('should log error on publish failure', async () => {
      const context = createPublishContext(mockVideoPost);
      const error = new Error('API failure');

      youtubeService.uploadVideo.mockRejectedValue(error);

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

  describe('typed publish errors', () => {
    const providerFailure = (status: number, headers = {}): Error =>
      Object.assign(new Error(`status ${status}`), {
        response: { data: {}, headers, status },
      });

    async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
      return run().then(
        () => undefined,
        (error: unknown) => error,
      );
    }

    it('throws a rate_limited error that carries the provider wait', async () => {
      youtubeService.uploadVideo.mockRejectedValue(
        providerFailure(429, { 'retry-after': '30' }),
      );

      const error = await failureOf(() =>
        service.publish(createPublishContext(mockVideoPost)),
      );

      expect(readPublishErrorKind(error)).toBe(PublishErrorKind.RATE_LIMITED);
      expect((error as PublishError).retryAfterMs).toBe(30_000);
    });

    it('throws outcome_unknown for a 5xx that may hide an accepted publish', async () => {
      youtubeService.uploadVideo.mockRejectedValue(providerFailure(503));

      const error = await failureOf(() =>
        service.publish(createPublishContext(mockVideoPost)),
      );

      expect(readPublishErrorKind(error)).toBe(
        PublishErrorKind.OUTCOME_UNKNOWN,
      );
    });

    it('throws token_must_refresh for a 401', async () => {
      youtubeService.uploadVideo.mockRejectedValue(providerFailure(401));

      const error = await failureOf(() =>
        service.publish(createPublishContext(mockVideoPost)),
      );

      expect(readPublishErrorKind(error)).toBe(
        PublishErrorKind.TOKEN_MUST_REFRESH,
      );
    });

    it('still rethrows a plain error from our own code unchanged', async () => {
      const plain = new Error('boom');
      youtubeService.uploadVideo.mockRejectedValue(plain);

      await expect(
        service.publish(createPublishContext(mockVideoPost)),
      ).rejects.toBe(plain);
    });
  });

  describe('verifyPublished', () => {
    const startedAt = new Date('2026-10-03T10:00:00Z');
    const landed = {
      createdAt: new Date('2026-10-03T10:00:03Z'),
      hasMedia: true,
      id: 'yt-video-1',
      isReply: false,
      mediaCount: 1,
      mediaKind: 'video' as const,
      status: 'processed',
      text: 'Test video post',
      title: 'Video Title',
      visibility: 'private',
    };

    beforeEach(() =>
      vi.useFakeTimers({ now: new Date('2026-10-03T12:00:00Z') }),
    );
    afterEach(() => vi.useRealTimers());

    function listing(...items: (typeof landed)[]) {
      youtubeService.listPublishVerificationPage.mockResolvedValue({
        items,
        nextCursor: null,
      });
    }

    it('settles an uncertain upload as published with its watch URL', async () => {
      listing(landed);

      const result = await service.verifyPublished(
        createPublishContext(mockVideoPost),
        startedAt,
      );

      expect(result).toMatchObject({
        executionState: TargetExecutionState.PUBLISHED,
        externalId: 'yt-video-1',
        url: 'https://www.youtube.com/watch?v=yt-video-1',
      });
      expect(youtubeService.listPublishVerificationPage).toHaveBeenCalledWith(
        mockOrganizationId.toString(),
        mockBrandId.toString(),
        mockCredentialId,
        'youtube-channel-123',
        startedAt,
        undefined,
      );
    });

    it('settles a video whose media has no signed URL', async () => {
      listing(landed);

      expect(
        await service.verifyPublished(
          createPublishContext({
            ...mockVideoPost,
            ingredients: [mockIngredientId],
          } as unknown as PostEntity),
          startedAt,
        ),
      ).toMatchObject({ externalId: 'yt-video-1' });
    });

    it('counts a video still processing as landed', async () => {
      listing({ ...landed, status: 'uploaded' });

      expect(
        await service.verifyPublished(
          createPublishContext(mockVideoPost),
          startedAt,
        ),
      ).toMatchObject({ externalId: 'yt-video-1' });
    });

    it('matches the default title of a video without a label', async () => {
      listing({ ...landed, title: 'Genfeed.ai Video' });

      expect(
        await service.verifyPublished(
          createPublishContext({
            ...mockVideoPost,
            label: undefined,
          } as unknown as PostEntity),
          startedAt,
        ),
      ).toMatchObject({ externalId: 'yt-video-1' });
    });

    it('stays unknown when another video was uploaded under a different title', async () => {
      listing({ ...landed, title: 'A different video' });

      await expect(
        service.verifyPublished(createPublishContext(mockVideoPost), startedAt),
      ).rejects.toThrow('another caption');
    });

    it('reports a missing upload so the next attempt can publish', async () => {
      listing();

      expect(
        await service.verifyPublished(
          createPublishContext(mockVideoPost),
          startedAt,
        ),
      ).toBeNull();
    });

    it.each(['failed', 'rejected', 'deleted'])(
      'stays unknown when YouTube reports the upload as %s',
      async (status) => {
        listing({ ...landed, status });
        await expect(
          service.verifyPublished(
            createPublishContext(mockVideoPost),
            startedAt,
          ),
        ).rejects.toThrow('did not land');
      },
    );

    it('stays unknown for an image post', async () => {
      await expect(
        service.verifyPublished(createPublishContext(mockImagePost), startedAt),
      ).rejects.toThrow('exact video proof');
      expect(youtubeService.listPublishVerificationPage).not.toHaveBeenCalled();
    });

    it('stays unknown when the provider lookup fails', async () => {
      youtubeService.listPublishVerificationPage.mockRejectedValue(
        new Error('quota exceeded'),
      );

      await expect(
        service.verifyPublished(createPublishContext(mockVideoPost), startedAt),
      ).rejects.toThrow('quota exceeded');
    });
  });
});
