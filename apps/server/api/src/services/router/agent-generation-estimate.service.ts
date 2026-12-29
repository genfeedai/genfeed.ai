import {
  buildFalImageQuoteProviderInput,
  buildImageQuoteProviderInput,
} from '@api/collections/images/services/image-generation-prompt-settings.util';
import {
  isNativeImageBatch,
  resolveImageBillableOutputs,
  resolveImageGenerationProvider,
} from '@api/collections/images/services/image-generation-provider.util';
import { fitMaiImageSize } from '@api/collections/images/services/providers/mai-image-fal-input.util';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { getFalEndpointFromModelKey } from '@api/collections/models/utils/model-key.util';
import { hasOnlyNativeSound } from '@api/collections/models/utils/native-sound.util';
import { prepareFalVideoDispatch } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import {
  type KleinGrants,
  KleinPictureError,
} from '@api/helpers/utils/credits/klein-reference.util';
import { replicateUsageBounds } from '@api/helpers/utils/credits/replicate-usage.util';
import { buildVideoQuoteSelectors } from '@api/helpers/utils/credits/video-quote-selectors.util';
import { isImageToVideoRequest } from '@api/helpers/utils/generation-defaults/generation-defaults.util';
import { FalSchemaFamily } from '@api/services/integrations/fal/services/fal-contract';
import { readDurations } from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import {
  hasProviderVideoDurationRule,
  normalizeProviderVideoDuration,
} from '@api/services/prompt-builder/builders/replicate/provider-video-duration.util';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { RouterService } from '@api/services/router/router.service';
import { VideoLengthUnavailableException } from '@api/services/router/video-length-unavailable.exception';
import { ModelCategory } from '@genfeedai/contracts';
import {
  DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_ASPECT_RATIO,
  DEFAULT_AGENT_VIDEO_DURATION_SECONDS,
  FLUX_3_RESOLUTIONS,
  IMAGE_EDIT_QUALITY,
  isFlux3ImageModel,
  isFlux3Resolution,
  isMaiImageEditModel,
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
  resolveAgentGenerationDimensions,
  resolveDefaultImageEditModel,
} from '@genfeedai/contracts/constants';
import {
  type AgentGenerationQuote,
  AgentGenerationQuoteUnavailableReason,
  type AgentGenerationQuoteInput as GenerationInput,
  type ModelBillableQuoteSnapshot,
} from '@genfeedai/contracts/interfaces';
import {
  getDefaultVideoResolution,
  getFixedVideoResolution,
  getVideoResolutionsByModel,
} from '@genfeedai/helpers/media/video-resolution/video-resolution.helper';
import { isAutoStudioModelKey } from '@genfeedai/pricing';
import type { Model } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';

import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

// The HTTP controller binds these grants after checking the actor and active brand.
type AgentGenerationQuoteInput = GenerationInput & {
  kleinGrants?: KleinGrants;
};

const SEEDANCE_MODEL_PATTERN =
  /^(?:bytedance\/seedance-|fal-ai\/bytedance\/seedance\/)/;

/** The longest clip a stored provider schema lists, or undefined when it lists none. */
function longestSchemaDuration(schema: unknown): number | undefined {
  const properties = isRecord(schema) ? schema.properties : undefined;
  const duration = isRecord(properties) ? properties.duration : undefined;
  const durations = isRecord(duration) ? readDurations(duration) : [];
  return durations.length > 0 ? Math.max(...durations) : undefined;
}

/**
 * Server-side only, never taken from a request body: `isAllowlistSkipped`
 * quotes a model the platform chose, so the organization's enabled-model list
 * does not apply. `maxCredits` makes Auto pass over models that cost more for
 * the next one that fits; when none fits it returns the cheapest quote found,
 * which the caller must still compare with its budget. A named model is never
 * swapped.
 */
export interface AgentGenerationEstimateOptions {
  isAllowlistSkipped?: boolean;
  maxCredits?: number;
}

export type PreparedAgentGenerationQuote = AgentGenerationQuote & {
  snapshot?: ModelBillableQuoteSnapshot;
};

type VideoEstimateModel = Pick<Model, 'provider'> &
  Partial<
    Pick<
      Model,
      | 'endpoint'
      | 'hasAudioToggle'
      | 'hasSpeech'
      | 'providerInputSchema'
      | 'providerSchemaFamily'
    >
  >;

const QUOTE_STAND_IN_IMAGE = 'https://quote.invalid/start-image.png';

/**
 * Video models whose builder refuses to run without a source image (and audio
 * for the avatar). Their tariff is by duration and resolution, so a quote
 * builds with these stand-ins; they are never fetched or sent to a provider.
 */
const VIDEO_QUOTE_STAND_INS: Readonly<
  Record<string, { audioUrl?: string; references: string[] }>
> = {
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_AVATAR_V2]: {
    audioUrl: 'https://quote.invalid/audio.mp3',
    references: ['https://quote.invalid/portrait.png'],
  },
  [MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V2_1]: {
    references: [QUOTE_STAND_IN_IMAGE],
  },
  [MODEL_KEYS.REPLICATE_WAN_VIDEO_WAN_2_2_I2V_FAST]: {
    references: [QUOTE_STAND_IN_IMAGE],
  },
};

/** Models Auto may skip as unpriceable before it reports the price unavailable. */
const MAX_AUTO_PRICING_ATTEMPTS = 8;

/** Models Auto may price while looking for one that fits a credit limit. */
const MAX_AUTO_BUDGET_ATTEMPTS = 50;

function unavailableQuote(
  unavailableReason: AgentGenerationQuoteUnavailableReason,
  modelKey: string | null = null,
  unavailableDetail?: string,
): AgentGenerationQuote {
  return {
    credits: null,
    isAvailable: false,
    modelKey,
    ...(unavailableDetail ? { unavailableDetail } : {}),
    unavailableReason,
  };
}

/**
 * The requested resolution in the catalogue's spelling, matched in any case as
 * dispatch does; undefined when the model does not offer it. A model without a
 * resolution table or a known fixed size keeps the request as sent.
 */
function matchVideoResolution(
  modelKey: string,
  requested: string,
): string | undefined {
  const supported = listVideoResolutions(modelKey);
  if (supported.length === 0) return requested;
  return supported.find(
    (value) => value.toLowerCase() === requested.toLowerCase(),
  );
}

function listVideoResolutions(modelKey: string): string[] {
  const fixed = getFixedVideoResolution(modelKey);
  if (fixed) return [fixed];
  return getVideoResolutionsByModel(modelKey).map(({ value }) => value);
}

function isPricingUnresolved(error: unknown): boolean {
  if (!(error instanceof ServiceUnavailableException)) return false;
  const response = error.getResponse();
  return (
    typeof response === 'object' &&
    response !== null &&
    'code' in response &&
    response.code === 'PRICING_UNAVAILABLE'
  );
}

/**
 * #4672 Manual-mode review card estimate, #4813 billing parity. Resolves the
 * concrete, organization-enabled model the Agent's request would actually use
 * (the same `RouterService.selectModel` auto-selection the real generation
 * call makes) and prices it through the very calculator
 * `ImageGenerationCreditsService` / `VideoGenerationCreditsService` reserve
 * with: actual execution dimensions, exact reviewed selectors, request/output
 * quantities and the same frozen tariff admission uses.
 *
 * Invalid output counts reject. An unresolvable model, missing pricing, or
 * any registry error surfaces as `isAvailable: false` so the review card
 * renders as unavailable and prevents generation until a current quote exists.
 * Quoting never debits credits and never contacts a generation provider.
 */
@Traced()
@Injectable()
export class AgentGenerationEstimateService {
  constructor(
    private readonly routerService: RouterService,
    private readonly modelRegistrationService: ModelRegistrationService,
    private readonly logger: LoggerService,
    private readonly modelCreditQuote: ModelCreditQuoteService,
    private readonly promptBuilderService: PromptBuilderService,
    private readonly mediaTaskModel: MediaTaskModelService,
  ) {}

  async estimate(
    input: AgentGenerationQuoteInput,
    options?: AgentGenerationEstimateOptions,
  ): Promise<AgentGenerationQuote> {
    const { snapshot: _snapshot, ...quote } = await this.estimateWithSnapshot(
      input,
      options,
    );
    return quote;
  }

  /** Server-only consent preparation; the public estimate omits tariff evidence. */
  async estimateWithSnapshot(
    input: AgentGenerationQuoteInput,
    options: AgentGenerationEstimateOptions = {},
  ): Promise<PreparedAgentGenerationQuote> {
    if (
      input.outputs !== undefined &&
      (!Number.isInteger(input.outputs) ||
        input.outputs < 1 ||
        input.outputs > 8)
    ) {
      throw new BadRequestException(
        'Outputs must be an integer between 1 and 8.',
      );
    }
    const isEdit = input.category === 'image-edit';
    const category = this.resolveCategory(input);
    // A saved default is a named model: it needs no prompt and is never
    // swapped for a cheaper or better-priced one.
    let savedModelKey: string | undefined;
    try {
      savedModelKey = await this.resolveSavedModelKey(input);
    } catch (error: unknown) {
      return this.unavailableFromError(error, input);
    }
    // Prompt routing is image/video only. Music Auto resolves the registry
    // default, the same way an edit default does, with no prompt.
    if (
      !input.modelKey &&
      !savedModelKey &&
      !isEdit &&
      input.category !== 'music' &&
      !input.prompt?.trim()
    ) {
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.INSUFFICIENT_INPUT,
      );
    }
    const isAuto =
      !input.modelKey &&
      !savedModelKey &&
      !isEdit &&
      input.category !== 'music';
    const maxCredits = isAuto
      ? (options.maxCredits ?? Number.POSITIVE_INFINITY)
      : Number.POSITIVE_INFINITY;
    const maxAttempts = Number.isFinite(maxCredits)
      ? MAX_AUTO_BUDGET_ATTEMPTS
      : MAX_AUTO_PRICING_ATTEMPTS;
    let firstRefused: PreparedAgentGenerationQuote | undefined;
    const skipped: string[] = [];
    let cheapest: PreparedAgentGenerationQuote | undefined;
    // Auto must land on a model that quotes: one the router ranks first but
    // the exact tariff cannot price, or a video model without the requested
    // resolution, is skipped for the next, never reported as the answer while
    // a priced model exists.
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let modelKey: string;
      let resolution = input.resolution;
      try {
        if (savedModelKey) {
          modelKey = savedModelKey;
        } else {
          const routed = await this.resolveModel(input, category, skipped);
          modelKey = routed.key;
          resolution ??= routed.resolution;
        }
      } catch (error: unknown) {
        if (skipped.length > 0) break;
        return this.unavailableFromError(error, input);
      }
      // A router that ignores the exclusion would only price the same row again.
      if (skipped.includes(modelKey)) break;
      const quote = await this.estimateModel(
        { ...input, resolution },
        category,
        modelKey,
        options,
      );
      if (
        quote.isAvailable &&
        quote.credits !== null &&
        quote.credits > maxCredits
      ) {
        if (!cheapest || quote.credits < (cheapest.credits ?? Infinity))
          cheapest = quote;
        skipped.push(modelKey);
        continue;
      }
      if (cheapest && !quote.isAvailable) {
        skipped.push(modelKey);
        continue;
      }
      const canTryNextModel =
        quote.unavailableReason ===
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED ||
        (input.category === 'video' &&
          quote.unavailableReason ===
            AgentGenerationQuoteUnavailableReason.MISSING_SETTING);
      if (!isAuto || quote.isAvailable || !canTryNextModel) return quote;
      firstRefused ??= { ...quote, modelKey };
      skipped.push(modelKey);
    }
    if (cheapest) return cheapest;
    // Every candidate Auto tried was refused: report the first, the one the
    // user would have been sent to.
    return (
      firstRefused ??
      unavailableQuote(AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED)
    );
  }

  private async estimateModel(
    input: AgentGenerationQuoteInput,
    category: ModelCategory,
    modelKey: string,
    options: AgentGenerationEstimateOptions,
  ): Promise<PreparedAgentGenerationQuote> {
    try {
      const model = await this.loadAvailableModel(
        modelKey,
        category,
        input,
        options,
      );
      if (!model) {
        return unavailableQuote(
          AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
          modelKey.startsWith('crun/') ? modelKey : null,
        );
      }
      // A prepared video already carries the resolution its provider takes.
      const resolution =
        input.category === 'video' && input.resolution && !input.preparedVideo
          ? matchVideoResolution(modelKey, input.resolution)
          : input.resolution;
      if (input.resolution && !resolution) {
        const supported = listVideoResolutions(modelKey).join(', ');
        return unavailableQuote(
          AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
          modelKey,
          `This model does not support the requested resolution; use one of ${supported}.`,
        );
      }
      return await this.quoteModelWithAutoVideoDefaults(
        { ...input, resolution },
        modelKey,
        model,
      );
    } catch (error: unknown) {
      return this.unavailableFromError(error, input, modelKey);
    }
  }

  /**
   * An Auto video quote carries no resolution or audio, yet the model Auto
   * picks may need both to be priced. When it cannot be priced as asked, retry
   * with what Studio submits for a named model (default resolution, no audio).
   * A named model is never changed, and a model that prices as asked is not.
   */
  private async quoteModelWithAutoVideoDefaults(
    input: AgentGenerationQuoteInput,
    modelKey: string,
    model: VideoEstimateModel,
  ): Promise<PreparedAgentGenerationQuote> {
    const isAutoVideo = input.category === 'video' && !input.modelKey;
    if (!isAutoVideo) return this.quoteModel(input, modelKey, model);
    const asked = await this.quoteModel(input, modelKey, model).catch(
      (error: unknown) => {
        if (!isPricingUnresolved(error)) throw error;
        return undefined;
      },
    );
    if (asked?.isAvailable) return asked;
    return this.quoteModel(
      {
        ...input,
        isAudioEnabled: input.isAudioEnabled ?? false,
        resolution: input.resolution ?? getDefaultVideoResolution(modelKey),
      },
      modelKey,
      model,
    );
  }

  private resolveCategory(input: AgentGenerationQuoteInput): ModelCategory {
    if (input.category === 'video') return ModelCategory.VIDEO;
    if (input.category === 'music') return ModelCategory.MUSIC;
    return input.category === 'image-edit'
      ? ModelCategory.IMAGE_EDIT
      : ModelCategory.IMAGE;
  }

  /** The default dispatch would run when the request names no model and no Auto. */
  private async resolveSavedModelKey(
    input: AgentGenerationQuoteInput,
  ): Promise<string | undefined> {
    if (input.modelKey || input.autoSelectModel) return undefined;
    const isImageToVideo =
      input.category === 'video' &&
      isImageToVideoRequest({ references: input.referenceUrls });
    const saved = await this.mediaTaskModel.savedDefault(
      isImageToVideo ? 'image-to-video' : input.category,
      {
        brandId: input.brandId,
        hasImageInput:
          input.hasImageInput ?? Boolean(input.referenceUrls?.length),
        organizationId: input.organizationId,
        threadId: input.threadId,
        userId: input.userId,
      },
    );
    return saved && input.category === 'image-edit'
      ? this.resolveImageEditModelKey(saved, input)
      : saved;
  }

  /** The editor dispatch moves to when the default cannot honour a control. */
  private resolveImageEditModelKey(
    defaultModelKey: string,
    input: AgentGenerationQuoteInput,
  ): string {
    return resolveDefaultImageEditModel(defaultModelKey, {
      outputs: input.outputs,
      size: input.editSize,
    });
  }

  /** The model to price, and the resolution when Auto chose one too. */
  private async resolveModel(
    input: AgentGenerationQuoteInput,
    category: ModelCategory,
    excludedModelKeys: readonly string[] = [],
  ): Promise<{ key: string; resolution?: string }> {
    if (input.category === 'music' && isAutoStudioModelKey(input.modelKey)) {
      return this.routerService.resolveModelKey({
        category,
        organizationId: input.organizationId,
      });
    }
    if (input.modelKey) return { key: input.modelKey };
    if (input.category === 'image-edit') {
      const { key } = await this.routerService.resolveModelKey({
        category,
        organizationId: input.organizationId,
      });
      return { key: this.resolveImageEditModelKey(key, input) };
    }
    const { modelDetails, resolution } = await this.routerService.selectModel({
      category,
      duration: input.duration,
      excludedModelKeys,
      hasImageInput:
        input.hasImageInput ??
        (input.referenceUrls ? input.referenceUrls.length > 0 : undefined),
      organizationId: input.organizationId,
      outputs: input.outputs,
      prioritize: input.prioritize,
      prompt: input.prompt ?? '',
      requiresEndFrame: input.requiresEndFrame,
      resolution: input.category === 'video' ? input.resolution : undefined,
      speech: input.speech,
    });
    return { key: modelDetails.key, resolution };
  }

  /** The organization's active model for this category, or null when it cannot be quoted. */
  private async loadAvailableModel(
    modelKey: string,
    category: ModelCategory,
    input: AgentGenerationQuoteInput,
    options: AgentGenerationEstimateOptions,
  ) {
    if (modelKey.startsWith('crun/')) return null;
    let model: Awaited<
      ReturnType<ModelRegistrationService['validateModelForOrg']>
    >;
    try {
      model = await this.modelRegistrationService.validateModelForOrg(
        modelKey,
        input.organizationId,
        ...(options.isAllowlistSkipped ? [{ isAllowlistSkipped: true }] : []),
      );
    } catch (error: unknown) {
      // The registry rejects an unknown, foreign or not-enabled model by throwing.
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      )
        return null;
      throw error;
    }
    const isUsable =
      model &&
      model.key === modelKey &&
      model.category === category &&
      model.isActive &&
      !model.isDeleted &&
      (!model.organizationId || model.organizationId === input.organizationId);
    return isUsable ? model : null;
  }

  private async quoteModel(
    input: AgentGenerationQuoteInput,
    modelKey: string,
    model: VideoEstimateModel,
  ): Promise<PreparedAgentGenerationQuote> {
    if (input.category === 'music')
      return this.quoteMusic(input, modelKey, model);
    const isVideo = input.category === 'video';
    // Admission sends such a model with sound on, so the quote never says off.
    if (isVideo && hasOnlyNativeSound(modelKey, model))
      input = { ...input, isAudioEnabled: true };
    const requestedDimensions =
      input.dimensions ??
      (input.width !== undefined && input.height !== undefined
        ? { height: input.height, width: input.width }
        : undefined) ??
      resolveAgentGenerationDimensions(
        input.aspectRatio,
        isVideo
          ? DEFAULT_AGENT_VIDEO_ASPECT_RATIO
          : DEFAULT_AGENT_IMAGE_ASPECT_RATIO,
      );
    // Admission bills a MAI-Image edit at the size fal renders, so the estimate
    // prices that size and not the raw source size.
    const dimensions = isMaiImageEditModel(modelKey)
      ? fitMaiImageSize(requestedDimensions)
      : requestedDimensions;
    const provider = isVideo
      ? model.provider
      : resolveImageGenerationProvider(modelKey, model.provider);
    if (!provider)
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
      );
    const outputs = isVideo
      ? (input.outputs ?? 1)
      : resolveImageBillableOutputs(provider, input.outputs ?? 1);
    const isBatchSupported = isVideo
      ? Boolean(MODEL_OUTPUT_CAPABILITIES[modelKey]?.isBatchSupported)
      : isNativeImageBatch(modelKey, provider);
    const fluxSettingError = isFlux3ImageModel(modelKey)
      ? this.fluxSettingError(input, outputs)
      : undefined;
    if (fluxSettingError)
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
        null,
        fluxSettingError,
      );
    const quote = await this.modelCreditQuote.quoteSnapshotByKey(modelKey, {
      ...(input.kleinGrants ? { kleinGrants: input.kleinGrants } : {}),
      ...dimensions,
      organizationId: input.organizationId,
      provider,
      outputs,
      requests: isBatchSupported ? 1 : outputs,
      ...(await this.buildPricedFields(
        input,
        modelKey,
        dimensions,
        outputs,
        model,
        provider,
      )),
    });
    const credits = quote.credits;
    return Number.isFinite(credits) && credits >= 0
      ? {
          credits,
          isAvailable: true,
          modelKey,
          snapshot: quote,
          ...replicateUsageBounds(quote),
        }
      : unavailableQuote(
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
          modelKey,
        );
  }

  /** FLUX.3 admits one output, a native resolution and no quality tier. */
  private fluxSettingError(
    input: AgentGenerationQuoteInput,
    outputs: number,
  ): string | undefined {
    if (outputs !== 1)
      return 'FLUX.3 returns one image per request; set outputs to 1.';
    if (!isFlux3Resolution(input.resolution ?? '1k'))
      return `FLUX.3 resolution must be one of ${FLUX_3_RESOLUTIONS.join(', ')} (lower case).`;
    if (input.quality !== undefined)
      return 'FLUX.3 has no quality setting; remove quality.';
    return undefined;
  }

  /**
   * Music admission prices the resolved model with no image dimensions.
   * Duration is forwarded only when the caller has one; Lyria's tariff is
   * per output and has no duration quantity.
   */
  private async quoteMusic(
    input: AgentGenerationQuoteInput,
    modelKey: string,
    model: VideoEstimateModel,
  ): Promise<PreparedAgentGenerationQuote> {
    const provider = model.provider;
    if (!provider)
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.MODEL_UNAVAILABLE,
      );
    const outputs = input.outputs ?? 1;
    const isBatchSupported = Boolean(
      MODEL_OUTPUT_CAPABILITIES[modelKey]?.isBatchSupported,
    );
    const quote = await this.modelCreditQuote.quoteSnapshotByKey(modelKey, {
      ...(input.duration !== undefined ? { duration: input.duration } : {}),
      organizationId: input.organizationId,
      outputs,
      provider,
      requests: isBatchSupported ? 1 : outputs,
    });
    const credits = quote.credits;
    return Number.isFinite(credits) && credits >= 0
      ? { credits, isAvailable: true, modelKey, snapshot: quote }
      : unavailableQuote(
          AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
          modelKey,
        );
  }

  /** Duration, provider input and selectors, shaped exactly as admission supplies them. */
  private async buildPricedFields(
    input: AgentGenerationQuoteInput,
    modelKey: string,
    dimensions: { height: number; width: number },
    outputs: number,
    model: VideoEstimateModel,
    provider: string,
  ) {
    if (input.category === 'video') {
      if (input.preparedVideo)
        return {
          duration: input.duration,
          providerInput: input.preparedVideo.providerInput,
          inputDuration: input.preparedVideo.inputDuration,
          selectors: buildVideoQuoteSelectors({
            resolution: input.resolution,
            isAudioEnabled: input.isAudioEnabled,
          }),
        };
      const duration = input.duration ?? DEFAULT_AGENT_VIDEO_DURATION_SECONDS;
      const endpoint = getFalEndpointFromModelKey(model.endpoint ?? modelKey);
      const isStoredSeedance =
        provider === 'fal' &&
        SEEDANCE_MODEL_PATTERN.test(endpoint) &&
        Boolean(model.providerSchemaFamily) &&
        isRecord(model.providerInputSchema);
      // Generation refuses this length, so the answer is the limit, not a
      // missing price.
      if (isStoredSeedance) {
        const longest = longestSchemaDuration(model.providerInputSchema);
        if (longest !== undefined && duration > longest)
          throw new VideoLengthUnavailableException(
            duration,
            longest,
            modelKey,
          );
      }
      let providerInput = await this.buildVideoProviderInput(modelKey, {
        ...dimensions,
        duration,
        isAudioEnabled: input.isAudioEnabled,
        modelInputSchema: isRecord(model.providerInputSchema)
          ? model.providerInputSchema
          : undefined,
        outputs,
        references: input.referenceUrls,
        resolution: input.resolution,
      });
      const prepareNative =
        modelKey === MODEL_KEYS.FAL_KLING_V4_5_PREVIEW ||
        modelKey === MODEL_KEYS.FAL_HEYGEN_VIDEO ||
        modelKey === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH;
      if (provider === 'fal' && (prepareNative || isStoredSeedance)) {
        try {
          providerInput = prepareFalVideoDispatch({
            ...dimensions,
            duration,
            // A discovered image-to-video schema requires its picture; one not
            // chosen yet is priced with the stand-in.
            imageUrl:
              input.referenceUrls?.[0] ??
              (model.providerSchemaFamily === FalSchemaFamily.VIDEO_IMAGE
                ? QUOTE_STAND_IN_IMAGE
                : undefined),
            model: modelKey,
            modelEndpoint: endpoint,
            modelInputSchema: isRecord(model.providerInputSchema)
              ? model.providerInputSchema
              : undefined,
            modelProvider: provider,
            modelSchemaFamily: model.providerSchemaFamily ?? undefined,
            prompt: input.prompt ?? 'Price estimate',
            promptParams: prepareNative
              ? {
                  resolution: input.resolution,
                  ...((modelKey === MODEL_KEYS.FAL_HEYGEN_VIDEO ||
                    modelKey === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH) &&
                  (input.referenceUrls?.length ?? 0) > 1
                    ? {
                        [modelKey === MODEL_KEYS.FAL_HEYGEN_VIDEO
                          ? 'reference_images'
                          : 'image_urls']: input.referenceUrls,
                      }
                    : {}),
                  aspect_ratio: input.aspectRatio,
                  ...providerInput,
                }
              : (providerInput ?? {}),
          }).input;
        } catch {
          throw new ServiceUnavailableException({
            code: 'PRICING_UNAVAILABLE',
            message: 'Provider input cannot be priced for the selected schema',
          });
        }
      }
      return {
        duration,
        // The same provider input admission quotes, so a provider that
        // normalizes duration (Hailuo 5 s -> 6 s) is priced as executed.
        providerInput,
        selectors: buildVideoQuoteSelectors({
          isAudioEnabled: input.isAudioEnabled,
          resolution: input.resolution,
        }),
      };
    }
    const flux = isFlux3ImageModel(modelKey);
    // Admission always edits at the fixed quality tier; only Flux has a resolution.
    // A MAI-Image edit has neither: its tariff carries no selector.
    const selected = flux
      ? (input.resolution ?? '1k')
      : isMaiImageEditModel(modelKey)
        ? undefined
        : input.category === 'image-edit'
          ? IMAGE_EDIT_QUALITY
          : input.quality;
    return {
      providerInput:
        provider === 'replicate'
          ? await buildImageQuoteProviderInput(
              this.promptBuilderService,
              modelKey,
              {
                ...dimensions,
                aspectRatio: input.aspectRatio,
                outputs,
                quality: input.quality,
                resolution: input.resolution,
              },
              model.providerInputSchema,
              input.referenceUrls,
              input.category === 'image-edit'
                ? (input.editSize ?? 'source')
                : undefined,
            )
          : provider === 'fal' && input.category !== 'image-edit'
            ? buildFalImageQuoteProviderInput(modelKey, input.quality)
            : undefined,
      ...(selected !== undefined
        ? { selectors: { [flux ? 'resolution' : 'quality']: selected } }
        : {}),
    };
  }

  private unavailableFromError(
    error: unknown,
    input: AgentGenerationQuoteInput,
    modelKey: string | null = null,
  ): AgentGenerationQuote {
    if (isPricingUnresolved(error)) {
      this.logger.warn('Generation credit estimate has no exact tariff', {
        category: input.category,
        error: error instanceof Error ? error.message : String(error),
        modelKey,
        organizationId: input.organizationId,
      });
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.PRICING_UNRESOLVED,
        modelKey,
      );
    }
    if (
      error instanceof VideoLengthUnavailableException ||
      error instanceof KleinPictureError
    ) {
      return unavailableQuote(
        AgentGenerationQuoteUnavailableReason.MISSING_SETTING,
        modelKey,
        error.message,
      );
    }
    this.logger.error('Generation credit estimate failed', error, {
      category: input.category,
      organizationId: input.organizationId,
    });
    return unavailableQuote(AgentGenerationQuoteUnavailableReason.ERROR);
  }

  /** The provider-built input admission quotes; absent when no builder serves the model. */
  private async buildVideoProviderInput(
    modelKey: string,
    params: {
      duration: number;
      height: number;
      isAudioEnabled?: boolean;
      modelInputSchema?: Record<string, unknown>;
      outputs: number;
      references?: string[];
      resolution?: string;
      width: number;
    },
  ): Promise<Record<string, unknown> | undefined> {
    // A fixed-length provider is priced at the length it executes, without
    // needing the references the full builder would validate.
    if (hasProviderVideoDurationRule(modelKey))
      return {
        duration: normalizeProviderVideoDuration(
          modelKey,
          params.duration,
          params.resolution,
        ),
      };
    try {
      const standIn = params.references?.length
        ? undefined
        : VIDEO_QUOTE_STAND_INS[modelKey];
      const built = await this.promptBuilderService.buildPrompt(modelKey, {
        ...params,
        ...(standIn ?? {}),
        brandingMode: 'off',
        modelCategory: ModelCategory.VIDEO,
        prompt: 'Price estimate',
        useTemplate: false,
      });
      return built.input as unknown as Record<string, unknown>;
    } catch (error: unknown) {
      this.logger.warn(
        'Video estimate used the request without provider input',
        {
          error: error instanceof Error ? error.message : String(error),
          modelKey,
        },
      );
      return undefined;
    }
  }
}
