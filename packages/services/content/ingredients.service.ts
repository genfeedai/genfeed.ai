import {
  IngredientCategory,
  type IngredientLineageDirection,
  type TagBulkAction,
  VoteEntityModel,
} from '@genfeedai/contracts';
import type {
  ILibraryAutoSortApplyGroup,
  ILibraryAutoSortApplyResult,
  ILibraryAutoSortSuggestion,
  ILibraryAutoSortUndoRequest,
  ILibraryAutoSortUndoResult,
} from '@genfeedai/contracts/api-types/contracts';
import {
  API_ENDPOINTS,
  WATERMARK_EXPORT_ERROR_NAME,
} from '@genfeedai/contracts/constants';
import type {
  IBulkDeleteRequest,
  IBulkDeleteResult,
  IBulkRestoreResult,
  IBulkTagResult,
  IIngredient,
  IIngredientGenerationCost,
  IIngredientLineagePage,
  IIngredientMetadataPatch,
  IIngredientVersionHistory,
  ILibraryAssetMoveResult,
  ILibraryAssetMoveTargets,
  IPaginatedResponse,
  IPost,
  MediaDeliveryGrant,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import {
  fetchDownloadBlob,
  ingredientDownloadFilenameForBlob,
  saveDownloadBlob,
} from '@genfeedai/helpers/media/download/download.helper';
import { Avatar } from '@genfeedai/models/ai/avatar.model';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import { GIF } from '@genfeedai/models/ingredients/gif.model';
import { Image } from '@genfeedai/models/ingredients/image.model';
import { Music } from '@genfeedai/models/ingredients/music.model';
import { Video } from '@genfeedai/models/ingredients/video.model';
import { Voice } from '@genfeedai/models/ingredients/voice.model';
import { MediaPreviewBatchService } from '@services/content/media-preview-batch.service';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';
import { EnvironmentService } from '@services/core/environment.service';
import { deserializeResource } from '@services/core/json-api';
import { serializeRequest } from '@services/core/request-serializers';
import axios from 'axios';

// Local type for model constructors (IngredientModelMap expects instances, but we need constructors)
type IngredientModelConstructorMap = {
  avatars: typeof Avatar;
  videos: typeof Video;
  images: typeof Image;
  gifs: typeof GIF;
  voices: typeof Voice;
  musics: typeof Music;
  ingredients: typeof Ingredient;
};

/** The API says why a watermark export was refused; surface that reason. */
function readExportErrorDetail(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null;
  const data: unknown = error.response?.data;
  if (typeof data !== 'object' || data === null) return null;
  const { detail, errors, message } = data as {
    detail?: unknown;
    errors?: Array<{ detail?: unknown }>;
    message?: unknown;
  };
  const reason = detail ?? errors?.[0]?.detail ?? message;
  return typeof reason === 'string' && reason.trim() ? reason : null;
}

/** The bulk tag endpoint answers plain JSON; tolerate a JSON API wrapper too. */
function isBulkTagResult(
  value: IBulkTagResult | JsonApiResponseDocument,
): value is IBulkTagResult {
  return 'changed' in value && typeof value.changed === 'number';
}

function isBulkDeleteResult(
  value: IBulkDeleteResult | JsonApiResponseDocument,
): value is IBulkDeleteResult {
  return (
    'deleted' in value &&
    Array.isArray(value.deleted) &&
    'failed' in value &&
    Array.isArray(value.failed) &&
    'message' in value &&
    typeof value.message === 'string'
  );
}

export class IngredientsService<
  T extends Ingredient = Ingredient,
> extends BaseService<T> {
  private readonly previewBatch = new MediaPreviewBatchService((ids) =>
    this.findByIds(ids),
  );

  public static async publicGrant(
    id: string,
    purpose: 'public-share' | 'public-og',
    signal: AbortSignal,
  ): Promise<MediaDeliveryGrant> {
    const response = await axios.get<JsonApiResponseDocument>(
      `${EnvironmentService.apiEndpoint}/ingredients/${encodeURIComponent(id)}/public-grant`,
      { params: { purpose }, signal },
    );
    return deserializeResource<MediaDeliveryGrant>(response.data);
  }

  public previewGrant(
    id: string,
    signal: AbortSignal,
  ): Promise<MediaDeliveryGrant | null> {
    return this.previewBatch.request(id, signal);
  }

  /**
   * Downloads the stored original straight from the CDN with a short-lived
   * signed URL, so the bytes never pass through the API. If the browser cannot
   * reach the CDN directly, the API relays the same file.
   */
  public async downloadOriginal(ingredient: IIngredient): Promise<void> {
    const encodedId = encodeURIComponent(ingredient.id);
    let blob: Blob;
    try {
      const grant = await this.instance.post<JsonApiResponseDocument>(
        `${EnvironmentService.apiEndpoint}/ingredients/${encodedId}/original-grant`,
      );
      const { url } = deserializeResource<MediaDeliveryGrant>(grant.data);
      if (!url) throw new Error('No signed download URL available');
      blob = await fetchDownloadBlob(url);
    } catch {
      const relayed = await this.instance.get<Blob>(
        `${EnvironmentService.apiEndpoint}/ingredients/${encodedId}/original-download`,
        { responseType: 'blob', timeout: 600_000 },
      );
      blob = relayed.data;
    }
    saveDownloadBlob(
      blob,
      await ingredientDownloadFilenameForBlob(ingredient, blob),
    );
  }

  /**
   * Downloads the brand-watermarked copy. The API renders it once and stores
   * it; later downloads of the same copy are instant and, like originals,
   * come straight from the CDN.
   */
  public async downloadWatermarked(id: string): Promise<void> {
    let created: { filename: string; url: string };
    try {
      const response = await this.instance.post<JsonApiResponseDocument>(
        `${EnvironmentService.apiEndpoint}/ingredients/${encodeURIComponent(id)}/export`,
        undefined,
        { timeout: 600_000 },
      );
      created = deserializeResource<{ filename: string; url: string }>(
        response.data,
      );
    } catch (error) {
      const detail = readExportErrorDetail(error);
      if (!detail) throw error;
      const exportError = new Error(detail, { cause: error });
      exportError.name = WATERMARK_EXPORT_ERROR_NAME;
      throw exportError;
    }
    saveDownloadBlob(
      await fetchDownloadBlob(created.url),
      created.filename || `${id}-watermarked`,
    );
  }

  private static instances = new Map<string, IngredientsService<Ingredient>>();

  constructor(category: IngredientCategory | string, token: string) {
    const modelMap: IngredientModelConstructorMap = {
      avatars: Avatar,
      gifs: GIF,
      images: Image,
      ingredients: Ingredient,
      musics: Music,
      videos: Video,
      voices: Voice,
    };

    const model =
      modelMap[category as keyof IngredientModelConstructorMap] || Ingredient;

    // Pass category as the endpoint (e.g., '/videos', '/images', etc.)
    super(`/${category}`, token, model as new (partial: Partial<T>) => T);
  }

  /**
   * Get singleton instance for specific category and token.
   * If only token is provided, defaults to the `ingredients` category.
   *
   * Return type is the default `IngredientsService<Ingredient>` on purpose:
   * `VideosService` / `ImagesService` / … override `getInstance(token)` with a
   * narrower factory, and a method-level generic here makes those static
   * sides fail to extend this class (TS2417). Callers that need a concrete
   * model should use the subclass factory (`VideosService.getInstance`).
   */
  static getInstance(
    categoryOrToken: IngredientCategory | string,
    tokenOrUndefined?: string,
  ): IngredientsService<Ingredient> {
    const category = tokenOrUndefined ? categoryOrToken : 'ingredients';
    const token = tokenOrUndefined || categoryOrToken;

    const key = `${category}:${token}`;

    if (!IngredientsService.instances.has(key)) {
      IngredientsService.instances.set(
        key,
        new IngredientsService<Ingredient>(category, token),
      );
    }

    const instance = IngredientsService.instances.get(key);
    if (!instance) {
      throw new Error(`IngredientsService instance missing for ${key}`);
    }
    return instance;
  }

  /**
   * Clear singleton instances
   */
  static clearInstance(category?: string, token?: string): void {
    if (category && token) {
      IngredientsService.instances.delete(`${category}:${token}`);
    } else {
      IngredientsService.instances.clear();
    }
  }

  public async findAdminGenerationReviews(
    query: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<T>> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}/admin/generation-reviews`,
      this.instance
        .get<JsonApiResponseDocument>('admin/generation-reviews', {
          params: query,
          signal,
        })
        .then((response) => this.mapPage(response.data)),
    );
  }

  public async post(...args: unknown[]): Promise<T> {
    if (args.length === 2 && typeof args[0] === 'string') {
      const type = args[0];
      const body = args[1] as Partial<IIngredient>;

      let data: unknown;
      switch (type) {
        case IngredientCategory.VIDEO:
          data = await serializeRequest('VideoSerializer', body);
          break;
        case IngredientCategory.IMAGE:
          data = await serializeRequest('ImageSerializer', body);
          break;
        case IngredientCategory.MUSIC:
          data = await serializeRequest('MusicSerializer', body);
          break;
        case IngredientCategory.AVATAR:
          data = await serializeRequest('AvatarSerializer', body);
          break;
        default:
          data = await serializeRequest('IngredientSerializer', body);
          break;
      }

      return await this.instance
        .post<JsonApiResponseDocument>(`/${type}`, data)
        .then((res) => this.mapOne(res.data));
    }

    // Call base post with proper typing
    const body = args[0] as Partial<T>;
    return super.post(body);
  }

  public async cancelGeneration(id: string): Promise<T> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/${encodeURIComponent(id)}/cancellations`,
    );
    return this.mapOne(response.data);
  }

  public async findChildren(id: string): Promise<T[]> {
    return await this.instance
      .get<JsonApiResponseDocument>(`${id}/children`)
      .then((res) => this.mapMany(res.data));
  }

  public async findByIds(ids: string[], signal?: AbortSignal): Promise<T[]> {
    if (ids.length === 0) {
      return [];
    }

    return await this.instance
      .get<JsonApiResponseDocument>(`batch?ids=${ids.join(',')}`, { signal })
      .then((res) => this.mapMany(res.data));
  }

  public async postUpload(
    formData: FormData,
    progressCallback?: (
      progress: number,
      loaded: number,
      total: number,
    ) => void,
    options?: IHttpRequestOptions,
  ): Promise<T> {
    return await this.instance
      .post<JsonApiResponseDocument>(`upload`, formData, {
        // Track upload progress
        onUploadProgress: (progressEvent) => {
          const percentCompleted = Math.round(
            (progressEvent.loaded * 100) / (progressEvent.total || 1),
          );
          if (progressCallback) {
            progressCallback(
              percentCompleted,
              progressEvent.loaded,
              progressEvent.total || 0,
            );
          }
        },
        // Increase timeout for uploads (5 minutes)
        timeout: 300_000,
        ...options,
      })
      .then((res) => this.mapOne(res.data));
  }

  public async getPresignedUploadUrl(
    filename: string,
    contentType: string,
    category: string,
    sizeBytes: number,
  ): Promise<{
    id: string;
    uploadUrl: string;
    publicUrl: string;
    s3Key: string;
    expiresIn: number;
  }> {
    return await this.instance
      .post<JsonApiResponseDocument>('upload/presigned', {
        category,
        contentType,
        filename,
        sizeBytes,
      })
      .then((res) =>
        this.extractResource<{
          id: string;
          uploadUrl: string;
          publicUrl: string;
          s3Key: string;
          expiresIn: number;
        }>(res.data),
      );
  }

  public async confirmUpload(id: string): Promise<T> {
    return await this.instance
      .post<JsonApiResponseDocument>(`upload/confirm/${id}`)
      .then((res) => this.mapOne(res.data));
  }

  public async uploadDirectToS3(
    file: File,
    uploadUrl: string,
    progressCallback?: (
      progress: number,
      loaded: number,
      total: number,
    ) => void,
    localUpload?: { key: string; type: string },
  ): Promise<void> {
    const onUploadProgress = (progressEvent: {
      loaded: number;
      total?: number;
    }) => {
      const percentCompleted = Math.round(
        (progressEvent.loaded * 100) / (progressEvent.total || 1),
      );

      if (progressCallback) {
        progressCallback(
          percentCompleted,
          progressEvent.loaded,
          progressEvent.total || 0,
        );
      }
    };

    // Local/self-hosted mode: the Files service `/v1/files/upload` endpoint
    // expects a JSON body `{ key, type, source }` (uploadMethod: 'POST_JSON'),
    // NOT multipart. The `base64` source accepts a data URL — the endpoint
    // strips the `data:...;base64,` prefix before decoding.
    const isLocalUpload =
      uploadUrl.includes('/v1/files/upload') &&
      !uploadUrl.includes('s3.amazonaws.com');

    if (isLocalUpload) {
      if (!localUpload) {
        throw new Error(
          'uploadDirectToS3: self-hosted uploads require { key, type }',
        );
      }

      const dataUrl = await this.readFileAsDataUrl(file);

      await axios.post(
        uploadUrl,
        {
          key: localUpload.key,
          source: {
            contentType: file.type,
            data: dataUrl,
            type: 'base64',
          },
          type: localUpload.type,
        },
        {
          headers: { 'Content-Type': 'application/json' },
          onUploadProgress,
          timeout: 300_000,
        },
      );
      return;
    }

    // Cloud mode: PUT directly to S3 presigned URL
    await axios.put(uploadUrl, file, {
      headers: { 'Content-Type': file.type },
      onUploadProgress,
      timeout: 300_000,
    });
  }

  private readFileAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () =>
        reject(reader.error ?? new Error('Failed to read file for upload'));
      reader.readAsDataURL(file);
    });
  }

  /** Add the caller's vote. Idempotent: voting twice leaves one vote. */
  public async vote(id: string): Promise<void> {
    await this.instance.post(this.votesUrl(), {
      entity: id,
      entityModel: VoteEntityModel.INGREDIENT,
    });
  }

  /** Remove the caller's vote. Idempotent: removing a missing vote is a no-op. */
  public async unvote(id: string): Promise<void> {
    await this.instance.delete(this.votesUrl(), { params: { entity: id } });
  }

  // Votes live on `/votes`, not under the ingredient category base URL; an
  // absolute URL bypasses the instance baseURL and keeps its auth interceptors.
  private votesUrl(): string {
    return `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.VOTES}`;
  }

  public async postClone(id: string): Promise<T> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${id}/clone`)
      .then((res) => this.mapOne(res.data));
  }

  public async postUpscale(id: string, data: unknown): Promise<T> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${id}/upscale`, data)
      .then((res) => this.mapOne(res.data));
  }

  public async patchMetadata(
    id: string,
    data: IIngredientMetadataPatch,
  ): Promise<T> {
    const body = await serializeRequest('MetadataSerializer', data);

    return await this.instance
      .patch<JsonApiResponseDocument>(`${id}/metadata`, body)
      .then((res) => this.mapOne(res.data));
  }

  public async refreshMetadata(id: string): Promise<T> {
    return await this.instance
      .post<JsonApiResponseDocument>(`${id}/metadata`)
      .then((res) => this.mapOne(res.data));
  }

  /**
   * Update tags for an ingredient
   * Uses dedicated /tags endpoint with data wrapper
   */
  public async patchTags(id: string, tagIds: string[]): Promise<T> {
    return await this.instance
      .patch<JsonApiResponseDocument>(`${id}/tags`, {
        data: { attributes: { tags: tagIds } },
      })
      .then((res) => this.mapOne(res.data));
  }

  /**
   * Add or remove one tag on up to 200 assets in one request (#6011). Assets the
   * member cannot edit are skipped and counted; the result says how many
   * changed, were skipped and failed.
   */
  public async bulkTag(data: {
    action: TagBulkAction;
    ids: string[];
    tagId: string;
  }): Promise<IBulkTagResult> {
    const response = await this.instance.post<
      IBulkTagResult | JsonApiResponseDocument
    >('tags/bulk', data);

    return isBulkTagResult(response.data)
      ? response.data
      : this.extractResource<IBulkTagResult>(response.data);
  }

  /**
   * File one asset into a folder, or take it out of its folder with `null`.
   * `patch` drops null values, so clearing a folder needs its own request.
   */
  public async moveToFolder(id: string, folderId: string | null): Promise<T> {
    return await this.instance
      .patch<JsonApiResponseDocument>(encodeURIComponent(id), { folderId })
      .then((res) => this.mapOne(res.data));
  }

  /**
   * The brands the member can move assets to, grouped by each organization
   * they belong to (#13016).
   */
  public async findMoveTargets(): Promise<ILibraryAssetMoveTargets> {
    const response =
      await this.instance.get<ILibraryAssetMoveTargets>('moves/targets');
    return response.data;
  }

  /**
   * Move up to 100 assets to a brand of this organization or of another one
   * the member belongs to (#13016). Each asset is reported as moved, or
   * refused with its reason; a refused asset is left as it was.
   */
  public async moveToBrand(
    ids: string[],
    targetBrandId: string,
  ): Promise<ILibraryAssetMoveResult> {
    const response = await this.instance.post<ILibraryAssetMoveResult>(
      'moves',
      { ids, targetBrandId },
    );
    return response.data;
  }

  /** Suggest a folder for each unfiled image of the brand; bills the vision model. */
  public async autoSortSuggest(): Promise<ILibraryAutoSortSuggestion> {
    const response =
      await this.instance.post<ILibraryAutoSortSuggestion>('auto-sort/suggest');
    return response.data;
  }

  public async autoSortApply(
    groups: ILibraryAutoSortApplyGroup[],
  ): Promise<ILibraryAutoSortApplyResult> {
    const response = await this.instance.post<ILibraryAutoSortApplyResult>(
      'auto-sort/apply',
      { groups },
    );
    return response.data;
  }

  public async autoSortUndo(
    data: ILibraryAutoSortUndoRequest,
  ): Promise<ILibraryAutoSortUndoResult> {
    const response = await this.instance.post<ILibraryAutoSortUndoResult>(
      'auto-sort/undo',
      data,
    );
    return response.data;
  }

  public async bulkDelete(
    data: IBulkDeleteRequest,
  ): Promise<IBulkDeleteResult> {
    const body = await serializeRequest('IngredientBulkDeleteSerializer', data);
    return await this.instance
      .delete<IBulkDeleteResult | JsonApiResponseDocument>(``, { data: body })
      .then((res) =>
        isBulkDeleteResult(res.data)
          ? res.data
          : this.extractResource<IBulkDeleteResult>(res.data),
      );
  }

  /** Takes assets back out of Trash; ids that could not move are in `failed`. */
  public async bulkRestore(ids: string[]): Promise<IBulkRestoreResult> {
    const response = await this.instance.post<IBulkRestoreResult>('restore', {
      ids,
    });
    return response.data;
  }

  /**
   * One page of an asset's lineage in a single direction: the references it
   * was made from, or the outputs that used it. Assets the member cannot see
   * are never returned, only counted in `hiddenCount`.
   */
  public async findLineage(
    id: string,
    direction: IngredientLineageDirection,
    options: { limit?: number; page?: number; signal?: AbortSignal } = {},
  ): Promise<IIngredientLineagePage> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `${encodeURIComponent(id)}/lineage/${direction}`,
      {
        params: { limit: options.limit, page: options.page },
        signal: options.signal,
      },
    );
    const items = await this.mapMany(response.data);
    const pagination = response.data.links?.pagination;
    const page = pagination?.page ?? 1;
    const totalPages = Math.max(1, pagination?.pages ?? 1);
    const hiddenCount = Number(response.data.meta?.hiddenCount ?? 0);

    return {
      hasNext: page < totalPages,
      hiddenCount: Number.isFinite(hiddenCount) ? hiddenCount : 0,
      items,
      page,
      pageSize: pagination?.limit ?? items.length,
      total: pagination?.total ?? items.length,
      totalPages,
    };
  }

  /**
   * The ordered versions of an asset and which one is active (#7397). `items`
   * are the assets in history order; `versions` says what created each.
   */
  public async findVersions(
    id: string,
    signal?: AbortSignal,
  ): Promise<IIngredientVersionHistory> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `${encodeURIComponent(id)}/versions`,
      { signal },
    );
    return this.toVersionHistory(id, response.data);
  }

  /** Makes one version active. Newer versions stay in the history. */
  public async setActiveVersion(
    id: string,
    versionId: string,
  ): Promise<IIngredientVersionHistory> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `${encodeURIComponent(id)}/versions/active`,
      { versionId },
    );
    return this.toVersionHistory(id, response.data);
  }

  private async toVersionHistory(
    ingredientId: string,
    document: JsonApiResponseDocument,
  ): Promise<IIngredientVersionHistory> {
    const items = await this.mapMany(document);
    const meta = (document.meta ?? {}) as Partial<
      Omit<IIngredientVersionHistory, 'ingredientId' | 'items'>
    >;
    const versions = meta.versions ?? [];
    const byId = new Map(items.map((item) => [item.id, item]));

    return {
      activeVersionId: meta.activeVersionId ?? ingredientId,
      ingredientId,
      isLineageAvailable: meta.isLineageAvailable ?? true,
      items: versions.flatMap(({ id }) => {
        const item = byId.get(id);
        return item ? [item] : [];
      }),
      rootId: meta.rootId ?? ingredientId,
      versions,
    };
  }

  /** What a generated asset cost in credits; `credits` is null when nothing was charged. */
  public async findGenerationCost(
    id: string,
    signal?: AbortSignal,
  ): Promise<IIngredientGenerationCost> {
    return await this.instance
      .get<JsonApiResponseDocument>(
        `${encodeURIComponent(id)}/generation-cost`,
        {
          signal,
        },
      )
      .then((res) => this.extractResource<IIngredientGenerationCost>(res.data));
  }

  /**
   * The slides of the carousel an asset belongs to, cover first. Empty for an
   * asset that is in no carousel.
   */
  public async getStack(
    id: string,
    signal?: AbortSignal,
  ): Promise<IIngredient[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `${encodeURIComponent(id)}/stack`,
      { signal },
    );
    return await this.mapMany(response.data);
  }

  public async getPosts(id: string): Promise<IPost[]> {
    return await this.instance
      .get<JsonApiResponseDocument>(`${id}/posts`)
      .then((res) => this.extractCollection<IPost>(res.data));
  }
}
