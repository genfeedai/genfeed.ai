import {
  type Platform,
  PostFormat,
  type PostRepurposeMode,
} from '@genfeedai/contracts';
import type {
  CreatePostRequest,
  UpdatePostRequest,
} from '@genfeedai/contracts/api-types';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  AccountPublishingContext,
  GenerateSourcePostVariationsInput,
  IPostTranslationResult,
  IPostVariationMeta,
  IPostVariationResult,
  LinkPreview,
  LinkPreviewResponse,
  PostDraftGenerationInput,
  PostDraftGenerationResult,
  PostPlatformEditResult,
  PostRemovalResult,
  ScoreSeoRequest,
  SocialGenerationFormat,
} from '@genfeedai/contracts/interfaces';
import { Post } from '@genfeedai/models/content/post.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import { EnvironmentService } from '@services/core/environment.service';

export type PostUpdateInput = UpdatePostRequest;

/**
 * Service for managing posts (scheduled social media content)
 *
 * Uses typed request payloads from @genfeedai/contracts/api-types for compile-time safety.
 * The `post()` method requires `CreatePostRequest` and `patch()` requires `UpdatePostRequest`.
 *
 * @example
 * ```typescript
 * const service = PostsService.getInstance(token);
 *
 * // Create with type-safe payload
 * const post = await service.post({
 *   credentialId,
 *   label: 'My Post',
 *   description: 'Content here',
 *   targetExecutionState: TargetExecutionState.DRAFT,
 *   visibility: PostVisibility.PUBLIC,
 *   ingredients: [],
 * });
 *
 * // Update with type-safe partial payload
 * await service.patch(post.id, {
 *   targetExecutionState: TargetExecutionState.SCHEDULED,
 *   scheduledDate: '2024-12-01T10:00:00Z',
 * });
 * ```
 */
export class PostsService extends BaseService<
  Post,
  CreatePostRequest,
  UpdatePostRequest
> {
  private buildGenerationPayload(data: {
    topic: string;
    count: number;
    credentialId: string;
    format?: SocialGenerationFormat;
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous';
    sourceReferenceIds?: string[];
    trendId?: string;
    sourceUrl?: string;
  }) {
    return data;
  }

  constructor(token: string) {
    super(API_ENDPOINTS.POSTS, token, Post);
  }

  public static getInstance(token: string): PostsService {
    return BaseService.getDataServiceInstance(PostsService, token);
  }

  /**
   * Enhance post content using AI
   */
  public async generateDraftText(
    data: PostDraftGenerationInput,
  ): Promise<PostDraftGenerationResult> {
    const response = await this.instance.post<PostDraftGenerationResult>(
      '/draft-generations',
      data,
      { timeout: 120_000 },
    );
    return response.data;
  }

  public async enhance(
    id: string,
    prompt: string,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
    options: { isDraft?: boolean } = {},
  ): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/enhancements`,
      { isDraft: options.isDraft, prompt, tone },
    );
    return this.mapOne(response.data);
  }

  /** The card a link shares; null when the page cannot be read. */
  public async getLinkPreview(url: string): Promise<LinkPreview | null> {
    const response = await this.instance.get<LinkPreviewResponse>(
      '/link-preview',
      { params: { url } },
    );
    return response.data.preview;
  }

  /** Proposed replies for an X post; nothing is saved until the user adds them. */
  public async draftThread(
    id: string,
    count: 2 | 3 | 4 | 5,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
  ): Promise<string[]> {
    const response = await this.instance.post<{ posts: string[] }>(
      `/${id}/thread-drafts`,
      { count, tone },
    );
    return response.data.posts;
  }

  public async quoteRecovery(
    id: string,
    signal?: AbortSignal,
  ): Promise<{ credits: number; version: string }> {
    const response = await this.instance.post<{
      credits: number;
      version: string;
    }>(`/${encodeURIComponent(id)}/recovery-quote`, {}, { signal });
    return response.data;
  }

  public async recoverDraft(
    id: string,
    quote: { credits: number; version: string },
  ): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${encodeURIComponent(id)}/recovery-drafts`,
      quote,
    );
    return this.mapOne(response.data);
  }

  public async scoreSeo(id: string, data: ScoreSeoRequest = {}): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/seo-scores`,
      data,
    );
    return this.mapOne(response.data);
  }

  /**
   * Generate account-aware social content using the selected connected account.
   */
  public async generateAccountContent(data: {
    topic: string;
    count: number;
    credentialId: string;
    format: SocialGenerationFormat;
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous';
    sourceReferenceIds?: string[];
    trendId?: string;
    sourceUrl?: string;
  }): Promise<Post[]> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `${EnvironmentService.apiEndpoint}/posts/account-generations`,
      this.buildGenerationPayload(data),
    );
    return this.mapMany(response.data);
  }

  /**
   * Generate batch of tweets using AI (saves as DRAFT posts in DB)
   */
  public async generateTweets(data: {
    topic: string;
    count: number;
    credentialId: string;
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous';
    sourceReferenceIds?: string[];
    trendId?: string;
    sourceUrl?: string;
  }): Promise<Post[]> {
    return this.generateAccountContent({ ...data, format: 'post' });
  }

  /**
   * Generate cohesive Twitter thread using AI (saves as linked DRAFT posts in DB)
   * Posts are created with parent-child relationships forming a thread
   */
  public async generateThread(data: {
    topic: string;
    count: number;
    credentialId: string;
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous';
    sourceReferenceIds?: string[];
    trendId?: string;
    sourceUrl?: string;
  }): Promise<Post[]> {
    return this.generateAccountContent({ ...data, format: 'thread' });
  }

  public async getAccountPublishingContext(
    credentialId: string,
    surface: AccountPublishingContext['surface'] = 'post',
  ): Promise<AccountPublishingContext> {
    const response = await this.instance.get<AccountPublishingContext>(
      `${EnvironmentService.apiEndpoint}/credentials/${credentialId}/publishing-context`,
      { params: { surface } },
    );
    return response.data;
  }

  /**
   * Expand an existing post into a Twitter/X thread
   */
  public async expandToThread(
    id: string,
    count: 2 | 3 | 5,
    tone?: 'professional' | 'casual' | 'viral' | 'educational' | 'humorous',
  ): Promise<Post[]> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/thread-expansions`,
      {
        count,
        tone,
      },
    );
    return this.mapMany(response.data);
  }

  /**
   * Batch update posts (updates existing DRAFT posts to SCHEDULED)
   */
  public async batchScheduleTweets(data: {
    items: Array<{
      postId: string;
      text: string;
      scheduledDate: string;
      ingredientId?: string;
      timezone?: string;
    }>;
    credentialId: string;
  }): Promise<Post[]> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `${EnvironmentService.apiEndpoint}/posts/batch`,
      data,
    );
    return this.mapMany(response.data);
  }

  /**
   * Create a thread of posts
   */
  public async createThread(data: {
    posts: Array<{
      brandId?: string;
      credentialId?: string;
      platform?: Platform;
      description: string;
      ingredients: string[];
      label: string;
      scheduledDate?: string;
      targetExecutionState?: CreatePostRequest['targetExecutionState'];
      threadDelayMinutes?: number;
      visibility?: CreatePostRequest['visibility'];
    }>;
  }): Promise<Post[]> {
    const [rootInput, ...replyInputs] = data.posts;
    if (!rootInput) {
      return [];
    }

    const root = await this.post({ ...rootInput, format: PostFormat.THREAD });
    const replies: Post[] = [];
    for (const replyInput of replyInputs) {
      replies.push(
        await this.post(`${root.id}/replies`, {
          ...replyInput,
          format: PostFormat.THREAD,
        }),
      );
    }

    return [root, ...replies];
  }

  /**
   * Repurpose a post into a draft for another channel (#2588).
   * Deterministic mode returns the adapted draft immediately; agent mode
   * returns the draft carrying its review batch reference.
   */
  public async repurpose(
    id: string,
    input: {
      platform: Platform;
      mode: PostRepurposeMode;
      credentialId?: string;
    },
  ): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/repurpose`,
      input,
    );
    return this.mapOne(response.data);
  }

  /**
   * Translate a post, or the whole thread it belongs to, into one linked draft
   * per language.
   */
  public async translate(
    id: string,
    input: { languages: ContentLanguage[] },
  ): Promise<IPostTranslationResult> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/translations`,
      input,
    );
    const { creditCost, failedLanguages } = response.data.meta as Pick<
      IPostTranslationResult,
      'creditCost' | 'failedLanguages'
    >;
    return {
      creditCost,
      drafts: await this.mapMany(response.data),
      failedLanguages,
    };
  }

  /**
   * Generate a grouped, reviewable set of variations from one authorized
   * owned, followed, or imported source post.
   */
  public async generateSourceVariations(
    input: GenerateSourcePostVariationsInput,
  ): Promise<IPostVariationResult> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '/source-variations',
      input,
    );
    const posts = await this.mapMany(response.data);
    return {
      meta: response.data.meta as unknown as IPostVariationMeta,
      posts,
    };
  }

  /**
   * Create a remix version of an existing post for A/B testing
   */
  public async createRemix(
    id: string,
    description: string,
    label?: string,
  ): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/remixes`,
      {
        description,
        label,
      },
    );
    return this.mapOne(response.data);
  }

  public async retry(id: string): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/retry`,
    );
    return this.mapOne(response.data);
  }

  /**
   * Retry one failed account-generation placeholder (a thread is retried
   * whole) under a new request key; credits are held again, nothing is
   * retried automatically.
   */
  public async retryAccountGeneration(
    id: string,
    requestKey: string,
  ): Promise<Post> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${id}/generation-retries`,
      { requestKey },
    );
    return this.mapOne(response.data);
  }

  /**
   * Generate hook variations for a given topic and platform
   */
  public async generateHooks(data: {
    topic: string;
    platform: 'twitter' | 'linkedin' | 'instagram' | 'tiktok';
    count?: number;
    tone?: string;
  }): Promise<{
    hooks: string[];
    metadata: {
      platform: string;
      topic: string;
      generatedAt: string;
      count: number;
    };
  }> {
    const response = await this.instance.post<{
      hooks: string[];
      metadata: {
        platform: string;
        topic: string;
        generatedAt: string;
        count: number;
      };
    }>('/hook-generations', data);
    return response.data;
  }

  /**
   * Delete a post, a published one included, on request the Library media only
   * it uses, and on request the post on its social network first (X,
   * Mastodon and Facebook Pages; the API refuses other platforms and deletes
   * nothing). Reads the post back and says whether it is gone.
   */
  public async remove(
    id: string,
    options: { deleteOnPlatform?: boolean; includeMedia?: boolean } = {},
  ): Promise<PostRemovalResult> {
    const response = await this.instance.post<PostRemovalResult>(
      `/${id}/deletions`,
      {
        deleteOnPlatform: options.deleteOnPlatform === true,
        includeMedia: options.includeMedia === true,
      },
    );
    return response.data;
  }

  /**
   * Edit a published post on its social network, then store the same text in
   * Genfeed. The API refuses a network without an edit call and changes
   * nothing when the network refuses. Pass `localOnly: true` to update only
   * Genfeed's stored copy after a manual edit on the network.
   */
  public async editOnPlatform(
    id: string,
    changes: {
      brandId?: string;
      description?: string;
      label?: string;
      localOnly?: boolean;
    },
  ): Promise<PostPlatformEditResult> {
    const response = await this.instance.post<PostPlatformEditResult>(
      `/${id}/platform-edits`,
      changes,
    );
    return response.data;
  }

  /** The owner says whether a post Genfeed can no longer read still exists. */
  public async answerLiveCheck(id: string, isLive: boolean): Promise<void> {
    await this.instance.post(`/${id}/live-checks`, { isLive });
  }

  async requestFeedback(id: string, hours: number) {
    return (
      await this.instance.post<{ token: string; expiresAt: string }>(
        `/${id}/feedback-links`,
        { hours },
      )
    ).data;
  }

  async listFeedback(id: string, before?: string) {
    return (
      await this.instance.get<
        {
          id: string;
          expiresAt: string;
          submittedAt: string | null;
          revokedAt: string | null;
          feedback: string | null;
          draftUpdatedAt: string;
        }[]
      >(`/${id}/feedback-links`, { params: { before } })
    ).data;
  }

  async revokeFeedback(id: string, linkId: string) {
    await this.instance.delete(`/${id}/feedback-links/${linkId}`);
  }

  async duplicate(id: string): Promise<Post> {
    const response = await this.instance.post<Post>(`/${id}/duplicate`);
    return response.data;
  }
}
