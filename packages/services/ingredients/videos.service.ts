import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type {
  ICaption,
  IIngredient,
  IPost,
  IVideo,
  IVideoMergeSettings,
  IVideoUpscaleQuote,
} from '@genfeedai/contracts/interfaces';
import type {
  CrunGenerationQuoteResponse,
  CrunVideoGenerationRequest,
  CrunVideoQuoteRequest,
} from '@genfeedai/contracts/interfaces/billing/crun-generation-quote.interface';
import type {
  IVideoEditParams,
  IVideoExtendParams,
  IVideoMergeParams,
  IVideoRepostVariantParams,
  IVideoResizeParams,
  IVideoTextOverlayParams,
} from '@genfeedai/contracts/interfaces/components/video-operations.interface';
import type { VideoGenerationPayload } from '@genfeedai/contracts/interfaces/content/generation-payload.interface';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import { buildResourcePath } from '@genfeedai/helpers/formatting/url/url.helper';
import { Caption } from '@genfeedai/models/content/caption.model';
import type { Video } from '@genfeedai/models/ingredients/video.model';
import { IngredientsService } from '@services/content/ingredients.service';
import type { JsonApiResponseDocument } from '@services/core/base.service';
import {
  isExpectedCrunQuoteConflict,
  parseCrunQuoteResponse,
} from '@services/core/crun-quote-response';
import { EnvironmentService } from '@services/core/environment.service';
import { serializeRequest } from '@services/core/request-serializers';
import {
  buildInstanceKey,
  ServiceInstanceManager,
} from '@services/core/service-instance-manager';
import type { AxiosRequestConfig } from 'axios';

const videoInstances = new ServiceInstanceManager<VideosService>();

export class VideosService extends IngredientsService<Video> {
  constructor(token: string) {
    super('videos', token);
  }

  static getInstance(token: string): VideosService {
    const key = buildInstanceKey([token, EnvironmentService.apiEndpoint]);
    const cached = videoInstances.get(VideosService, key);
    if (cached) return cached;
    const instance = new VideosService(token);
    videoInstances.set(VideosService, key, instance);
    return instance;
  }

  public async quoteCrun(
    body: CrunVideoQuoteRequest,
    signal?: AbortSignal,
  ): Promise<CrunGenerationQuoteResponse> {
    const response = await this.instance.post<unknown>('/crun-quote', body, {
      signal,
    });
    return parseCrunQuoteResponse(response.data, body);
  }

  /**
   * @param signal - Optional AbortSignal so long-running batch callers (the
   * storyboard scene loop) can cancel the request in flight, not just stop
   * reading its result.
   */
  public async post(
    body:
      | (Partial<IVideo> & { useTemplate?: boolean })
      | VideoGenerationPayload
      | CrunVideoGenerationRequest,
    signal?: AbortSignal,
  ) {
    const data = await serializeRequest('VideoGenerationSerializer', body);
    const config: AxiosRequestConfig & IHttpRequestOptions = {
      signal,
      handlesErrorResponse: isExpectedCrunQuoteConflict,
    };
    return await this.instance
      .post<JsonApiResponseDocument>('', data, config) // Empty string for root path, data as second argument
      .then((res) => this.mapOne(res.data));
  }

  /**
   * Renders a cover still for the video: the frame at `timeInSeconds` with the
   * optional `title` laid over it, set in `brandId`'s style. Same render the
   * YouTube publish sends.
   */
  public async getCover(
    id: string,
    options: {
      brandId?: string;
      timeInSeconds?: number;
      title?: string;
      width?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<Blob> {
    const response = await this.instance.get<Blob>(
      buildResourcePath(id, 'thumbnail'),
      {
        params: {
          ...(options.brandId ? { brandId: options.brandId } : {}),
          ...(options.title ? { title: options.title } : {}),
          ...(options.timeInSeconds !== undefined
            ? { timeInSeconds: options.timeInSeconds }
            : {}),
          ...(options.width ? { width: options.width } : {}),
        },
        responseType: 'blob',
        signal,
      },
    );
    return response.data;
  }

  public async findVideoAllPosts(id: string) {
    return await this.instance
      .get<JsonApiResponseDocument>(buildResourcePath(id, 'posts'))
      .then((res) => this.extractCollection<IPost>(res.data));
  }

  public async postLipSync(
    body: Partial<IVideo> & { audioUrl?: string; referenceUrl?: string },
  ) {
    const data = await serializeRequest('VideoSerializer', body);
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath('lip-sync'), data)
      .then((res) => this.mapOne(res.data));
  }

  public async postMerge(body: IVideoMergeParams) {
    const data = await serializeRequest('IngredientMergeSerializer', body);
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath('merge'), data)
      .then((res) => this.mapOne(res.data));
  }

  /** What an upscale of this video costs at the chosen options, priced as it will be charged. */
  public async findUpscaleQuote(
    id: string,
    params: { model: string; targetFps: number; targetResolution: string },
    signal?: AbortSignal,
  ): Promise<IVideoUpscaleQuote> {
    return await this.instance
      .get<JsonApiResponseDocument>(buildResourcePath(id, 'upscale-quote'), {
        params,
        signal,
      })
      .then((res) => this.extractResource<IVideoUpscaleQuote>(res.data));
  }

  public async postUpscale(id: string, data: IVideoEditParams) {
    const serializedData = await serializeRequest('VideoEditSerializer', data);
    return await this.instance
      .post<JsonApiResponseDocument>(
        buildResourcePath(id, 'upscale'),
        serializedData,
      )
      .then((res) => this.mapOne(res.data));
  }

  public async postExtend(id: string, body: IVideoExtendParams) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'extend'), body)
      .then((res) => res.data);
  }

  public async postResize(id: string, body: IVideoResizeParams) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'resize'), body)
      .then((res) => this.mapOne(res.data));
  }

  public async postReverse(id: string) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'reverse'))
      .then((res) => this.mapOne(res.data));
  }

  public async postReframe(id: string, data: IVideoEditParams) {
    const serializedData = await serializeRequest('VideoEditSerializer', data);
    return await this.instance
      .post<JsonApiResponseDocument>(
        buildResourcePath(id, 'reframe'),
        serializedData,
      )
      .then((res) => this.mapOne(res.data));
  }

  public async postPortrait(id: string) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'portrait'))
      .then((res) => this.mapOne(res.data));
  }

  public async postMirror(id: string) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'mirror'))
      .then((res) => this.mapOne(res.data));
  }

  public async postRepostVariant(
    id: string,
    params: IVideoRepostVariantParams,
  ) {
    return await this.instance
      .post<JsonApiResponseDocument>(
        buildResourcePath(id, 'repost-variant'),
        params,
      )
      .then((res) => this.mapOne(res.data));
  }

  /**
   * Resolves with the versions that started, one per accepted language.
   * `unconfirmedIds` names those the provider never answered for: they may
   * still be rendering, so sending their language again can pay twice.
   */
  public async postTranslate(
    id: string,
    body: { idempotencyKey?: string; languages: ContentLanguage[] },
  ) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'translate'), body)
      .then(async (res) => ({
        unconfirmedIds: res.data.meta?.unconfirmedIds as string[],
        versions: await this.mapMany(res.data),
      }));
  }

  public async postTrim(id: string, startTime: number, endTime: number) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'trim'), {
        endTime,
        startTime,
      })
      .then((res) => this.mapOne(res.data));
  }

  public async findCaptions(id: string) {
    return await this.instance
      .get<JsonApiResponseDocument>(buildResourcePath(id, 'captions'))
      .then((res) =>
        this.extractCollection<Partial<ICaption>>(res.data).map(
          (item: Partial<ICaption>) => new Caption(item as ICaption),
        ),
      );
  }

  public async postCaptions(id: string, captionId: string) {
    const data = await serializeRequest('VideoCaptionSerializer', {
      caption: captionId,
    });
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'captions'), data)
      .then((res) => {
        const result = this.extractResource<Partial<ICaption>>(res.data);
        return new Caption(result as ICaption);
      });
  }

  public async postTextOverlay(id: string, body: IVideoTextOverlayParams) {
    return await this.instance
      .post<JsonApiResponseDocument>(
        buildResourcePath(id, 'text-overlay'),
        body,
      )
      .then((res) => this.mapOne(res.data));
  }

  public async postGif(id: string) {
    return await this.instance
      .post<JsonApiResponseDocument>(buildResourcePath(id, 'gif'))
      .then((res) => this.mapOne(res.data));
  }

  public async createAvatarVideo(data: {
    avatarId?: string;
    photoUrl?: string;
    elevenlabsVoiceId?: string;
    text?: string;
    audioUrl?: string;
    heygenVoiceId?: string;
  }): Promise<IIngredient> {
    const serializedData = await serializeRequest('VideoSerializer', data);
    return await this.instance
      .post<JsonApiResponseDocument>(
        buildResourcePath('avatar'),
        serializedData,
      )
      .then((res) => this.mapOne(res.data));
  }

  public async postBatchInterpolation(data: {
    pairs: Array<{
      startImageId: string;
      endImageId: string;
      prompt?: string;
    }>;
    modelKey: string;
    isLoopMode?: boolean;
    isMergeEnabled?: boolean;
    mergeSettings?: IVideoMergeSettings;
    cameraPrompt?: string;
    duration?: number;
    format?: string;
    promptTemplate?: string;
    useTemplate?: boolean;
  }): Promise<{
    jobs: Array<{
      id: string;
      pairIndex: number;
      status: string;
    }>;
    totalJobs: number;
    groupId: string;
    isMergeEnabled: boolean;
  }> {
    return await this.instance
      .post<{
        data: {
          jobs: Array<{
            id: string;
            pairIndex: number;
            status: string;
          }>;
          totalJobs: number;
          groupId: string;
          isMergeEnabled: boolean;
        };
      }>(buildResourcePath('interpolation'), data)
      .then((res) => res.data.data);
  }
}
