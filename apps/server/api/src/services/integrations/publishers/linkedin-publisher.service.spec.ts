/**
 * @fileoverview Tests for LinkedInPublisherService
 * @description Comprehensive tests covering all public methods, error handling, and edge cases
 */

import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import type { OrganizationDocument } from '@api/collections/organizations/schemas/organization.schema';
import type { PostEntity } from '@api/collections/posts/entities/post.entity';
import type { PostDocument } from '@api/collections/posts/post.schema';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import type {
  MediaInfo,
  PublishContext,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import { LinkedInPublisherService } from '@api/services/integrations/publishers/linkedin-publisher.service';
import {
  CredentialPlatform,
  PostCategory,
  PostStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { ChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { IntegrationHttpError } from '@genfeedai/integrations';
import { testId } from '@helpers/testing/test-id.helper';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Test, TestingModule } from '@nestjs/testing';

describe('LinkedInPublisherService', () => {
  let service: LinkedInPublisherService;
  let _configService: vi.Mocked<ConfigService>;
  let logger: vi.Mocked<LoggerService>;
  let linkedInService: vi.Mocked<LinkedInService>;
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
    externalHandle: 'testuser',
    externalId: 'urn:li:person:123456',
    isDeleted: false,
    organizationId: mockOrganizationId,
    platform: CredentialPlatform.LINKEDIN,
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
    description: '<p>Test LinkedIn content</p>',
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
    organizationId: mockOrganizationId,
    status: PostStatus.DRAFT,
    userId: mockUserId,
  } as unknown as PostEntity;

  // Mock post with multiple images (published as one multi-image post)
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
        LinkedInPublisherService,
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
          provide: LinkedInService,
          useValue: {
            createTextPost: vi.fn(),
            postComment: vi.fn(),
            uploadImage: vi.fn(),
            uploadDocument: vi.fn(),
            uploadImages: vi.fn(),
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

    service = module.get<LinkedInPublisherService>(LinkedInPublisherService);
    _configService = module.get(ConfigService) as vi.Mocked<ConfigService>;
    logger = module.get(LoggerService) as vi.Mocked<LoggerService>;
    linkedInService = module.get(LinkedInService) as vi.Mocked<LinkedInService>;
    postsService = module.get(PostsService) as vi.Mocked<PostsService>;
  });

  describe('internal media provenance', () => {
    it.each([true, false])(
      'marks feed image/video and comment media as publisher inputs in authorized mode %s',
      async (enabled) => {
        Object.assign(_configService, {
          isAuthorizedMediaDeliveryEnabled: enabled,
        });
        linkedInService.uploadImage.mockResolvedValue({ id: 'image' });
        linkedInService.uploadVideo.mockResolvedValue({ id: 'video' });
        linkedInService.postComment.mockResolvedValue({ commentId: 'comment' });
        postsService.patch.mockResolvedValue({} as unknown as PostDocument);
        await service.publish(createPublishContext(mockImagePost));
        await service.publish(createPublishContext(mockVideoPost));
        await service.publishThreadChildren(
          createPublishContext(mockImagePost),
          [
            {
              id: testId('post', 90),
              category: PostCategory.IMAGE,
              description: 'Image',
              ingredients: mockImagePost.ingredients,
              order: 1,
            },
          ],
          'urn:li:share:parent',
        );
        expect(linkedInService.uploadImage.mock.calls[0]?.at(-1)).toBe(
          'publisher',
        );
        expect(linkedInService.uploadVideo.mock.calls[0]?.at(-1)).toBe(
          'publisher',
        );
        expect(linkedInService.postComment.mock.calls[0]?.at(-1)).toBe(
          'publisher',
        );
      },
    );
  });

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should have correct platform', () => {
      expect(service.platform).toBe(CredentialPlatform.LINKEDIN);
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

    it('should build LinkedIn URLs from provider catalog metadata', () => {
      expect(service.buildPostUrl('urn:li:activity:123', mockCredential)).toBe(
        'https://www.linkedin.com/feed/update/urn:li:activity:123',
      );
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

    it('should pass a caption exactly at the 3000-character LinkedIn limit', () => {
      const context = createPublishContext({
        ...mockTextPost,
        description: 'a'.repeat(3000),
      } as unknown as PostEntity);
      const result = service.validatePost(context, emptyMediaInfo);
      expect(result.valid).toBe(true);
    });

    it('should fail an over-limit caption with a structured caption_too_long error', () => {
      const context = createPublishContext({
        ...mockTextPost,
        description: 'a'.repeat(3001),
      } as unknown as PostEntity);
      const result = service.validatePost(context, emptyMediaInfo);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('caption_too_long');
      expect(result.error).toContain('LinkedIn');
      expect(result.error).toContain('3001');
      expect(result.error).toContain('3000');
    });
  });

  describe('publish', () => {
    describe('text-only posts', () => {
      it('should publish a text-only post successfully', async () => {
        const context = createPublishContext(mockTextPost);
        const mockActivityId = 'urn:li:activity:text123';

        linkedInService.createTextPost.mockResolvedValue({
          id: mockActivityId,
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockActivityId);
        expect(result.platform).toBe(CredentialPlatform.LINKEDIN);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toContain(mockActivityId);
        expect(linkedInService.createTextPost).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          expect.any(String),
          {},
          mockCredential.id,
        );
      });

      it('should forward the target settings to the LinkedIn service', async () => {
        // Visibility is decided inside `LinkedInService` so every share shape
        // resolves it identically; the publisher only has to hand it over.
        const context = createPublishContext(mockTextPost, {
          visibility: 'CONNECTIONS',
        });

        linkedInService.createTextPost.mockResolvedValue({ id: 'urn:li:1' });

        await service.publish(context);

        expect(linkedInService.createTextPost).toHaveBeenCalledWith(
          expect.any(String),
          expect.any(String),
          expect.any(String),
          { visibility: 'CONNECTIONS' },
          mockCredential.id,
        );
      });

      it.each([
        ['CONNECTIONS', 'private'],
        ['PUBLIC', undefined],
        [undefined, undefined],
      ])(
        'reports the audience for LinkedIn visibility %s',
        async (visibility, expected) => {
          const context = createPublishContext(
            mockTextPost,
            visibility ? { visibility } : {},
          );
          linkedInService.createTextPost.mockResolvedValue({ id: 'urn:li:1' });

          const result = await service.publish(context);

          expect(result.visibility).toBe(expected);
        },
      );

      it('should return failed result when text post externalId is null', async () => {
        const context = createPublishContext(mockTextPost);

        linkedInService.createTextPost.mockResolvedValue({ id: null });

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to get external ID');
      });
    });

    describe('image posts', () => {
      it('should publish a single image successfully', async () => {
        const context = createPublishContext(mockImagePost);
        const mockActivityId = 'urn:li:activity:1234567890';

        linkedInService.uploadImage.mockResolvedValue({
          id: mockActivityId,
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockActivityId);
        expect(result.platform).toBe(CredentialPlatform.LINKEDIN);
        expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
        expect(result.url).toContain(mockActivityId);
        expect(linkedInService.uploadImage).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          expect.stringContaining('/images/'),
          expect.any(String),
          {},
          mockCredential.id,
          'publisher',
        );
      });

      it('should handle HTML in description by converting to plain text', async () => {
        const postWithHtml = {
          ...mockImagePost,
          description: '<p>Hello <strong>world</strong></p>',
        };
        const context = createPublishContext(postWithHtml);

        linkedInService.uploadImage.mockResolvedValue({
          id: 'urn:li:activity:123',
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(linkedInService.uploadImage).toHaveBeenCalled();
      });
    });

    describe('video posts', () => {
      it('should publish a video successfully', async () => {
        const context = createPublishContext(mockVideoPost);
        const mockActivityId = 'urn:li:activity:video123';

        linkedInService.uploadVideo.mockResolvedValue({
          id: mockActivityId,
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe(mockActivityId);
        expect(linkedInService.uploadVideo).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          expect.stringContaining('/videos/'),
          expect.any(String),
          {},
          mockCredential.id,
          'publisher',
        );
      });
    });

    describe('carousel posts', () => {
      it('publishes several images as one post, in slide order', async () => {
        const context = createPublishContext(mockCarouselPost);
        linkedInService.uploadImages.mockResolvedValue({
          id: 'urn:li:share:carousel1',
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe('urn:li:share:carousel1');
        expect(linkedInService.uploadImages).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          [
            expect.stringContaining('/images/'),
            expect.stringContaining('/images/'),
          ],
          expect.any(String),
          {},
          mockCredential.id,
          'publisher',
        );
        expect(linkedInService.uploadImage).not.toHaveBeenCalled();
      });

      it('rejects more than 20 images', async () => {
        const images = Array.from({ length: 21 }, (_, index) => ({
          id: testId('ingredient', index + 10),
          mediaUrl: `https://authorized.test/ingredients/images/key-${index}?signature=fixture`,
        }));
        const context = createPublishContext({
          ...mockCarouselPost,
          ingredients: images,
        } as unknown as PostEntity);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toContain('at most 20 images');
        expect(linkedInService.uploadImages).not.toHaveBeenCalled();
      });

      it('rejects several videos in one post', async () => {
        const context = createPublishContext({
          ...mockCarouselPost,
          category: PostCategory.VIDEO,
        } as unknown as PostEntity);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toContain('single video');
      });
    });

    describe('document posts', () => {
      const mockDocumentPost = {
        ...mockTextPost,
        category: PostCategory.POST,
        description: '<p>The deck, as pages</p>',
        ingredients: [
          {
            category: 'DOCUMENT',
            id: mockIngredientId,
            mediaUrl:
              'https://authorized.test/ingredients/documents/random-storage-key?signature=fixture',
          },
        ],
        label: 'Launch playbook',
      } as unknown as PostEntity;

      it('publishes one PDF as a document post with the post label as title', async () => {
        const context = createPublishContext(mockDocumentPost);
        linkedInService.uploadDocument.mockResolvedValue({
          id: 'urn:li:share:document1',
        });

        const result = await service.publish(context);

        expect(result.success).toBe(true);
        expect(result.externalId).toBe('urn:li:share:document1');
        expect(linkedInService.uploadDocument).toHaveBeenCalledWith(
          mockOrganizationId.toString(),
          mockBrandId.toString(),
          {
            caption: 'The deck, as pages',
            title: 'Launch playbook',
            url: 'https://authorized.test/ingredients/documents/random-storage-key?signature=fixture',
          },
          {},
          mockCredential.id,
          'publisher',
        );
        expect(linkedInService.uploadImage).not.toHaveBeenCalled();
        expect(linkedInService.uploadVideo).not.toHaveBeenCalled();
      });

      it('rejects a PDF mixed with other media', async () => {
        const context = createPublishContext({
          ...mockDocumentPost,
          ingredients: [
            ...mockDocumentPost.ingredients,
            {
              id: testId('ingredient', 99),
              mediaUrl:
                'https://authorized.test/ingredients/images/key-99?signature=fixture',
            },
          ],
        } as unknown as PostEntity);

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toContain('one PDF');
        expect(linkedInService.uploadDocument).not.toHaveBeenCalled();
      });
    });

    describe('error handling', () => {
      it('should return failed result when externalId is null', async () => {
        const context = createPublishContext(mockImagePost);

        linkedInService.uploadImage.mockResolvedValue({
          id: null,
        });

        const result = await service.publish(context);

        expect(result.success).toBe(false);
        expect(result.error).toBe('Failed to get external ID');
        expect(result.errorKind).toBe('outcome_unknown');
      });

      it('should throw error when LinkedIn API fails', async () => {
        const context = createPublishContext(mockImagePost);
        const error = new Error('LinkedIn API error');

        linkedInService.uploadImage.mockRejectedValue(error);

        await expect(service.publish(context)).rejects.toThrow(
          'LinkedIn API error',
        );
        expect(logger.error).toHaveBeenCalled();
      });

      it('reports a 429 from LinkedIn as a rate limit', async () => {
        const context = createPublishContext(mockImagePost);
        linkedInService.uploadImage.mockRejectedValue(
          new IntegrationHttpError('Integration request failed', {
            method: 'POST',
            status: 429,
            url: 'https://api.linkedin.com/rest/posts',
          }),
        );

        await expect(service.publish(context)).rejects.toMatchObject({
          httpStatus: 429,
          kind: 'rate_limited',
          name: 'PublishError',
        });
      });

      it('reports a 504 from LinkedIn as an unknown outcome', async () => {
        const context = createPublishContext(mockImagePost);
        linkedInService.uploadImage.mockRejectedValue(
          new IntegrationHttpError('Integration request failed', {
            method: 'POST',
            status: 504,
            url: 'https://api.linkedin.com/rest/posts',
          }),
        );

        await expect(service.publish(context)).rejects.toMatchObject({
          kind: 'outcome_unknown',
        });
      });
    });
  });

  describe('buildPostUrl', () => {
    it('should build correct LinkedIn URL using activity URN', () => {
      const externalId = 'urn:li:activity:1234567890';

      const result = service.buildPostUrl(externalId, mockCredential);

      expect(result).toBe(`https://www.linkedin.com/feed/update/${externalId}`);
    });

    it('should handle any external ID format', () => {
      const externalId = 'custom-id-format';

      const result = service.buildPostUrl(externalId, mockCredential);

      expect(result).toBe(`https://www.linkedin.com/feed/update/${externalId}`);
    });
  });

  describe('publishThreadChildren', () => {
    const mockParentExternalId = 'urn:li:activity:parent123';

    const mockChildren = [
      {
        id: testId('post', 2),
        category: PostCategory.TEXT,
        description: '<p>Comment 1</p>',
        order: 1,
      },
      {
        id: testId('post', 3),
        category: PostCategory.TEXT,
        description: '<p>Comment 2</p>',
        order: 2,
      },
      {
        id: testId('post', 4),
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

      linkedInService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        mockChildren,
        mockParentExternalId,
      );

      expect(linkedInService.postComment).toHaveBeenCalledTimes(3);
      expect(postsService.patch).toHaveBeenCalledTimes(3);
    });

    it('should attach the image this channel accepts on a comment', async () => {
      const context = createPublishContext(mockImagePost);
      const imageChildren = [
        {
          id: testId('post', 5),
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

      linkedInService.postComment.mockResolvedValue({
        commentId: 'comment-123',
      });
      postsService.patch.mockResolvedValue({} as unknown as PostDocument);

      await service.publishThreadChildren(
        context,
        imageChildren,
        mockParentExternalId,
      );

      expect(linkedInService.postComment).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        mockParentExternalId,
        'Image',
        expect.anything(),
        expect.objectContaining({
          imageUrl:
            'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
        }),
        'publisher',
      );
    });

    it('should sort children by order before posting', async () => {
      const context = createPublishContext(mockImagePost);
      const unorderedChildren = [
        {
          id: testId('post', 6),
          category: PostCategory.TEXT,
          description: '<p>Second</p>',
          order: 2,
        },
        {
          id: testId('post', 7),
          category: PostCategory.TEXT,
          description: '<p>First</p>',
          order: 1,
        },
      ];

      linkedInService.postComment.mockResolvedValue({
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

      linkedInService.postComment.mockResolvedValue({ commentId: '' });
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

      linkedInService.postComment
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

    describe('when LinkedIn does not know the new post yet', () => {
      const notFound = Object.assign(
        new Error('Request failed with status code 404'),
        { response: { status: 404 } },
      );

      it('leaves the comment and the ones behind it scheduled for another try', async () => {
        const [first, second] = mockChildren;
        linkedInService.postComment.mockRejectedValue(notFound);
        postsService.patch.mockResolvedValue({} as unknown as PostDocument);

        await service.publishThreadChildren(
          createPublishContext(mockVideoPost),
          [first, second],
          mockParentExternalId,
        );

        expect(postsService.patch.mock.calls).toEqual([
          [first.id, { lastAttemptAt: expect.any(Date), retryCount: 1 }],
          [second.id, { lastAttemptAt: expect.any(Date), retryCount: 1 }],
        ]);
        expect(linkedInService.postComment).toHaveBeenCalledTimes(1);
      });

      it('fails the comment once its attempts run out', async () => {
        const child = { ...mockChildren[0], retryCount: 14 };
        linkedInService.postComment.mockRejectedValue(notFound);
        postsService.patch.mockResolvedValue({} as unknown as PostDocument);

        await service.publishThreadChildren(
          createPublishContext(mockVideoPost),
          [child],
          mockParentExternalId,
        );

        expect(postsService.patch.mock.calls).toEqual([
          [child.id, { targetExecutionState: TargetExecutionState.FAILED }],
        ]);
      });

      it('never retries a refusal that may have posted the comment', async () => {
        linkedInService.postComment.mockRejectedValue(
          Object.assign(new Error('Server error'), {
            response: { status: 500 },
          }),
        );
        postsService.patch.mockResolvedValue({} as unknown as PostDocument);

        await service.publishThreadChildren(
          createPublishContext(mockVideoPost),
          [mockChildren[0]],
          mockParentExternalId,
        );

        expect(postsService.patch.mock.calls).toEqual([
          [
            mockChildren[0].id,
            { targetExecutionState: TargetExecutionState.FAILED },
          ],
        ]);
      });
    });

    it('should update child with externalId and PUBLIC status on success', async () => {
      const context = createPublishContext(mockImagePost);
      const singleChild = [mockChildren[0]];

      linkedInService.postComment.mockResolvedValue({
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

      linkedInService.postComment.mockResolvedValue({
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
    it('should pass validation for text-only posts', () => {
      const context = createPublishContext(mockTextPost);
      const mediaInfo: MediaInfo = {
        hasIngredients: false,
        ingredientIds: [],
        isCarousel: false,
        isImagePost: false,
        mediaUrls: [],
      };

      const result = service['validatePost'](context, mediaInfo);

      expect(result.valid).toBe(true);
    });

    it('should pass validation for image carousel posts', () => {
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

      expect(result.valid).toBe(true);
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
    it('should log publish attempt', async () => {
      const context = createPublishContext(mockImagePost);

      linkedInService.uploadImage.mockResolvedValue({
        id: 'urn:li:activity:123',
      });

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

      linkedInService.uploadImage.mockRejectedValue(error);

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
