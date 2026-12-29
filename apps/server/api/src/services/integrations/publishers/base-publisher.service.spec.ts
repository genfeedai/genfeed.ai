/**
 * @fileoverview Tests for BasePublisherService
 * @description Tests covering validatePost(), extractMediaInfo(), createFailedResult(),
 *              createSuccessResult(), sanitizeDescription() via a concrete mock subclass.
 */

import type { ServerLogger } from '@api/server.dependencies';
import type {
  MediaInfo,
  PublishContext,
  PublisherPostInput,
  PublishResult,
  ThreadChild,
} from '@api/services/integrations/publishers/interfaces/publisher.interface';
import {
  CredentialPlatform,
  PostCategory,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { Mocked } from 'vitest';
import {
  BasePublisherService,
  type ThreadChildCommentMedia,
} from './base-publisher.service';

type TestCommentResult = { commentId?: string | null } | null | undefined;

type TestThreadChildUpdate = {
  externalId?: string;
  publicationDate?: Date;
  targetExecutionState?: TargetExecutionState;
};

class TestPublisher extends BasePublisherService {
  readonly platform: CredentialPlatform = CredentialPlatform.TWITTER;
  readonly supportsTextOnly: boolean = true;
  readonly supportsImages: boolean = true;
  readonly supportsVideos: boolean = true;
  readonly supportsCarousel: boolean = true;
  readonly supportsThreads: boolean = false;

  async publish(_ctx: PublishContext): Promise<PublishResult> {
    return this.createSuccessResult(
      'ext-123',
      this.platform,
      'https://x.com/post/123',
    );
  }

  buildPostUrl(externalId: string): string {
    return `https://x.com/post/${externalId}`;
  }

  // Expose protected methods for testing
  public testExtractMediaInfo(post: PublisherPostInput): MediaInfo {
    return this.extractMediaInfo(post);
  }

  public testCreateFailedResult(
    platform: CredentialPlatform,
    error?: string,
    errorCode?: string,
  ): PublishResult {
    return this.createFailedResult(platform, error, errorCode);
  }

  public testCreateSuccessResult(
    externalId: string,
    platform: CredentialPlatform,
    url: string,
    shortcode?: string,
  ): PublishResult {
    return this.createSuccessResult(externalId, platform, url, shortcode);
  }

  public testSanitizeDescription(desc: string | null | undefined): string {
    return this.sanitizeDescription(desc);
  }

  public testPublishChildrenAsComments(
    context: PublishContext,
    children: ThreadChild[],
    publishComment: (
      text: string,
      media?: ThreadChildCommentMedia,
    ) => Promise<TestCommentResult>,
    updateChild: (
      childId: string,
      update: TestThreadChildUpdate,
    ) => Promise<unknown>,
  ): Promise<void> {
    return this.publishChildrenAsComments({
      children,
      context,
      logPrefix: 'TestPublisher publishThreadChildren',
      parentExternalId: 'parent-1',
      publishComment,
      updateChild,
    });
  }
}

/** Instagram comments are text-only, so media must be dropped, not sent. */
class TextOnlyCommentPublisher extends TestPublisher {
  readonly platform: CredentialPlatform = CredentialPlatform.INSTAGRAM;
}

// Test fixtures

const mockPostId = testId('post');
const mockIngredientId1 = testId('ingredient');
const mockIngredientId2 = testId('ingredient', 2);

function makePost(
  overrides: Partial<PublisherPostInput> = {},
): PublisherPostInput {
  return {
    category: PostCategory.TEXT,
    description: 'Hello world',
    id: mockPostId,
    ingredients: [],
    label: 'Test post',
    scheduledDate: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeContext(post: PublisherPostInput): PublishContext {
  return {
    settings: {},
    brandId: 'brand-1',
    credential: {} as never,
    organization: {} as never,
    organizationId: 'org-1',
    post,
    postId: mockPostId.toString(),
  };
}

// Tests

describe('BasePublisherService', () => {
  let publisher: TestPublisher;
  let mockLogger: Mocked<ServerLogger>;
  let mockConfig: {
    ingredientsEndpoint: string;
    isAuthorizedMediaDeliveryEnabled: boolean;
  };

  beforeEach(() => {
    mockLogger = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as Mocked<ServerLogger>;

    mockConfig = {
      isAuthorizedMediaDeliveryEnabled: true,
      ingredientsEndpoint: 'https://cdn.example.com',
    };

    publisher = new TestPublisher(mockConfig, mockLogger);
  });

  it('should be defined', () => {
    expect(publisher).toBeDefined();
  });

  // extractMediaInfo()

  describe('extractMediaInfo()', () => {
    it('should return hasIngredients=false for a post with no ingredients', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({ ingredients: [] }),
      );
      expect(media.hasIngredients).toBe(false);
      expect(media.ingredientIds).toHaveLength(0);
    });

    it('should return hasIngredients=true for a post with ingredients', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({
          ingredients: [
            {
              id: mockIngredientId1,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ] as never,
        }),
      );
      expect(media.hasIngredients).toBe(true);
      expect(media.ingredientIds).toHaveLength(1);
    });

    it('should set isCarousel=true when more than one ingredient', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({
          ingredients: [
            {
              id: mockIngredientId1,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
            {
              id: mockIngredientId2,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ] as never,
        }),
      );
      expect(media.isCarousel).toBe(true);
    });

    it('should set isCarousel=false when one ingredient', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({
          ingredients: [
            {
              id: mockIngredientId1,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ] as never,
        }),
      );
      expect(media.isCarousel).toBe(false);
    });

    it('uses the issued image media URL', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({
          category: PostCategory.IMAGE,
          ingredients: [
            {
              id: mockIngredientId1,
              mediaUrl:
                'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
            },
          ] as never,
        }),
      );
      expect(media.mediaUrls[0]).toBe(
        'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      );
      expect(media.mediaUrls[0]).toContain('/images/');
    });

    it('uses the issued video media URL', () => {
      const media = publisher.testExtractMediaInfo(
        makePost({
          category: PostCategory.VIDEO,
          ingredients: [
            {
              id: mockIngredientId1,
              mediaUrl:
                'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
            },
          ] as never,
        }),
      );
      expect(media.mediaUrls[0]).toContain('/videos/');
    });
  });

  it('refuses ID-only ingredients instead of constructing a CDN URL', () => {
    expect(() =>
      publisher.testExtractMediaInfo(
        makePost({ ingredients: ['ingredient-1'] }),
      ),
    ).toThrow('no authorized execution URL');
  });

  it('preserves the legacy path only until authorized delivery is activated', () => {
    mockConfig.isAuthorizedMediaDeliveryEnabled = false;
    expect(
      publisher.testExtractMediaInfo(
        makePost({ ingredients: ['ingredient-1'] }),
      ).mediaUrls,
    ).toEqual(['https://cdn.example.com/images/ingredient-1']);
  });

  // validatePost()

  describe('document posts', () => {
    const documentPost = () =>
      makePost({
        category: PostCategory.POST,
        ingredients: [
          {
            category: 'DOCUMENT',
            id: mockIngredientId1,
            mediaUrl:
              'https://authorized.test/ingredients/documents/random-storage-key?signature=fixture',
          },
        ] as never,
      });

    it('marks a PDF ingredient as a document post, not an image or video', () => {
      const media = publisher.testExtractMediaInfo(documentPost());
      expect(media.isDocumentPost).toBe(true);
      expect(media.isImagePost).toBe(false);
    });

    it('reads the document folder when authorized delivery is off', () => {
      const off = new TestPublisher(
        { ...mockConfig, isAuthorizedMediaDeliveryEnabled: false },
        mockLogger,
      );
      const media = off.testExtractMediaInfo(documentPost());
      expect(media.mediaUrls[0]).toBe(
        `https://cdn.example.com/documents/${mockIngredientId1.toString()}`,
      );
    });

    it('refuses a document on a publisher that does not take one', () => {
      const post = documentPost();
      const result = publisher.validatePost(
        makeContext(post),
        publisher.testExtractMediaInfo(post),
      );
      expect(result.valid).toBe(false);
      expect(result.error).toContain('does not support document posts');
    });

    it('accepts one document and refuses a document with other media', () => {
      class DocumentPublisher extends TestPublisher {
        override readonly supportsDocuments: boolean = true;
      }
      const documents = new DocumentPublisher(mockConfig, mockLogger);
      const single = documentPost();
      expect(
        documents.validatePost(
          makeContext(single),
          documents.testExtractMediaInfo(single),
        ).valid,
      ).toBe(true);

      const mixed = makePost({
        ...single,
        ingredients: [
          ...single.ingredients,
          {
            id: mockIngredientId2,
            mediaUrl:
              'https://authorized.test/ingredients/images/key-2?signature=fixture',
          },
        ] as never,
      });
      const result = documents.validatePost(
        makeContext(mixed),
        documents.testExtractMediaInfo(mixed),
      );
      expect(result.valid).toBe(false);
      expect(result.error).toContain('one PDF');
    });
  });

  describe('validatePost()', () => {
    it('should pass validation for text-only post on text-supporting publisher', () => {
      const post = makePost({ category: PostCategory.TEXT, ingredients: [] });
      const media = publisher.testExtractMediaInfo(post);
      const result = publisher.validatePost(makeContext(post), media);
      expect(result.valid).toBe(true);
    });

    it('should fail text-only validation when publisher does not support text-only', () => {
      class NoTextPublisher extends TestPublisher {
        readonly supportsTextOnly: boolean = false;
      }
      const noText = new NoTextPublisher(mockConfig, mockLogger);
      const post = makePost({ category: PostCategory.TEXT, ingredients: [] });
      const media = noText.testExtractMediaInfo(post);
      const result = noText.validatePost(makeContext(post), media);
      expect(result.valid).toBe(false);
      expect(result.error).toBeDefined();
    });

    it('should fail image validation when publisher does not support images', () => {
      class NoImagePublisher extends TestPublisher {
        readonly supportsImages: boolean = false;
      }
      const noImage = new NoImagePublisher(mockConfig, mockLogger);
      const post = makePost({
        category: PostCategory.IMAGE,
        ingredients: [
          {
            id: mockIngredientId1,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ] as never,
      });
      const media = noImage.testExtractMediaInfo(post);
      const result = noImage.validatePost(makeContext(post), media);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('image');
    });

    it('should fail video validation when publisher does not support videos', () => {
      class NoVideoPublisher extends TestPublisher {
        readonly supportsVideos: boolean = false;
      }
      const noVideo = new NoVideoPublisher(mockConfig, mockLogger);
      const post = makePost({
        category: PostCategory.VIDEO,
        ingredients: [
          {
            id: mockIngredientId1,
            mediaUrl:
              'https://authorized.test/ingredients/videos/random-storage-key?signature=fixture',
          },
        ] as never,
      });
      const media = noVideo.testExtractMediaInfo(post);
      const result = noVideo.validatePost(makeContext(post), media);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('video');
    });

    it('should fail carousel validation when publisher does not support carousel', () => {
      class NoCarouselPublisher extends TestPublisher {
        readonly supportsCarousel: boolean = false;
      }
      const noCarousel = new NoCarouselPublisher(mockConfig, mockLogger);
      const post = makePost({
        category: PostCategory.IMAGE,
        ingredients: [
          {
            id: mockIngredientId1,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
          {
            id: mockIngredientId2,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ] as never,
      });
      const media = noCarousel.testExtractMediaInfo(post);
      const result = noCarousel.validatePost(makeContext(post), media);
      expect(result.valid).toBe(false);
      expect(result.error).toContain('carousel');
    });

    it('should pass validation for image post on fully-capable publisher', () => {
      const post = makePost({
        category: PostCategory.IMAGE,
        ingredients: [
          {
            id: mockIngredientId1,
            mediaUrl:
              'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
          },
        ] as never,
      });
      const media = publisher.testExtractMediaInfo(post);
      expect(publisher.validatePost(makeContext(post), media).valid).toBe(true);
    });
  });

  // caption length via the channel capability catalog

  describe('validateCaptionLength() via validatePost()', () => {
    // TestPublisher is TWITTER; the catalog caption limit for X is 280.
    it('should pass a caption exactly at the standard length', () => {
      const post = makePost({ description: 'a'.repeat(280) });
      const media = publisher.testExtractMediaInfo(post);
      expect(publisher.validatePost(makeContext(post), media).valid).toBe(true);
    });

    it('should pass a caption past the standard length and leave the decision to the provider', () => {
      const post = makePost({ description: 'a'.repeat(281) });
      const media = publisher.testExtractMediaInfo(post);
      expect(publisher.validatePost(makeContext(post), media).valid).toBe(true);
    });

    it('should fail a caption over the ceiling with a structured caption_too_long error', () => {
      const post = makePost({ description: 'a'.repeat(25_001) });
      const media = publisher.testExtractMediaInfo(post);
      const result = publisher.validatePost(makeContext(post), media);
      expect(result.valid).toBe(false);
      expect(result.errorCode).toBe('caption_too_long');
      expect(result.error).toContain('X (Twitter)');
      expect(result.error).toContain('25001');
      expect(result.error).toContain('25000');
    });

    it('should count X weighted length against the ceiling, matching account fan-out', () => {
      // A link weighs 23 however long it is, so this lands exactly on 25,000.
      const longLink = `https://example.com/${'p'.repeat(300)}`;
      const fits = makePost({
        description: `${'a'.repeat(24_976)} ${longLink}`,
      });
      expect(
        publisher.validatePost(
          makeContext(fits),
          publisher.testExtractMediaInfo(fits),
        ).valid,
      ).toBe(true);

      // 12,501 CJK characters weigh 25,002 on X even though they are fewer code points.
      const cjk = makePost({ description: '日'.repeat(12_501) });
      const result = publisher.validatePost(
        makeContext(cjk),
        publisher.testExtractMediaInfo(cjk),
      );
      expect(result.valid).toBe(false);
      expect(result.error).toContain('25002');
    });

    it('should count the sanitized text, not the raw HTML markup', () => {
      // Raw HTML is over 280 characters; the visible text is well under.
      const post = makePost({
        description: `<p>${'<strong>ab</strong> '.repeat(20)}</p>`,
      });
      const media = publisher.testExtractMediaInfo(post);
      expect(publisher.validatePost(makeContext(post), media).valid).toBe(true);
    });

    it('should skip the check for a platform without a catalog entry', () => {
      class NoCatalogPublisher extends TestPublisher {
        readonly platform: CredentialPlatform = CredentialPlatform.FANVUE;
      }
      const noCatalog = new NoCatalogPublisher(mockConfig, mockLogger);
      const post = makePost({ description: 'a'.repeat(10_000) });
      const media = noCatalog.testExtractMediaInfo(post);
      expect(noCatalog.validatePost(makeContext(post), media).valid).toBe(true);
    });
  });

  // createFailedResult()

  describe('createFailedResult()', () => {
    it('should return a failed PublishResult with FAILED lifecycle', () => {
      const result = publisher.testCreateFailedResult(
        CredentialPlatform.TWITTER,
        'something broke',
      );
      expect(result.success).toBe(false);
      expect(result.executionState).toBe(TargetExecutionState.FAILED);
      expect(result.platform).toBe(CredentialPlatform.TWITTER);
      expect(result.error).toBe('something broke');
    });

    it('should have null externalId on failure', () => {
      const result = publisher.testCreateFailedResult(
        CredentialPlatform.TWITTER,
      );
      expect(result.externalId).toBeNull();
    });

    it('should have empty url on failure', () => {
      const result = publisher.testCreateFailedResult(
        CredentialPlatform.TWITTER,
      );
      expect(result.url).toBe('');
    });

    it('should carry the errorCode when provided', () => {
      const result = publisher.testCreateFailedResult(
        CredentialPlatform.TWITTER,
        'caption too long',
        'caption_too_long',
      );
      expect(result.errorCode).toBe('caption_too_long');
    });
  });

  // createSuccessResult()

  describe('createSuccessResult()', () => {
    it('should return a successful PublishResult with PUBLISHED lifecycle', () => {
      const result = publisher.testCreateSuccessResult(
        'ext-456',
        CredentialPlatform.TWITTER,
        'https://x.com/post/ext-456',
      );
      expect(result.success).toBe(true);
      expect(result.executionState).toBe(TargetExecutionState.PUBLISHED);
      expect(result.externalId).toBe('ext-456');
      expect(result.url).toBe('https://x.com/post/ext-456');
    });

    it('should include externalShortcode when provided', () => {
      const result = publisher.testCreateSuccessResult(
        'ext-789',
        CredentialPlatform.INSTAGRAM,
        'https://instagram.com/p/short',
        'shortcode-abc',
      );
      expect(result.externalShortcode).toBe('shortcode-abc');
    });

    it('should have platform set correctly', () => {
      const result = publisher.testCreateSuccessResult(
        'id',
        CredentialPlatform.LINKEDIN,
        'https://linkedin.com/post/id',
      );
      expect(result.platform).toBe(CredentialPlatform.LINKEDIN);
    });
  });

  // sanitizeDescription()

  describe('sanitizeDescription()', () => {
    it('should return plain text for plain string input', () => {
      expect(publisher.testSanitizeDescription('Hello world')).toBe(
        'Hello world',
      );
    });

    it('should strip HTML tags', () => {
      const result = publisher.testSanitizeDescription(
        '<p>Hello <b>world</b></p>',
      );
      expect(result).not.toContain('<p>');
      expect(result).not.toContain('<b>');
      expect(result).toContain('Hello');
      expect(result).toContain('world');
    });

    it('should handle null input gracefully', () => {
      expect(() => publisher.testSanitizeDescription(null)).not.toThrow();
    });

    it('should handle undefined input gracefully', () => {
      expect(() => publisher.testSanitizeDescription(undefined)).not.toThrow();
    });

    it('should handle empty string', () => {
      expect(publisher.testSanitizeDescription('')).toBe('');
    });
  });

  describe('publishChildrenAsComments()', () => {
    it('orders, sanitizes, and persists every comment', async () => {
      const publishComment = vi
        .fn<
          (
            text: string,
            media?: ThreadChildCommentMedia,
          ) => Promise<TestCommentResult>
        >()
        .mockResolvedValueOnce({ commentId: 'comment-1' })
        .mockResolvedValueOnce({ commentId: 'comment-2' });
      const updateChild = vi
        .fn<
          (childId: string, update: TestThreadChildUpdate) => Promise<unknown>
        >()
        .mockResolvedValue(undefined);
      const children: ThreadChild[] = [
        {
          category: PostCategory.TEXT,
          description: '<p>Second</p>',
          id: 'child-2',
          order: 2,
        },
        {
          category: PostCategory.TEXT,
          description: '<strong>First</strong>',
          id: 'child-1',
          order: 1,
        },
      ];

      await publisher.testPublishChildrenAsComments(
        makeContext(makePost()),
        children,
        publishComment,
        updateChild,
      );

      expect(publishComment.mock.calls.map(([text]) => text)).toEqual([
        'First',
        'Second',
      ]);
      expect(updateChild).toHaveBeenNthCalledWith(1, 'child-1', {
        externalId: 'comment-1',
        publicationDate: expect.any(Date),
        targetExecutionState: TargetExecutionState.PUBLISHED,
      });
      expect(updateChild).toHaveBeenNthCalledWith(2, 'child-2', {
        externalId: 'comment-2',
        publicationDate: expect.any(Date),
        targetExecutionState: TargetExecutionState.PUBLISHED,
      });
    });

    it('attaches media the channel accepts on a comment', async () => {
      const publishComment = vi
        .fn<
          (
            text: string,
            media?: ThreadChildCommentMedia,
          ) => Promise<TestCommentResult>
        >()
        .mockResolvedValue({ commentId: 'comment-1' });

      await publisher.testPublishChildrenAsComments(
        makeContext(makePost()),
        [
          {
            category: PostCategory.IMAGE,
            description: 'With a picture',
            id: 'child-1',
            ingredients: [
              {
                id: mockIngredientId1.toString(),
                mediaUrl:
                  'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
              },
            ],
            order: 1,
          },
        ],
        publishComment,
        vi.fn().mockResolvedValue(undefined),
      );

      expect(publishComment).toHaveBeenCalledWith('With a picture', {
        kind: 'image',
        url: 'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
      });
    });

    it('publishes the text and drops media a text-only channel refuses', async () => {
      const textOnlyPublisher = new TextOnlyCommentPublisher(
        mockConfig,
        mockLogger,
      );
      const publishComment = vi
        .fn<
          (
            text: string,
            media?: ThreadChildCommentMedia,
          ) => Promise<TestCommentResult>
        >()
        .mockResolvedValue({ commentId: 'comment-1' });

      await textOnlyPublisher.testPublishChildrenAsComments(
        makeContext(makePost()),
        [
          {
            category: PostCategory.IMAGE,
            description: 'Caption only',
            id: 'child-1',
            ingredients: [
              {
                id: mockIngredientId1.toString(),
                mediaUrl:
                  'https://authorized.test/ingredients/images/random-storage-key?signature=fixture',
              },
            ],
            order: 1,
          },
        ],
        publishComment,
        vi.fn().mockResolvedValue(undefined),
      );

      expect(publishComment).toHaveBeenCalledWith('Caption only', undefined);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('comment media dropped by channel'),
        expect.objectContaining({ childPostId: 'child-1' }),
      );
    });

    it('fails a comment that would carry neither text nor media', async () => {
      const publishComment = vi
        .fn<
          (
            text: string,
            media?: ThreadChildCommentMedia,
          ) => Promise<TestCommentResult>
        >()
        .mockResolvedValue({ commentId: 'comment-1' });
      const updateChild = vi
        .fn<
          (childId: string, update: TestThreadChildUpdate) => Promise<unknown>
        >()
        .mockResolvedValue(undefined);

      await publisher.testPublishChildrenAsComments(
        makeContext(makePost()),
        [{ category: PostCategory.TEXT, description: '', id: 'child-1' }],
        publishComment,
        updateChild,
      );

      expect(publishComment).not.toHaveBeenCalled();
      expect(updateChild).toHaveBeenCalledWith('child-1', {
        targetExecutionState: TargetExecutionState.FAILED,
      });
    });

    it('marks failed comments and continues after provider errors', async () => {
      const publishComment = vi
        .fn<
          (
            text: string,
            media?: ThreadChildCommentMedia,
          ) => Promise<TestCommentResult>
        >()
        .mockRejectedValueOnce(new Error('provider failed'))
        .mockResolvedValueOnce({ commentId: null })
        .mockResolvedValueOnce({ commentId: 'comment-3' });
      const updateChild = vi
        .fn<
          (childId: string, update: TestThreadChildUpdate) => Promise<unknown>
        >()
        .mockResolvedValue(undefined);
      const children: ThreadChild[] = ['child-1', 'child-2', 'child-3'].map(
        (id, index) => ({
          category: PostCategory.TEXT,
          description: id,
          id,
          order: index,
        }),
      );

      await publisher.testPublishChildrenAsComments(
        makeContext(makePost()),
        children,
        publishComment,
        updateChild,
      );

      expect(publishComment).toHaveBeenCalledTimes(3);
      expect(updateChild).toHaveBeenNthCalledWith(1, 'child-1', {
        targetExecutionState: TargetExecutionState.FAILED,
      });
      expect(updateChild).toHaveBeenNthCalledWith(2, 'child-2', {
        targetExecutionState: TargetExecutionState.FAILED,
      });
      expect(updateChild).toHaveBeenNthCalledWith(3, 'child-3', {
        externalId: 'comment-3',
        publicationDate: expect.any(Date),
        targetExecutionState: TargetExecutionState.PUBLISHED,
      });
    });
  });
});
