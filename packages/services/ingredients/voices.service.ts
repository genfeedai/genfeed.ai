import type { RouterPriority, VoiceProvider } from '@genfeedai/contracts';
import type {
  ElevenLabsAccountVoicePage,
  IPaginatedResponse,
  SpeechGenerationQuote,
} from '@genfeedai/contracts/interfaces';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import type { ExternalVoice } from '@genfeedai/models/elements/external-voice.model';
import type { Voice } from '@genfeedai/models/ingredients/voice.model';
import { readRecord, readString } from '@genfeedai/utils/data/extract.util';
import { IngredientsService } from '@services/content/ingredients.service';
import type { JsonApiResponseDocument } from '@services/core/base.service';
import { toPaginatedResponse } from '@services/core/paginated-response';
import { ServiceInstanceManager } from '@services/core/service-instance-manager';
import type { AxiosRequestConfig } from 'axios';

const voiceInstances = new ServiceInstanceManager<VoicesService>();

export interface CatalogSyncResult {
  created: number;
  updated: number;
  total: number;
}

export interface CatalogFindParams {
  provider?: VoiceProvider;
  search?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export interface AccountVoicesFindParams {
  pageToken?: string;
  search?: string;
}

export interface GenerateVoiceParams {
  /** Let the server route to the best speech model for `voiceProvider`. */
  autoSelectModel?: boolean;
  /** Explicit VOICE speech model key; its provider must match `voiceProvider`. */
  model?: string;
  /** Auto routing priority; ignored when `model` is set. */
  prioritize?: RouterPriority;
  /** Speech speed multiplier. The range depends on the model. */
  speed?: number;
  text: string;
  /** The voice's id in its own provider's catalog. */
  voiceId: string;
  /** Which voice catalog `voiceId` belongs to. */
  voiceProvider: VoiceProvider;
}

export class VoicesService extends IngredientsService<Voice> {
  constructor(token: string) {
    super('voices', token);
  }

  static getInstance(token: string): VoicesService {
    const cached = voiceInstances.get(VoicesService, token);
    if (cached) {
      return cached;
    }

    const instance = new VoicesService(token);
    voiceInstances.set(VoicesService, token, instance);
    return instance;
  }

  /**
   * One page of the provider catalog, cut by the server. Also publishes the
   * page counts alongside the catalog rows.
   */
  async findCatalog(
    params: CatalogFindParams = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<ExternalVoice>> {
    const query: Record<string, unknown> = {};
    if (params.provider) {
      query.provider = params.provider;
    }
    if (params.search) {
      query.search = params.search;
    }
    if (params.sort) {
      query.sort = params.sort;
    }
    if (params.page) {
      query.page = params.page;
    }
    if (params.limit) {
      query.limit = params.limit;
    }

    return this.executeWithErrorHandling(
      'GET /voices/catalog',
      this.instance
        .get<JsonApiResponseDocument>('/catalog', { params: query, signal })
        .then((res) => {
          const items = this.extractCollection<ExternalVoice>(res.data);
          return toPaginatedResponse(items, res.data);
        }),
    );
  }

  /**
   * Text-to-speech. The backend runs the synthesis inline and returns the
   * completed voice ingredient, so there is no websocket phase for this type.
   */
  async generate(params: GenerateVoiceParams): Promise<Voice> {
    return this.executeWithErrorHandling(
      'POST /voices/generate',
      this.instance
        .post<JsonApiResponseDocument>('/generate', {
          ...toSpeechBody(params),
          waitForCompletion: true,
        })
        .then((res) => this.mapOne(res.data)),
    );
  }

  /**
   * The credits `generate` would charge for the same request, without
   * synthesizing anything. The caller shows a refusal itself.
   */
  async quoteSpeech(
    params: GenerateVoiceParams,
    signal?: AbortSignal,
  ): Promise<SpeechGenerationQuote> {
    const config: AxiosRequestConfig & IHttpRequestOptions = {
      handledErrorStatuses: [400, 409, 429, 500, 502, 503, 504],
      signal,
    };
    const response = await this.instance.post<unknown>(
      '/generate/quote',
      toSpeechBody(params),
      config,
    );
    return parseSpeechGenerationQuote(response.data);
  }

  /** One page of the connected ElevenLabs account's voices. */
  async findAccountVoices(
    params: AccountVoicesFindParams = {},
    signal?: AbortSignal,
  ): Promise<ElevenLabsAccountVoicePage> {
    return this.executeWithErrorHandling(
      'GET /voices/elevenlabs/account',
      this.instance
        .get<{ data: ElevenLabsAccountVoicePage }>('/elevenlabs/account', {
          params: {
            ...(params.pageToken ? { pageToken: params.pageToken } : {}),
            ...(params.search ? { search: params.search } : {}),
          },
          signal,
        })
        .then((res) => res.data.data),
    );
  }

  /** Saves an organization reference to a connected-account voice. */
  async importAccountVoice(externalVoiceId: string): Promise<Voice> {
    return this.executeWithErrorHandling(
      'POST /voices/elevenlabs/account/import',
      this.instance
        .post<JsonApiResponseDocument>('/elevenlabs/account/import', {
          externalVoiceId,
        })
        .then((res) => this.mapOne(res.data)),
    );
  }

  /** Lets every brand of the organization use an imported voice. */
  async shareImportedVoice(id: string): Promise<Voice> {
    return this.executeWithErrorHandling(
      `POST /voices/imported/${id}/share`,
      this.instance
        .post<JsonApiResponseDocument>(`/imported/${id}/share`)
        .then((res) => this.mapOne(res.data)),
    );
  }

  /** Removes the local reference; the ElevenLabs voice is untouched. */
  async unlinkImportedVoice(id: string): Promise<Voice> {
    return this.executeWithErrorHandling(
      `DELETE /voices/imported/${id}`,
      this.instance
        .delete<JsonApiResponseDocument>(`/imported/${id}`)
        .then((res) => this.mapOne(res.data)),
    );
  }

  async importCatalogVoices(
    providers?: VoiceProvider[],
  ): Promise<CatalogSyncResult> {
    return this.executeWithErrorHandling(
      'POST /voices/import',
      this.instance
        .post<{ data: CatalogSyncResult }>(
          '/import',
          providers ? { providers } : {},
        )
        .then((res) => res.data.data),
    );
  }

  async patchCatalogVoice(
    id: string,
    data: Partial<
      Pick<ExternalVoice, 'isActive' | 'isDefaultSelectable' | 'isFeatured'>
    >,
  ): Promise<ExternalVoice> {
    return this.executeWithErrorHandling(
      `PATCH /voices/catalog/${id}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/catalog/${id}`, data)
        .then((res) => this.extractResource<ExternalVoice>(res.data)),
    );
  }
}

/** Generation and its quote send the same speech request. */
function toSpeechBody(params: GenerateVoiceParams): Record<string, unknown> {
  return {
    ...(params.model
      ? { model: params.model }
      : {
          autoSelectModel: params.autoSelectModel,
          prioritize: params.prioritize,
        }),
    speed: params.speed,
    text: params.text,
    voiceId: params.voiceId,
    voiceProvider: params.voiceProvider,
  };
}

function parseSpeechGenerationQuote(document: unknown): SpeechGenerationQuote {
  const attributes = readRecord(
    readRecord(readRecord(document).data).attributes,
  );
  const { billingMode, characters, credits } = attributes;
  const modelKey = readString(attributes.modelKey);
  if (
    (billingMode !== 'byok' && billingMode !== 'platform') ||
    typeof characters !== 'number' ||
    typeof credits !== 'number' ||
    !Number.isSafeInteger(credits) ||
    credits < 0 ||
    !modelKey
  )
    throw new Error('Speech quote response is malformed');
  return { billingMode, characters, credits, modelKey };
}
