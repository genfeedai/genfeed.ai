import { Platform } from '@genfeedai/contracts';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import { Post } from '@genfeedai/models/content/post.model';
import { PostSerializer } from '@genfeedai/serializers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/pricing', () => ({
  AVATAR_CREDIT_COSTS: {},
  CREDIT_VALUE_DOLLARS: 0.01,
  PAYG_CREDIT_PACKS: [],
  PLAN_COPY: {},
  PLAN_LABELS: {},
  TIER_INCLUDED_MONTHLY_CREDITS: {},
  VIDEO_CREDIT_COSTS: {},
  VOICE_CREDIT_COSTS: {},
  WEBSITE_CREDIT_PACKS: [],
  applyMargin: (value: number) => value,
  creditPackPrice: () => 0,
  creditPackTotalCredits: () => 0,
  formatOutputs: () => '',
  formatPlanIncludedCredits: () => '',
  formatPlanMonthlyPrice: () => '',
  formatPlanPriceLabel: () => '',
  formatPrice: () => '',
  getEnterprisePlan: () => null,
  getPlanByLabel: () => null,
  getPlanByTier: () => null,
  getPlanLabel: () => '',
  getScalePlan: () => null,
  websitePlans: [],
}));

// Mock EnvironmentService
vi.mock('@services/core/environment.service', () => ({
  EnvironmentService: {
    apiEndpoint: 'https://api.genfeed.ai',
  },
}));

// Mock BaseService
const mockInstance = {
  delete: vi.fn(),
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
};

vi.mock('@services/core/base.service', () => {
  class MockBaseService {
    public endpoint: string;
    public token: string;
    public ModelClass: typeof Post;
    public Serializer: typeof PostSerializer;
    public instance = mockInstance;

    constructor(
      endpoint: string,
      token: string,
      ModelClass: typeof Post,
      Serializer: typeof PostSerializer,
    ) {
      this.endpoint = endpoint;
      this.token = token;
      this.ModelClass = ModelClass;
      this.Serializer = Serializer;
    }

    static getInstance(token: string): MockBaseService {
      return new MockBaseService(
        API_ENDPOINTS.POSTS,
        token,
        Post,
        PostSerializer,
      );
    }

    static getDataServiceInstance(
      ServiceClass: new (token: string) => unknown,
      token: string,
    ) {
      return new ServiceClass(token);
    }

    protected async mapOne(data: unknown): Promise<Post> {
      const payload = data as { data?: unknown };
      return new Post((payload.data ?? data) as Partial<Post>);
    }

    protected async mapMany(data: unknown): Promise<Post[]> {
      const payload = data as { data?: unknown };
      const items = payload.data ?? data;
      return Array.isArray(items)
        ? items.map((item) => new Post(item as Partial<Post>))
        : [];
    }
  }

  return {
    BaseService: MockBaseService,
    JsonApiResponseDocument: {},
  };
});

import { PostsService } from '@services/content/posts.service';

describe('PostsService', () => {
  const mockToken = 'test-token';
  let service: PostsService;

  const mockPostData = {
    data: {
      attributes: {
        status: 'draft',
        text: 'Test post content',
      },
      id: 'post-123',
      type: 'post',
    },
  };

  const mockPostsData = {
    data: [
      { id: 'post-1', text: 'Post 1' },
      { id: 'post-2', text: 'Post 2' },
    ],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = new PostsService(mockToken);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('constructor', () => {
    it('should initialize with correct endpoint', () => {
      expect((service as unknown as { endpoint: string }).endpoint).toBe(
        API_ENDPOINTS.POSTS,
      );
    });

    it('should initialize with provided token', () => {
      expect((service as unknown as { token: string }).token).toBe(mockToken);
    });
  });

  describe('getInstance', () => {
    it('should return PostsService instance', () => {
      const instance = PostsService.getInstance(mockToken);

      expect(instance).toBeDefined();
    });
  });

  it('requests draft text with a structured brand and no credential', async () => {
    const input = {
      brandId: 'brand-selected',
      platform: Platform.TWITTER,
      prompt: 'Launch',
      requestKey: '5b0f6c1e-7d3a-4c1e-9b0a-2f6d8a1c3e4f',
    };
    mockInstance.post.mockResolvedValueOnce({
      data: { description: 'A tweet' },
    });
    await expect(service.generateDraftText(input)).resolves.toEqual({
      description: 'A tweet',
    });
    expect(mockInstance.post).toHaveBeenCalledWith(
      '/draft-generations',
      input,
      { timeout: 120000 },
    );
  });

  describe('enhance', () => {
    it('should enhance post with prompt only', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.enhance('post-123', 'Make it better');

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/enhancements', {
        prompt: 'Make it better',
        tone: undefined,
      });
      expect(result).toBeInstanceOf(Post);
    });

    it('should enhance post with prompt and tone', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.enhance(
        'post-123',
        'Improve this',
        'professional',
      );
      expect(result).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/enhancements', {
        prompt: 'Improve this',
        tone: 'professional',
      });
    });

    it('should support all tone options', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const tones = [
        'professional',
        'casual',
        'viral',
        'educational',
        'humorous',
      ] as const;

      for (const tone of tones) {
        await service.enhance('post-123', 'Test', tone);

        expect(mockInstance.post).toHaveBeenCalledWith(
          '/post-123/enhancements',
          {
            prompt: 'Test',
            tone,
          },
        );
      }
    });
  });

  describe('scoreSeo', () => {
    it('should score post SEO with an optional target keyword', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.scoreSeo('post-123', {
        targetKeyword: 'workflow automation',
      });

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/seo-scores', {
        targetKeyword: 'workflow automation',
      });
      expect(result).toBeInstanceOf(Post);
    });
  });

  describe('generateTweets', () => {
    it('should generate tweets with required params', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 5,
        credentialId: 'cred-123',
        topic: 'AI technology',
      };

      const result = await service.generateTweets(data);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'post' },
      );
      expect(Array.isArray(result)).toBe(true);
    });

    it('should generate tweets with tone', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 3,
        credentialId: 'cred-123',
        tone: 'viral' as const,
        topic: 'Tech news',
      };

      const result = await service.generateTweets(data);
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'post' },
      );
    });

    it('should forward remix lineage metadata when provided', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 1,
        credentialId: 'cred-123',
        sourceReferenceIds: [testId('sourceReference')],
        sourceUrl: 'https://x.com/example/status/1',
        topic: 'Tech news',
        trendId: testId('trend'),
      };

      const result = await service.generateTweets(data);
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'post' },
      );
    });
  });

  describe('generateThread', () => {
    it('should generate thread with required params', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 5,
        credentialId: 'cred-123',
        topic: 'AI developments',
      };

      const result = await service.generateThread(data);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'thread' },
      );
      expect(Array.isArray(result)).toBe(true);
    });

    it('should generate thread with tone', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 7,
        credentialId: 'cred-123',
        tone: 'educational' as const,
        topic: 'Startup tips',
      };

      const result = await service.generateThread(data);
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'thread' },
      );
    });

    it('should forward remix lineage metadata for thread generation', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const data = {
        count: 5,
        credentialId: 'cred-123',
        sourceReferenceIds: [testId('sourceReference')],
        sourceUrl: 'https://x.com/example/status/1',
        topic: 'Startup tips',
        trendId: testId('trend'),
      };

      const result = await service.generateThread(data);
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/account-generations',
        { ...data, format: 'thread' },
      );
    });
  });

  describe('expandToThread', () => {
    it('should expand post to thread with count 2', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const result = await service.expandToThread('post-123', 2);

      expect(mockInstance.post).toHaveBeenCalledWith(
        '/post-123/thread-expansions',
        {
          count: 2,
          tone: undefined,
        },
      );
      expect(Array.isArray(result)).toBe(true);
    });

    it('should expand post to thread with count 3', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const result = await service.expandToThread('post-123', 3, 'casual');
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        '/post-123/thread-expansions',
        {
          count: 3,
          tone: 'casual',
        },
      );
    });

    it('should expand post to thread with count 5', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostsData });

      const result = await service.expandToThread('post-123', 5, 'humorous');
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith(
        '/post-123/thread-expansions',
        {
          count: 5,
          tone: 'humorous',
        },
      );
    });
  });

  describe('batchScheduleTweets', () => {
    it('should batch schedule tweets', async () => {
      mockInstance.patch.mockResolvedValue({ data: mockPostsData });

      const data = {
        credentialId: 'cred-123',
        items: [
          {
            postId: 'post-1',
            scheduledDate: '2024-12-25T10:00:00Z',
            text: 'Tweet 1',
          },
          {
            postId: 'post-2',
            scheduledDate: '2024-12-25T14:00:00Z',
            text: 'Tweet 2',
          },
        ],
      };

      const result = await service.batchScheduleTweets(data);

      expect(mockInstance.patch).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/batch',
        data,
      );
      expect(Array.isArray(result)).toBe(true);
    });

    it('should batch schedule with optional params', async () => {
      mockInstance.patch.mockResolvedValue({ data: mockPostsData });

      const data = {
        credentialId: 'cred-123',
        items: [
          {
            ingredientId: 'ingredient-123',
            postId: 'post-1',
            scheduledDate: '2024-12-25T10:00:00Z',
            text: 'Tweet with media',
            timezone: 'America/New_York',
          },
        ],
      };

      const result = await service.batchScheduleTweets(data);
      expect(result[0]).toBeInstanceOf(Post);

      expect(mockInstance.patch).toHaveBeenCalledWith(
        'https://api.genfeed.ai/posts/batch',
        data,
      );
    });
  });

  describe('createRemix', () => {
    it('should create remix with description only', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.createRemix('post-123', 'Make it shorter');

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/remixes', {
        description: 'Make it shorter',
        label: undefined,
      });
      expect(result).toBeInstanceOf(Post);
    });

    it('should create remix with description and label', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.createRemix(
        'post-123',
        'Add emojis',
        'Emoji Version',
      );
      expect(result).toBeInstanceOf(Post);

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/remixes', {
        description: 'Add emojis',
        label: 'Emoji Version',
      });
    });
  });

  describe('translate', () => {
    it('returns the drafts with the languages that failed', async () => {
      mockInstance.post.mockResolvedValue({
        data: {
          data: [{ id: 'post-fr', language: 'fr' }],
          meta: { creditCost: 1, failedLanguages: ['de'] },
        },
      });

      const result = await service.translate('post-1', {
        languages: ['fr', 'de'],
      });

      expect(mockInstance.post).toHaveBeenCalledWith('/post-1/translations', {
        languages: ['fr', 'de'],
      });
      expect(result.drafts.map((draft) => draft.id)).toEqual(['post-fr']);
      expect(result.creditCost).toBe(1);
      expect(result.failedLanguages).toEqual(['de']);
    });
  });

  describe('generateSourceVariations', () => {
    it('posts the source/count contract and returns grouped response metadata', async () => {
      mockInstance.post.mockResolvedValue({
        data: {
          data: [{ description: 'Variation one', id: 'post-1' }],
          meta: {
            actualCount: 1,
            creditCost: 1,
            groupId: 'group-1',
            requestedCount: 3,
            reviewTurboRunId: 'batch-1',
            sourceKind: 'owned-post',
            voiceMode: 'brand-voice',
            voiceModeLabel: 'Brand voice',
          },
        },
      });

      const result = await service.generateSourceVariations({
        count: 3,
        platform: Platform.TWITTER,
        postId: 'source-post-1',
      });

      expect(mockInstance.post).toHaveBeenCalledWith('/source-variations', {
        count: 3,
        platform: 'twitter',
        postId: 'source-post-1',
      });
      expect(result.posts).toHaveLength(1);
      expect(result.meta).toMatchObject({
        actualCount: 1,
        reviewTurboRunId: 'batch-1',
      });
    });
  });

  describe('retryAccountGeneration', () => {
    it('retries the failed placeholder under the supplied request key', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.retryAccountGeneration(
        'post-123',
        '7b1f6a3e-2c54-4d0e-9a8b-3f1c2d4e5a60',
      );

      expect(mockInstance.post).toHaveBeenCalledWith(
        '/post-123/generation-retries',
        { requestKey: '7b1f6a3e-2c54-4d0e-9a8b-3f1c2d4e5a60' },
      );
      expect(result).toBeInstanceOf(Post);
    });
  });

  describe('retry', () => {
    it('should queue a failed post for retry and map the response', async () => {
      mockInstance.post.mockResolvedValue({ data: mockPostData });

      const result = await service.retry('post-123');

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/retry');
      expect(result).toBeInstanceOf(Post);
    });
  });

  describe('remove', () => {
    it('deletes through the deletions route and returns the read-back result', async () => {
      const removal = {
        deletedOnPlatform: false,
        draftUrl: null,
        media: { deleted: ['asset-1'], kept: [] },
        platform: 'instagram',
        platformDeletion: 'not-requested',
        postId: 'post-123',
        previousStatus: 'public',
        publishedUrl: 'https://example.com/p/1',
        verified: { mediaGone: true, postGone: true },
      };
      mockInstance.post.mockResolvedValue({ data: removal });

      const result = await service.remove('post-123', {
        deleteOnPlatform: true,
        includeMedia: true,
      });

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/deletions', {
        deleteOnPlatform: true,
        includeMedia: true,
      });
      expect(result).toEqual(removal);
    });

    it('keeps the media unless asked to delete it', async () => {
      mockInstance.post.mockResolvedValue({ data: {} });

      await service.remove('post-123');

      expect(mockInstance.post).toHaveBeenCalledWith('/post-123/deletions', {
        deleteOnPlatform: false,
        includeMedia: false,
      });
    });
  });
  describe('editOnPlatform', () => {
    it('sends the new text to the platform edit route', async () => {
      const edited = {
        description: 'New text',
        draftUrl: null,
        editedOnPlatform: true,
        label: null,
        platform: 'mastodon',
        postId: 'post-123',
        publishedUrl: 'https://mastodon.example/@a/1',
      };
      mockInstance.post.mockResolvedValue({ data: edited });

      const result = await service.editOnPlatform('post-123', {
        description: 'New text',
      });

      expect(mockInstance.post).toHaveBeenCalledWith(
        '/post-123/platform-edits',
        { description: 'New text' },
      );
      expect(result).toEqual(edited);
    });
  });
});
