import type { ContentRunStatus } from '@genfeedai/contracts';
import type {
  BrandRemixRunView,
  CreateBrandRemixRun,
  PreparePausedMetaCampaignDraft,
  ReviseBrandRemixRun,
  StartBrandRemixRun,
  SubmitBrandRemixRunForReview,
} from '@genfeedai/contracts/api-types/contracts';
import {
  type BrandRemixRunListQuery,
  type BrandRemixRunSummary,
  brandRemixRunSummarySchema,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-run-summary.contract';
import type {
  AttachBrandRemixAnalysisSource,
  ControlBrandRemixScenes,
  ExecuteBrandRemixScenes,
  QuoteBrandRemixScenes,
} from '@genfeedai/contracts/api-types/contracts/brand-remix-scene.contract';
import {
  type QuoteStoryboardARoll,
  type RenderStoryboardARoll,
  type StoryboardARollQuote,
  type StoryboardLongFormAssembly,
  type StoryboardLongFormEstimate,
  type StoryboardPresenterTrack,
  storyboardARollQuoteSchema,
  storyboardLongFormAssemblySchema,
  storyboardLongFormEstimateSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-a-roll.contract';
import {
  type QuoteStoryboardAssets,
  type StartStoryboardAssets,
  type StoryboardAssetQuote,
  storyboardAssetQuoteSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-asset-bible.contract';
import {
  type ReplaceStoryboardCharacter,
  type StoryboardCharacterOperationReceipt,
  type StoryboardCharacterReplacement,
  type StoryboardCharacterReplacements,
  storyboardCharacterOperationReceiptSchema,
  storyboardCharacterReplacementSchema,
  storyboardCharacterReplacementsSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-character-replace.contract';
import type { UpdateStoryboardPlan } from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type { ReverseStoryboardPlan } from '@genfeedai/contracts/api-types/contracts/storyboard-reference-analysis.contract';
import type {
  ControlStoryboardRun,
  CreateStoryboardRun,
  DraftStoryboardPlan,
  StoryboardRun,
  TranslateStoryboardRun,
  UpdateStoryboardSource,
} from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import {
  type StoryboardRunCapabilities,
  storyboardRunCapabilitiesSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-run-capabilities.contract';
import {
  type CancelStoryboardRun,
  type CreateStoryboardRunQuote,
  type ExecuteStoryboardRun,
  type ResumeStoryboardRun,
  type StoryboardRunQuote,
  storyboardRunQuoteSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-run-quote.contract';
import {
  type ListStoryboardRuns,
  type StoryboardRunSummary,
  storyboardRunSummarySchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-run-summary.contract';
import {
  type QuoteStoryboardShotRenders,
  type StartStoryboardShotRenders,
  type StoryboardShotRenderQuote,
  storyboardShotRenderQuoteSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-shot-render.contract';
import {
  type StoryboardSlideshowPost,
  storyboardSlideshowPostSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-slideshow-tool.contract';
import {
  type GenerateStoryboardStills,
  type QuoteStoryboardStills,
  type StoryboardStillQuote,
  storyboardStillQuoteSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-still.contract';
import type {
  ContentRunBrief,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import type {
  ContentRunAnalyticsSummary,
  ContentRunPublishContext,
  ContentRunRecommendation,
  ContentRunVariant,
} from '@genfeedai/contracts/interfaces/content/content-run.interface';
import type { IHttpRequestOptions } from '@genfeedai/contracts/interfaces/utils/http-request-options.interface';
import {
  deserializeLegacyStoryboardRunDocument,
  deserializeStoryboardRunDocument,
} from '@services/content/content-run-document';
import { isExpectedStoryboardSaveConflict } from '@services/content/storyboard-save-conflict';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import { toPaginatedResponse } from '@services/core/paginated-response';
import type { AxiosRequestConfig } from 'axios';

export interface CreateResearchBriefRunInput {
  angle?: string;
  audience?: string;
  authorHandle?: string;
  callToAction?: string;
  channelFit?: string;
  confidence?: number;
  contentType?: string;
  evidence?: string[];
  hypothesis?: string;
  matchedTrends?: string[];
  metrics?: Record<string, unknown>;
  platform: string;
  risk?: string;
  sourceContentId?: string;
  sourceReferenceId?: string;
  sourceUrl?: string;
  text?: string;
  title?: string;
  trendId: string;
  trendTopic: string;
}

export interface ContentRunRecord {
  analyticsSummary?: ContentRunAnalyticsSummary;
  brandId?: string;
  brief?: ContentRunBrief;
  createdAt?: string;
  creditsUsed?: number;
  duration?: number;
  error?: string;
  id: string;
  input?: Record<string, unknown>;
  organizationId: string;
  output?: unknown;
  publish?: ContentRunPublishContext;
  recommendations?: ContentRunRecommendation[];
  skillSlug?: string;
  source?: string;
  status?: string;
  updatedAt?: string;
  variants?: ContentRunVariant[];
}

export interface ListContentRunsFilters {
  /** Page size; the API bounds it and defaults to one page when omitted. */
  limit?: number;
  /** 1-based server page. Totals are published for `<AutoPagination />`. */
  page?: number;
  search?: string;
  skillSlug?: string;
  status?: ContentRunStatus;
}

const STORYBOARD_PRESENTER_PATHS: Record<StoryboardPresenterTrack, string> = {
  aRoll: 'a-roll',
  animatic: 'animatic',
};

export class ContentRunsService extends HTTPBaseService {
  constructor(token: string) {
    super(EnvironmentService.apiEndpoint, token);
  }

  static getInstance(token: string): ContentRunsService {
    return HTTPBaseService.getBaseServiceInstance(
      ContentRunsService,
      token,
    ) as ContentRunsService;
  }

  async getStoryboardRunCapabilities(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRunCapabilities> {
    const response = await this.instance.get<StoryboardRunCapabilities>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/capabilities`,
      { signal },
    );
    return storyboardRunCapabilitiesSchema.parse(response.data);
  }

  async listStoryboardCharacterReplacements(
    brandId: string,
    runId: string,
    shotId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardCharacterReplacements> {
    const response = await this.instance.get<StoryboardCharacterReplacements>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(shotId)}/character-replacements`,
      { signal },
    );
    return storyboardCharacterReplacementsSchema.parse(response.data);
  }

  async getStoryboardCharacterReplacementStatus(
    brandId: string,
    runId: string,
    shotId: string,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardCharacterOperationReceipt> {
    const response =
      await this.instance.get<StoryboardCharacterOperationReceipt>(
        `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(shotId)}/character-replacements/${encodeURIComponent(operationId)}`,
        { signal },
      );
    return storyboardCharacterOperationReceiptSchema.parse(response.data);
  }

  async replaceStoryboardCharacter(
    brandId: string,
    runId: string,
    shotId: string,
    input: ReplaceStoryboardCharacter,
    signal?: AbortSignal,
  ): Promise<StoryboardCharacterReplacement> {
    const response = await this.instance.post<StoryboardCharacterReplacement>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(shotId)}/character-replacement`,
      input,
      { signal },
    );
    return storyboardCharacterReplacementSchema.parse(response.data);
  }

  async quoteStoryboardRun(
    brandId: string,
    runId: string,
    input: CreateStoryboardRunQuote,
  ): Promise<StoryboardRunQuote> {
    const response = await this.instance.post<StoryboardRunQuote>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/quotes`,
      input,
    );
    return storyboardRunQuoteSchema.parse(response.data);
  }
  async executeStoryboardRun(
    brandId: string,
    runId: string,
    input: ExecuteStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/execute`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }
  async cancelStoryboardRun(
    brandId: string,
    runId: string,
    input: CancelStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/cancel`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }
  async resumeStoryboardRun(
    brandId: string,
    runId: string,
    input: ResumeStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/resume`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async createStoryboardRun(
    brandId: string,
    input: CreateStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async updateStoryboardPlan(
    brandId: string,
    runId: string,
    input: UpdateStoryboardPlan,
  ): Promise<StoryboardRun> {
    const config: AxiosRequestConfig & IHttpRequestOptions = {
      handlesErrorResponse: (response) =>
        isExpectedStoryboardSaveConflict(response, input.expectedRevision),
    };
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/plan`,
      input,
      config,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async resetStoryboardPlan(
    brandId: string,
    runId: string,
    input: ControlStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/plan/reset`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async approveStoryboardPlan(
    brandId: string,
    runId: string,
    input: ControlStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/plan/approve`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async draftStoryboardPlan(
    brandId: string,
    runId: string,
    input: DraftStoryboardPlan,
  ): Promise<{ notice?: string; run: StoryboardRun }> {
    const response = await this.instance.post<
      JsonApiResponseDocument & { meta?: { notice?: string } }
    >(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/plan/draft`,
      input,
    );
    // `notice` is set when the plan was written without the brand's own rules.
    return {
      notice: response.data.meta?.notice,
      run: deserializeStoryboardRunDocument(response.data),
    };
  }

  /** Reverse engineers a Library video or image into the plan's shots (#10578). */
  async reverseStoryboardPlan(
    brandId: string,
    runId: string,
    input: ReverseStoryboardPlan,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/plan/reverse`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async quoteStoryboardStills(
    brandId: string,
    runId: string,
    input: QuoteStoryboardStills,
  ): Promise<StoryboardStillQuote> {
    const response = await this.instance.post<StoryboardStillQuote>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/stills/quote`,
      input,
    );
    return storyboardStillQuoteSchema.parse(response.data);
  }

  async generateStoryboardStills(
    brandId: string,
    runId: string,
    input: GenerateStoryboardStills,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/stills`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async reconcileStoryboardStills(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/stills/reconcile`,
      {},
      { signal },
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  /** Prices a draft or final video render of approved shots. */
  async quoteStoryboardShotRenders(
    brandId: string,
    runId: string,
    input: QuoteStoryboardShotRenders,
  ): Promise<StoryboardShotRenderQuote> {
    const response = await this.instance.post<StoryboardShotRenderQuote>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/renders/quote`,
      input,
    );
    return storyboardShotRenderQuoteSchema.parse(response.data);
  }

  async startStoryboardShotRenders(
    brandId: string,
    runId: string,
    input: StartStoryboardShotRenders,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/renders`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async reconcileStoryboardShotRenders(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/renders/reconcile`,
      {},
      { signal },
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  /** Prices one asset bible generation call (#9616). Spends nothing. */
  async quoteStoryboardAssets(
    brandId: string,
    runId: string,
    input: QuoteStoryboardAssets,
  ): Promise<StoryboardAssetQuote> {
    const response = await this.instance.post<StoryboardAssetQuote>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/assets/quote`,
      input,
    );
    return storyboardAssetQuoteSchema.parse(response.data);
  }

  async startStoryboardAssets(
    brandId: string,
    runId: string,
    input: StartStoryboardAssets,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/assets`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async reconcileStoryboardAssets(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/assets/reconcile`,
      {},
      { signal },
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  /** The presenter render (`aRoll`) or its cheap spoken draft (`animatic`). */
  async quoteStoryboardPresenter(
    brandId: string,
    runId: string,
    track: StoryboardPresenterTrack,
    input: QuoteStoryboardARoll,
  ): Promise<StoryboardARollQuote> {
    const response = await this.instance.post<StoryboardARollQuote>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/${STORYBOARD_PRESENTER_PATHS[track]}/quote`,
      input,
    );
    return storyboardARollQuoteSchema.parse(response.data);
  }

  /** Everything the long-form video still costs, before any spend. */
  async estimateStoryboardLongForm(
    brandId: string,
    runId: string,
    input: QuoteStoryboardARoll,
    signal?: AbortSignal,
  ): Promise<StoryboardLongFormEstimate> {
    const response = await this.instance.post<StoryboardLongFormEstimate>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/long-form/estimate`,
      input,
      { signal },
    );
    return storyboardLongFormEstimateSchema.parse(response.data);
  }

  /** One draft post from an approved slideshow; nothing is scheduled or published. */
  async createStoryboardSlideshowPost(
    brandId: string,
    runId: string,
    input: ControlStoryboardRun,
  ): Promise<StoryboardSlideshowPost> {
    const response = await this.instance.post<StoryboardSlideshowPost>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/slideshow/post`,
      input,
    );
    return storyboardSlideshowPostSchema.parse(response.data);
  }

  /** A new storyboard with the long-form script in another language. */
  async translateStoryboardLongForm(
    brandId: string,
    runId: string,
    input: TranslateStoryboardRun,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/long-form/translations`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async renderStoryboardPresenter(
    brandId: string,
    runId: string,
    track: StoryboardPresenterTrack,
    input: RenderStoryboardARoll,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/${STORYBOARD_PRESENTER_PATHS[track]}`,
      input,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  /** Records finished presenter and animatic renders. */
  async reconcileStoryboardPresenter(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRun> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/a-roll/reconcile`,
      {},
      { signal },
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async assembleStoryboardLongForm(
    brandId: string,
    runId: string,
    track: StoryboardPresenterTrack,
  ): Promise<StoryboardLongFormAssembly> {
    const response = await this.instance.post<StoryboardLongFormAssembly>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/${track === 'aRoll' ? 'long-form' : 'animatic'}/assemble`,
      {},
    );
    return storyboardLongFormAssemblySchema.parse(response.data);
  }

  async updateStoryboardSource(
    brandId: string,
    runId: string,
    input: UpdateStoryboardSource,
  ): Promise<StoryboardRun> {
    const config: AxiosRequestConfig & IHttpRequestOptions = {
      handlesErrorResponse: (response) =>
        isExpectedStoryboardSaveConflict(response, input.expectedRevision),
    };
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}/source`,
      input,
      config,
    );
    return deserializeStoryboardRunDocument(response.data);
  }

  async getStoryboardRun(
    brandId: string,
    runId: string,
    signal?: AbortSignal,
  ): Promise<StoryboardRun> {
    // An empty id would request the run list (`/storyboard-runs/`), which is
    // not a storyboard document.
    if (!runId) throw new TypeError('A storyboard run id is required.');
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs/${encodeURIComponent(runId)}`,
      { signal },
    );
    return deserializeStoryboardRunDocument(response.data);
  }
  async listStoryboardRuns(
    brandId: string,
    query: ListStoryboardRuns,
    signal?: AbortSignal,
  ): Promise<StoryboardRunSummary[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/brands/${encodeURIComponent(brandId)}/storyboard-runs`,
      { params: query, signal },
    );
    return deserializeCollection<StoryboardRunSummary>(response.data).map(
      (summary) => storyboardRunSummarySchema.parse(summary),
    );
  }

  async list(
    brandId: string,
    filters: ListContentRunsFilters = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<ContentRunRecord>> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/brands/${brandId}/content-runs`,
      {
        params: {
          ...(filters.limit ? { limit: filters.limit } : {}),
          ...(filters.page ? { page: filters.page } : {}),
          ...(filters.search ? { search: filters.search } : {}),
          ...(filters.skillSlug ? { skillSlug: filters.skillSlug } : {}),
          ...(filters.status ? { status: filters.status } : {}),
        },
        signal,
      },
    );
    return toPaginatedResponse(
      deserializeCollection<ContentRunRecord>(response.data),
      response.data,
    );
  }

  async createResearchBriefRun(
    brandId: string,
    input: CreateResearchBriefRunInput,
  ): Promise<ContentRunRecord> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${brandId}/content-runs/briefs`,
      input,
    );

    return deserializeResource<ContentRunRecord>(response.data);
  }

  async createBrandRemixRun(
    brandId: string,
    input: CreateBrandRemixRun,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/brands/${brandId}/content-runs/remixes`,
      input,
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async listBrandRemixRuns(
    brandId: string,
    query: BrandRemixRunListQuery,
    signal?: AbortSignal,
  ): Promise<BrandRemixRunSummary[]> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/brands/${brandId}/content-runs/remixes`,
      {
        params: {
          limit: query.limit,
          page: query.page,
          ...(query.search ? { search: query.search } : {}),
        },
        signal,
      },
    );

    return deserializeCollection<BrandRemixRunSummary>(response.data).map(
      (summary) => brandRemixRunSummarySchema.parse(summary),
    );
  }

  async findBrandRemixRun(
    runId: string,
    signal?: AbortSignal,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix`,
      { signal },
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async reviseBrandRemixRun(
    runId: string,
    input: ReviseBrandRemixRun,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix`,
      input,
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async startBrandRemixRun(
    runId: string,
    input: StartBrandRemixRun,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/start`,
      input,
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async submitBrandRemixRunForReview(
    runId: string,
    input: SubmitBrandRemixRunForReview,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/review`,
      input,
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async prepareBrandRemixPausedDraft(
    runId: string,
    input: PreparePausedMetaCampaignDraft,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/paid-draft`,
      input,
    );

    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async attachBrandRemixAnalysisSource(
    runId: string,
    input: AttachBrandRemixAnalysisSource,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/scenes/source`,
      input,
    );
    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async quoteBrandRemixScenes(
    runId: string,
    input: QuoteBrandRemixScenes,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/scenes/quote`,
      input,
    );
    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async executeBrandRemixScenes(
    runId: string,
    input: ExecuteBrandRemixScenes,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/scenes/execute`,
      input,
    );
    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async cancelBrandRemixScenes(
    runId: string,
    input: ControlBrandRemixScenes,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/scenes/cancel`,
      input,
    );
    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async resumeBrandRemixScenes(
    runId: string,
    input: ControlBrandRemixScenes,
  ): Promise<BrandRemixRunView> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix/scenes/resume`,
      input,
    );
    return deserializeLegacyStoryboardRunDocument(response.data);
  }

  async findOne(
    runId: string,
    signal?: AbortSignal,
  ): Promise<ContentRunRecord> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/content-runs/${runId}`,
      { signal },
    );

    return deserializeResource<ContentRunRecord>(response.data);
  }

  async analyzeRecommendations(runId: string): Promise<ContentRunRecord> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/recommendations`,
    );

    return deserializeResource<ContentRunRecord>(response.data);
  }

  async createRemixPack(runId: string): Promise<ContentRunRecord> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `/content-runs/${runId}/remix-pack`,
    );

    return deserializeResource<ContentRunRecord>(response.data);
  }
}
