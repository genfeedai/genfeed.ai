import {
  ArticleStatus,
  PostStatus,
  PostVisibility,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  CharacterMergePreview,
  CharacterReferenceItem,
  CharacterUsage,
  IArticleDeliveryRequest,
  ILibraryAssetMoveResult,
  IReleaseGroup,
  PostPlatformEditResult,
  SimilarCharacter,
} from '@genfeedai/contracts/interfaces';
import type {
  ArticleDraftInput,
  ArticlePreviewLink,
  ArticleUpdateInput,
} from '@genfeedai/contracts/interfaces/content/article-publishing.interface';
import type {
  ApiResponse,
  ArticleResource,
  PostResource,
  TrendResource,
} from '@mcp/shared/interfaces/api-response.interface';
import type {
  ArticleBrandCheck,
  ArticleResponse,
  ArticleSearchParams,
  ArticleSearchResult,
} from '@mcp/shared/interfaces/article.interface';
import type {
  CharacterCheckResponse,
  CharacterPictureScope,
  CharacterPicturesResponse,
  SaveCharacterParams,
  SavedCharacterResponse,
} from '@mcp/shared/interfaces/character.interface';
import type {
  AssetMoveParams,
  AssetRemovalResponse,
  PostRemovalResponse,
} from '@mcp/shared/interfaces/content-removal.interface';
import type {
  PostListParams,
  PostResponse,
  PublishContentParams,
  TrendingTopic,
  TrendingTopicsParams,
} from '@mcp/shared/interfaces/post.interface';
import {
  toPlatform,
  toPostStatus,
  toPostVisibility,
  toTargetExecutionState,
} from '@mcp/tools/tool-validators';
import type { BaseApiClient } from './base-api-client';
import { CONTENT_STATUS } from './client.types';
import { withProviderDraftTargets } from './provider-draft.util';

/** The new picture order the API returns after a change to a character. */
function toCharacterPictures(
  characterId: string,
  response: { data: ApiResponse<CharacterReferenceItem[]> },
): CharacterPicturesResponse {
  return {
    characterId,
    pictureAssetIds: (response.data.data ?? []).map(
      (reference) => reference.ingredientId,
    ),
  };
}

const WHITESPACE_RUN_PATTERN = /\s+/;

/**
 * `wordCount` is not a serialized article attribute — derive it from the
 * content the API did return rather than reporting a hardcoded 0.
 */
function countWords(content: string): number {
  const trimmed = content.trim();
  return trimmed ? trimmed.split(WHITESPACE_RUN_PATTERN).length : 0;
}

/**
 * The API says when a `published` target is a draft the person still has to
 * publish on the provider. Read it as a draft so no result reports a live post.
 */
function postDeliveryState(
  attributes: PostResource['attributes'],
  fallback: TargetExecutionState,
): Pick<PostResponse, 'draftUrl' | 'executionState' | 'isProviderDraft'> {
  if (attributes?.isProviderDraft === true) {
    return {
      ...(attributes.url ? { draftUrl: attributes.url } : {}),
      executionState: TargetExecutionState.DRAFT,
      isProviderDraft: true,
    };
  }
  return {
    executionState:
      toTargetExecutionState(
        attributes?.targetExecutionState ?? attributes?.executionState,
      ) ?? fallback,
  };
}

function readArticleBrandCheck(meta: unknown): ArticleBrandCheck | undefined {
  const check = (meta as { brandCheck?: ArticleBrandCheck } | undefined)
    ?.brandCheck;
  return check &&
    (check.status === 'passed' || check.status === 'needs_review') &&
    Array.isArray(check.violations)
    ? check
    : undefined;
}

function reviewedArticleResponse(
  article: ArticleResource | undefined,
  meta?: unknown,
): ArticleResponse {
  if (
    !article?.id ||
    !article.attributes ||
    !Object.values(ArticleStatus).some(
      (status) => status === article.attributes?.status,
    )
  ) {
    throw new Error('Invalid article response');
  }
  const content = article.attributes.content ?? '';
  const brandCheck = readArticleBrandCheck(meta);
  return {
    ...(brandCheck ? { brandCheck } : {}),
    id: article.id,
    title: article.attributes.label ?? '',
    content,
    status: article.attributes.status as ArticleStatus,
    ...(article.attributes.coverImageUrl
      ? { coverImageUrl: article.attributes.coverImageUrl }
      : {}),
    wordCount: countWords(content),
    createdAt: article.attributes.createdAt ?? new Date().toISOString(),
    ...(article.attributes.publishedAt
      ? { publishedAt: article.attributes.publishedAt }
      : {}),
    updatedAt: article.attributes.updatedAt,
  };
}

/** Articles, social posts/publishing, and trending topics. */
/** One stable message per kind of refusal, so a caller knows what to change. */
function articleReadFailureMessage(status: number | undefined): string {
  switch (status) {
    case 400:
      return 'Article read was rejected. Check the articleId and brandId.';
    case 401:
    case 403:
      return 'You do not have access to this article. Check the brandId and your connection.';
    case 404:
      return 'Article not found. Check the articleId and brandId.';
    default:
      return 'Failed to get article';
  }
}

export class ContentClient {
  constructor(private readonly base: BaseApiClient) {}

  createArticleDraft(params: ArticleDraftInput): Promise<ArticleResponse> {
    return this.base.request(
      'creating reviewed article draft',
      async (http) => {
        const response = await http.post<ApiResponse<ArticleResource>>(
          '/articles?brandCheck=true',
          {
            data: {
              type: 'articles',
              attributes: {
                label: params.label,
                slug: params.slug,
                summary: params.summary,
                content: params.content,
                ...(params.coverImageUrl
                  ? { coverImageUrl: params.coverImageUrl }
                  : {}),
                ...(params.brandId ? { brandId: params.brandId } : {}),
                status: ArticleStatus.DRAFT,
              },
            },
          },
        );
        return reviewedArticleResponse(response.data.data, response.data.meta);
      },
      this.base.failWithDetail('Failed to create article draft'),
    );
  }

  updateArticle(params: ArticleUpdateInput): Promise<ArticleResponse> {
    const { articleId, ...fields } = params;
    return this.base.request(
      'updating article',
      async (http) => {
        const response = await http.patch<ApiResponse<ArticleResource>>(
          `/articles/${encodeURIComponent(articleId)}?brandCheck=true`,
          {
            data: {
              type: 'articles',
              id: articleId,
              attributes: fields,
            },
          },
        );
        return reviewedArticleResponse(response.data.data, response.data.meta);
      },
      this.base.failWithDetail('Failed to update article'),
    );
  }

  getArticlePreview(
    articleId: string,
    brandId?: string,
  ): Promise<ArticlePreviewLink> {
    // Preview links are bearer credentials: do not log the response URL.
    return this.base.requestWithSafeFailure(
      'getting article preview',
      async (http) => {
        const response = await http.get<ArticlePreviewLink>(
          `/articles/${encodeURIComponent(articleId)}/preview-links`,
          { params: brandId ? { brandId } : undefined },
        );
        return response.data;
      },
      (status) =>
        status === 404
          ? 'Article not found. Check the articleId and brandId.'
          : 'Failed to get article preview',
    );
  }

  /**
   * Edits a published post on its social network and in Genfeed, or updates
   * only Genfeed's stored copy when `localOnly` is true.
   */
  editPost(params: {
    brandId?: string;
    description?: string;
    label?: string;
    localOnly?: boolean;
    postId: string;
  }): Promise<PostPlatformEditResult> {
    return this.base.request(
      'editing published post',
      async (http) => {
        const response = await http.post<PostPlatformEditResult>(
          `/posts/${encodeURIComponent(params.postId)}/platform-edits`,
          {
            ...(params.brandId ? { brandId: params.brandId } : {}),
            ...(params.description !== undefined
              ? { description: params.description }
              : {}),
            ...(params.label !== undefined ? { label: params.label } : {}),
            ...(params.localOnly === true ? { localOnly: true } : {}),
          },
        );
        return response.data;
      },
      this.base.failWithDetail('Failed to edit post'),
    );
  }

  /** Soft-deletes a post and, on request, the Library media only it uses. */
  deletePost(params: {
    brandId?: string;
    deleteMedia?: boolean;
    deleteOnPlatform?: boolean;
    postId: string;
  }): Promise<PostRemovalResponse> {
    return this.base.request(
      'deleting post',
      async (http) => {
        const response = await http.post<PostRemovalResponse>(
          `/posts/${encodeURIComponent(params.postId)}/deletions`,
          {
            ...(params.brandId ? { brandId: params.brandId } : {}),
            deleteOnPlatform: params.deleteOnPlatform === true,
            includeMedia: params.deleteMedia === true,
          },
        );
        return response.data;
      },
      this.base.failWithDetail('Failed to delete post'),
    );
  }

  /** Soft-deletes one Library asset, then reads it back. */
  deleteAsset(assetId: string): Promise<AssetRemovalResponse> {
    return this.base.request(
      'deleting Library asset',
      async (http) => {
        const id = encodeURIComponent(assetId);
        await http.delete(`/ingredients/${id}`);
        const readBack = await http.get<ApiResponse<unknown[]>>(
          '/ingredients/batch',
          { params: { ids: assetId } },
        );
        const stillThere = readBack.data.data ?? [];
        return { assetId, verified: stillThere.length === 0 };
      },
      this.base.failWithDetail('Failed to delete asset'),
    );
  }

  saveCharacter(params: SaveCharacterParams): Promise<SavedCharacterResponse> {
    return this.base.request(
      'saving a Library image as a character',
      async (http) => {
        const response = await http.post<{
          data: Partial<SavedCharacterResponse> & { id: string };
        }>('/personas/from-sheet', params);
        const persona = response.data.data;
        return {
          brandId: String(persona.brandId ?? params.brandId ?? ''),
          handle: String(persona.handle ?? params.handle),
          id: persona.id,
          label: String(persona.label ?? params.label),
          referenceIngredientIds: persona.referenceIngredientIds ?? [
            params.assetId,
          ],
          status: String(persona.status ?? ''),
        };
      },
      this.base.failWithDetail('Failed to save the character'),
    );
  }

  addCharacterPictures(
    params: CharacterPictureScope & { assetIds: readonly string[] },
  ): Promise<CharacterPicturesResponse> {
    return this.base.request(
      'adding pictures to a character',
      async (http) =>
        toCharacterPictures(
          params.characterId,
          await http.post<ApiResponse<CharacterReferenceItem[]>>(
            `/personas/${encodeURIComponent(params.characterId)}/references`,
            { brandId: params.brandId, ingredientIds: params.assetIds },
          ),
        ),
      this.base.failWithDetail('Failed to add the pictures'),
    );
  }

  reorderCharacterPictures(
    params: CharacterPictureScope & { assetIds: readonly string[] },
  ): Promise<CharacterPicturesResponse> {
    return this.base.request(
      'reordering the pictures of a character',
      async (http) =>
        toCharacterPictures(
          params.characterId,
          await http.put<ApiResponse<CharacterReferenceItem[]>>(
            `/personas/${encodeURIComponent(params.characterId)}/references`,
            { brandId: params.brandId, ingredientIds: params.assetIds },
          ),
        ),
      this.base.failWithDetail('Failed to reorder the pictures'),
    );
  }

  /** Takes one picture off a character; its Library asset stays. */
  removeCharacterPicture(
    params: CharacterPictureScope & { assetId: string },
  ): Promise<CharacterPicturesResponse> {
    return this.base.request(
      'removing a picture from a character',
      async (http) =>
        toCharacterPictures(
          params.characterId,
          await http.delete<ApiResponse<CharacterReferenceItem[]>>(
            `/personas/${encodeURIComponent(params.characterId)}/references/${encodeURIComponent(params.assetId)}`,
            {
              params: params.brandId ? { brandId: params.brandId } : undefined,
            },
          ),
        ),
      this.base.failWithDetail('Failed to remove the picture'),
    );
  }

  /** Characters of the brand that read like the one about to be saved. */
  findSimilarCharacters(
    params: Pick<SaveCharacterParams, 'brandId' | 'handle' | 'label'>,
  ): Promise<SimilarCharacter[]> {
    return this.base.request(
      'looking for similar characters',
      async (http) =>
        (
          await http.get<ApiResponse<SimilarCharacter[]>>('/personas/similar', {
            params,
          })
        ).data.data ?? [],
      this.base.failWithDetail('Failed to look for similar characters'),
    );
  }

  /** What uses a character; with a duplicate, what merging it would do. */
  checkCharacter({
    brandId,
    characterId,
    duplicateId,
  }: CharacterPictureScope & {
    duplicateId?: string;
  }): Promise<CharacterCheckResponse> {
    const path = `/personas/${encodeURIComponent(characterId)}`;
    return this.base.request(
      'checking a character',
      async (http) => {
        const [usage, merge] = await Promise.all([
          http.get<{ data: CharacterUsage }>(`${path}/usage`, {
            params: { brandId },
          }),
          duplicateId
            ? http.get<{ data: CharacterMergePreview }>(`${path}/merge`, {
                params: { brandId, duplicateId },
              })
            : undefined,
        ]);
        return {
          characterId,
          ...(merge ? { merge: merge.data.data } : {}),
          usage: usage.data.data,
        };
      },
      this.base.failWithDetail('Failed to check the character'),
    );
  }

  mergeCharacters({
    brandId,
    characterId,
    duplicateId,
  }: CharacterPictureScope & {
    duplicateId: string;
  }): Promise<CharacterPicturesResponse> {
    return this.base.request(
      'merging a character',
      async (http) =>
        toCharacterPictures(
          characterId,
          await http.post<ApiResponse<CharacterReferenceItem[]>>(
            `/personas/${encodeURIComponent(characterId)}/merge`,
            { brandId, duplicateId },
          ),
        ),
      this.base.failWithDetail('Failed to merge the characters'),
    );
  }

  /** Deletes a character; its pictures stay in the Library. */
  deleteCharacter({
    brandId,
    characterId,
  }: CharacterPictureScope): Promise<{ characterId: string }> {
    return this.base.request(
      'deleting a character',
      async (http) => {
        await http.delete(`/personas/${encodeURIComponent(characterId)}`, {
          params: brandId ? { brandId } : undefined,
        });
        return { characterId };
      },
      this.base.failWithDetail('Failed to delete the character'),
    );
  }

  /**
   * Moves Library assets to another brand, of this organization or another
   * one. The API reports each asset as moved, read back after the move, or
   * refused with its reason.
   */
  moveAssets(params: AssetMoveParams): Promise<ILibraryAssetMoveResult> {
    return this.base.request(
      'moving Library assets',
      async (http) => {
        const response = await http.post<ILibraryAssetMoveResult>(
          '/ingredients/moves',
          { ids: params.assetIds, targetBrandId: params.targetBrandId },
        );
        return response.data;
      },
      this.base.failWithDetail('Failed to move assets'),
    );
  }

  publishArticle(
    articleId: string,
    brandId?: string,
  ): Promise<ArticleResponse> {
    return this.base.request(
      'publishing reviewed article',
      async (http) => {
        const response = await http.patch<ApiResponse<ArticleResource>>(
          `/articles/${encodeURIComponent(articleId)}`,
          {
            data: {
              type: 'articles',
              id: articleId,
              attributes: {
                status: ArticleStatus.PUBLISHED,
                ...(brandId ? { brandId } : {}),
              },
            },
          },
        );
        return reviewedArticleResponse(response.data.data);
      },
      this.base.failWithDetail('Failed to publish article'),
    );
  }

  deliverArticle(
    articleId: string,
    payload: IArticleDeliveryRequest,
  ): Promise<IReleaseGroup> {
    return this.base.request(
      'delivering article to connected account',
      async (http) => {
        const response = await http.post(
          `/articles/${encodeURIComponent(articleId)}/deliveries`,
          payload,
        );
        return withProviderDraftTargets(
          this.base.unwrapObject<IReleaseGroup>(response),
        );
      },
      this.base.failWithDetail('Failed to deliver article'),
    );
  }

  searchArticles(params: ArticleSearchParams): Promise<ArticleSearchResult[]> {
    return this.base.request(
      'searching articles',
      async (http) => {
        // The articles API reads flat `search`, `category`, `status`, `limit`
        // and `page` keys; JSON:API `filter[...]`/`page[...]` keys are ignored.
        const limit = params.limit || 10;
        const response = await http.get('/articles', {
          params: {
            category: params.category,
            limit,
            page: Math.floor((params.offset || 0) / limit) + 1,
            search: params.query,
            status: ArticleStatus.PUBLISHED,
          },
        });

        return (
          response.data?.data?.map((article: ArticleResource) => ({
            category: article.attributes?.category,
            createdAt: article.attributes?.createdAt,
            excerpt:
              article.attributes?.summary ||
              article.attributes?.content?.substring(0, 200),
            id: article.id,
            title: article.attributes?.label,
          })) || []
        );
      },
      this.base.failWith('Failed to search articles'),
      { debugArguments: params },
    );
  }

  getArticle(articleId: string, brandId?: string): Promise<ArticleResponse> {
    // The upstream body can carry the article, so only its status is logged.
    return this.base.requestWithSafeFailure(
      'getting article',
      async (http) => {
        const response = await http.get(`/articles/${articleId}`, {
          params: brandId ? { brandId } : undefined,
        });
        const article = response.data?.data;
        const content = article?.attributes?.content || '';

        return {
          content,
          ...(article?.attributes?.coverImageUrl
            ? { coverImageUrl: article.attributes.coverImageUrl }
            : {}),
          createdAt: article?.attributes?.createdAt,
          id: article?.id,
          status: article?.attributes?.status || CONTENT_STATUS.PUBLISHED,
          title: article?.attributes?.label,
          updatedAt: article?.attributes?.updatedAt,
          wordCount: countWords(content),
        };
      },
      articleReadFailureMessage,
    );
  }

  publishContent(params: PublishContentParams): Promise<PostResponse[]> {
    return this.base.request(
      'publishing content',
      async (http) => {
        const response = await http.post('/posts', {
          data: {
            attributes: {
              contentId: params.contentId,
              customMessage: params.customMessage,
              platforms: params.platforms,
              scheduleAt: params.scheduleAt,
              visibility: params.visibility,
            },
            type: 'posts',
          },
        });

        const posts = response.data?.data;
        if (Array.isArray(posts)) {
          return posts.map((post: PostResource, index: number) => ({
            contentId: params.contentId,
            createdAt: post.attributes?.createdAt || new Date().toISOString(),
            id: post.id,
            ...postDeliveryState(
              post.attributes,
              TargetExecutionState.PUBLISHING,
            ),
            platform:
              toPlatform(post.attributes?.platform) ??
              params.platforms[index] ??
              params.platforms[0],
            publishedAt: post.attributes?.publishedAt,
            publishedUrl: post.attributes?.publishedUrl,
            scheduledAt: post.attributes?.scheduledAt,
            status: toPostStatus(post.attributes?.status) ?? PostStatus.PENDING,
            visibility:
              toPostVisibility(post.attributes?.visibility) ??
              PostVisibility.PUBLIC,
          }));
        }

        return [
          {
            contentId: params.contentId,
            createdAt: posts?.attributes?.createdAt || new Date().toISOString(),
            id: posts?.id,
            ...postDeliveryState(
              posts?.attributes,
              TargetExecutionState.PUBLISHING,
            ),
            platform:
              toPlatform(posts?.attributes?.platform) ?? params.platforms[0],
            publishedAt: posts?.attributes?.publishedAt,
            publishedUrl: posts?.attributes?.publishedUrl,
            scheduledAt: posts?.attributes?.scheduledAt,
            status:
              toPostStatus(posts?.attributes?.status) ?? PostStatus.PENDING,
            visibility:
              toPostVisibility(posts?.attributes?.visibility) ??
              PostVisibility.PUBLIC,
          },
        ];
      },
      this.base.failWithDetail('Failed to publish content'),
      { debugArguments: params },
    );
  }

  listPosts(params: PostListParams = {}): Promise<PostResponse[]> {
    return this.base.request(
      'listing posts',
      async (http) => {
        const queryParams: Record<string, string | number> = {
          'page[limit]': params.limit || 10,
          'page[offset]': params.offset || 0,
        };

        if (params.platform && params.platform !== 'all') {
          queryParams['filter[platform]'] = params.platform;
        }

        const response = await http.get('/posts', { params: queryParams });

        return (
          response.data?.data?.map((post: PostResource) => ({
            contentId: post.attributes?.contentId,
            createdAt: post.attributes?.createdAt,
            id: post.id,
            ...postDeliveryState(post.attributes, TargetExecutionState.DRAFT),
            platform: toPlatform(post.attributes?.platform),
            publishedAt: post.attributes?.publishedAt,
            publishedUrl: post.attributes?.publishedUrl,
            scheduledAt: post.attributes?.scheduledAt,
            status: toPostStatus(post.attributes?.status) ?? PostStatus.PENDING,
            visibility:
              toPostVisibility(post.attributes?.visibility) ??
              PostVisibility.PUBLIC,
          })) || []
        );
      },
      this.base.failWith('Failed to list posts'),
      { debugArguments: params },
    );
  }

  getTrendingTopics(
    params: TrendingTopicsParams = {},
  ): Promise<TrendingTopic[]> {
    return this.base.request(
      'getting trending topics',
      async (http) => {
        const response = await http.get('/trends', {
          params: {
            category: params.category || 'all',
            timeframe: params.timeframe || '24h',
          },
        });

        return (
          response.data?.data?.map((trend: TrendResource) => ({
            category: trend.attributes?.category || params.category || 'all',
            growth: trend.attributes?.growth || 0,
            relatedKeywords: trend.attributes?.relatedKeywords || [],
            topic: trend.attributes?.topic || trend.attributes?.name,
            volume: trend.attributes?.volume || 0,
          })) || []
        );
      },
      this.base.failWith('Failed to get trending topics'),
      { debugArguments: params },
    );
  }
}
