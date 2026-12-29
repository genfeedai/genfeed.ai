import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ManagedInferenceProvider } from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import { ManagedInferenceClientService } from '@api/endpoints/v1/managed-inference/managed-inference-client.service';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { runImageGenerationBrief } from '@api/services/generation-brief';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import type { SkillImageRequest } from '@api/services/skill-executor/interfaces/skill-charge.interfaces';
import type {
  GeneratedContent,
  SkillHandler,
  SkillRunContext,
} from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { ByokProvider, ImageTaskModel } from '@genfeedai/contracts';
import {
  ASPECT_RATIOS,
  isFlux2KleinAspectRatio,
  isRetiredGenerationModel,
  MODEL_KEYS,
  NANO_BANANA_DEFAULT_RESOLUTION,
} from '@genfeedai/contracts/constants';
import type { ByokResolutionResult } from '@genfeedai/contracts/interfaces';
import { calculateAspectRatio } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const FAL_IMAGE_MODEL = MODEL_KEYS.FAL_FLUX_DEV;

const REPLICATE_IMAGE_TIMEOUT_MS = 180_000;

/** Replicate model a fal.ai capacity failure falls back to: the cheapest current FLUX. */
const REPLICATE_FALLBACK_IMAGE_MODEL =
  MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;

/** FLUX.2 klein input at the requested size; an unsupported ratio falls back to 1:1. */
function buildFallbackImageInput(
  prompt: string,
  width: number,
  height: number,
): Record<string, unknown> {
  const aspectRatio = calculateAspectRatio(width, height);
  return buildFlux2KleinInput(
    prompt,
    [],
    isFlux2KleinAspectRatio(aspectRatio) ? aspectRatio : undefined,
  );
}

type ImageSize = Pick<SkillImageRequest, 'height' | 'width'>;

const PROVIDER_CAPACITY_ERROR_PATTERN =
  /unavailable|high demand|capacity|rate limit|too many requests/i;

/**
 * Detects provider capacity/availability errors that warrant failover.
 * Auth errors (401) and input errors (400) are NOT retryable.
 */
function isProviderCapacityError(error: unknown): boolean {
  const message = (error as Error)?.message || '';
  const status = (error as { status?: number })?.status;
  const code = (error as { code?: string })?.code;

  if (status === 503 || status === 429 || status === 502) return true;
  if (code === 'E003') return true;
  if (PROVIDER_CAPACITY_ERROR_PATTERN.test(message)) return true;

  return false;
}

@Traced()
@Injectable()
export class ImageGenerationHandler implements SkillHandler {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly leonardoAIService: LeonardoAIService,
    private readonly replicateService: ReplicateService,
    private readonly falService: FalService,
    private readonly byokProviderFactoryService: ByokProviderFactoryService,
    private readonly managedInferenceClientService: ManagedInferenceClientService,
    private readonly modelRegistrationService: ModelRegistrationService,
    private readonly skillChargeService: SkillChargeService,
  ) {}

  async execute(
    context: SkillRunContext,
    params: Record<string, unknown>,
  ): Promise<GeneratedContent> {
    const prompt = typeof params.prompt === 'string' ? params.prompt : '';
    if (!prompt) {
      throw new Error('image-generation requires a prompt');
    }
    await this.generationKinds.assertGenerationKindAllowed(
      context.organizationId,
      'image',
    );

    if (
      typeof params.model === 'string' &&
      isRetiredGenerationModel(params.model)
    )
      throw new RetiredModelException(params.model);
    const model =
      typeof params.model === 'string'
        ? (params.model as ImageTaskModel)
        : ImageTaskModel.FLUX_2_KLEIN;

    const width = typeof params.width === 'number' ? params.width : 1024;
    const height = typeof params.height === 'number' ? params.height : 1024;
    const modelKey =
      model === ImageTaskModel.FLUX_2_KLEIN
        ? MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B
        : model;
    const compiled = runImageGenerationBrief({
      height,
      model: modelKey,
      objective: prompt,
      surface: 'agent_skill',
      width,
    });
    const compiledPrompt =
      typeof compiled.dispatch?.prompt === 'string'
        ? compiled.dispatch.prompt
        : prompt;

    const size = { height, width };
    let imageUrl: string | null;
    let fallbackUsed = false;
    let resolvedProvider = model;

    if (modelKey === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B) {
      const aspectRatio = calculateAspectRatio(width, height);
      const input = buildFlux2KleinInput(compiledPrompt, [], aspectRatio);
      await this.modelRegistrationService.assertNotRetired(
        modelKey,
        context.organizationId,
      );
      imageUrl = await this.generateImage(
        context,
        this.replicateImage(modelKey, size, input),
      );
      resolvedProvider = ImageTaskModel.REPLICATE;
    } else if (model === ImageTaskModel.LEONARDO) {
      imageUrl = await this.generateImage(
        context,
        this.leonardoImage(compiledPrompt, size),
      );
    } else if (model === ImageTaskModel.NANO_BANANA_2_1) {
      const key = MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2_1;
      await this.modelRegistrationService.assertNotRetired(
        key,
        context.organizationId,
      );
      const ratio = ASPECT_RATIOS.NANO_BANANA_2.find((value) => {
        const [x, y] = value.split(':').map(Number);
        return width > 0 && height > 0 && width * y === height * x;
      });
      if (!ratio) throw new Error('Unsupported image aspect ratio');
      imageUrl = await this.generateImage(
        context,
        this.replicateImage(key, size, {
          prompt: compiledPrompt,
          aspect_ratio: ratio,
          resolution: NANO_BANANA_DEFAULT_RESOLUTION[key],
        }),
      );
    } else if (
      model === ImageTaskModel.SDXL ||
      model === ImageTaskModel.REPLICATE
    ) {
      const modelId = 'stability-ai/sdxl:latest';
      await this.modelRegistrationService.assertNotRetired(
        modelId,
        context.organizationId,
      );
      imageUrl = await this.generateImage(
        context,
        this.replicateImage(modelId, size, {
          prompt: compiledPrompt,
          resolution: `${width}:${height}`,
        }),
        isProviderCapacityError,
      );
      if (imageUrl === null) {
        imageUrl = await this.generateImage(
          context,
          this.falImage(compiledPrompt, size),
        );
        fallbackUsed = true;
        resolvedProvider = ImageTaskModel.FAL;
      }
    } else {
      imageUrl = await this.generateImage(
        context,
        this.falImage(compiledPrompt, size),
        isProviderCapacityError,
      );
      if (imageUrl === null) {
        imageUrl = await this.generateImage(
          context,
          this.replicateImage(
            REPLICATE_FALLBACK_IMAGE_MODEL,
            size,
            buildFallbackImageInput(compiledPrompt, width, height),
          ),
        );
        fallbackUsed = true;
        resolvedProvider = ImageTaskModel.REPLICATE;
      }
    }

    if (!imageUrl) {
      throw new Error('image-generation returned no image');
    }

    return {
      confidence: 0.79,
      content: `Generated image for prompt: ${prompt}`,
      mediaUrls: [imageUrl],
      metadata: {
        fallbackUsed,
        generationBriefEvidence: compiled.evidence,
        generationSource: compiled.generationSource,
        height,
        model,
        prompt,
        resolvedProvider,
        width,
      },
      platforms: context.platforms,
      skillSlug: 'image-generation',
      type: 'image',
    };
  }

  private leonardoImage(prompt: string, size: ImageSize): SkillImageRequest {
    const style = 'photorealistic';
    return {
      ...size,
      byokProvider: ByokProvider.LEONARDOAI,
      generate: async (apiKey) => {
        const generationId = await this.leonardoAIService.generateImage(
          prompt,
          { ...size, style },
          apiKey,
        );
        if (!generationId) {
          throw new Error('Leonardo did not accept the image request');
        }
        return this.leonardoAIService.waitForImage(generationId, apiKey);
      },
      input: { ...size, prompt, style },
      provider: ManagedInferenceProvider.LEONARDO,
      model: 'leonardo-image',
    };
  }

  private replicateImage(
    model: string,
    size: ImageSize,
    input: Record<string, unknown>,
  ): SkillImageRequest {
    return {
      ...size,
      byokProvider: ByokProvider.REPLICATE,
      generate: async (apiKey) => {
        const predictionId = await this.replicateService.runModel(
          model,
          input,
          apiKey,
          undefined,
          undefined,
          false,
        );
        const [url] = await waitForReplicatePrediction(this.replicateService, {
          apiKeyOverride: apiKey,
          predictionId,
          timeoutMs: REPLICATE_IMAGE_TIMEOUT_MS,
        });
        return url;
      },
      input,
      provider: ManagedInferenceProvider.REPLICATE,
      model,
    };
  }

  private falImage(prompt: string, size: ImageSize): SkillImageRequest {
    const input = { image_size: size, prompt };
    return {
      ...size,
      byokProvider: ByokProvider.FAL,
      generate: async (apiKey) =>
        (await this.falService.generateImage(FAL_IMAGE_MODEL, input, apiKey))
          .url,
      input,
      provider: ManagedInferenceProvider.FAL,
      model: FAL_IMAGE_MODEL,
    };
  }

  /**
   * Makes one image and charges for it. Returns null, uncharged, when the
   * provider failed in a way `canFallBack` accepts. Only the provider call can
   * fall back: a missing price or an empty balance stops the run.
   */
  private async generateImage(
    context: SkillRunContext,
    image: SkillImageRequest,
    canFallBack: (error: unknown) => boolean = () => false,
  ): Promise<string | null> {
    const resolution = await this.byokProviderFactoryService.resolveProvider(
      context.organizationId,
      image.byokProvider,
    );
    return this.skillChargeService.chargeImage<string | null>(
      context,
      { ...image, usesOwnKey: resolution.source === 'byok' },
      async () => {
        try {
          return resolution.source === 'managed'
            ? await this.generateManagedImage(resolution, image)
            : await image.generate(resolution.apiKey);
        } catch (error: unknown) {
          if (canFallBack(error)) return null;
          throw error;
        }
      },
      Boolean,
    );
  }

  private async generateManagedImage(
    resolution: ByokResolutionResult,
    image: SkillImageRequest,
  ): Promise<string> {
    if (!resolution.apiKey) {
      throw new Error('Managed inference API key is not configured');
    }

    return await this.managedInferenceClientService.generateImage({
      apiKey: resolution.apiKey,
      endpointUrl: resolution.managedInferenceUrl,
      input: image.input,
      model: image.model,
      provider: image.provider,
    });
  }
}
