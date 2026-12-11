import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import { ManagedInferenceProvider } from '@api/endpoints/v1/managed-inference/dto/managed-inference-request.dto';
import { ManagedInferenceClientService } from '@api/endpoints/v1/managed-inference/managed-inference-client.service';
import { ByokProviderFactoryService } from '@api/services/byok/byok-provider-factory.service';
import { runImageGenerationBrief } from '@api/services/generation-brief';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { LeonardoAIService } from '@api/services/integrations/leonardoai/services/leonardoai.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import type {
  GeneratedContent,
  SkillExecutionContext,
  SkillHandler,
} from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { ByokProvider, ImageTaskModel } from '@genfeedai/contracts';
import {
  isFlux2KleinAspectRatio,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type { ByokResolutionResult } from '@genfeedai/contracts/interfaces';
import { calculateAspectRatio } from '@genfeedai/helpers';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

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
    private readonly leonardoAIService: LeonardoAIService,
    private readonly replicateService: ReplicateService,
    private readonly falService: FalService,
    private readonly byokProviderFactoryService: ByokProviderFactoryService,
    private readonly managedInferenceClientService: ManagedInferenceClientService,
    private readonly modelRegistrationService: ModelRegistrationService,
  ) {}

  async execute(
    context: SkillExecutionContext,
    params: Record<string, unknown>,
  ): Promise<GeneratedContent> {
    const prompt = typeof params.prompt === 'string' ? params.prompt : '';
    if (!prompt) {
      throw new Error('image-generation requires a prompt');
    }

    const model =
      typeof params.model === 'string'
        ? (params.model as ImageTaskModel)
        : ImageTaskModel.FAL;

    const width = typeof params.width === 'number' ? params.width : 1024;
    const height = typeof params.height === 'number' ? params.height : 1024;
    const compiled = runImageGenerationBrief({
      height,
      model,
      objective: prompt,
      surface: 'agent_skill',
      width,
    });
    const compiledPrompt =
      typeof compiled.dispatch?.prompt === 'string'
        ? compiled.dispatch.prompt
        : prompt;

    let imageUrl = '';
    let fallbackUsed = false;
    let resolvedProvider = model;

    if (model === ImageTaskModel.LEONARDO) {
      const provider = await this.byokProviderFactoryService.resolveProvider(
        context.organizationId,
        ByokProvider.LEONARDOAI,
      );

      if (provider.source === 'managed') {
        imageUrl = await this.generateManagedImage(provider, {
          input: {
            height,
            prompt: compiledPrompt,
            style: 'photorealistic',
            width,
          },
          model: 'leonardo-image',
          provider: ManagedInferenceProvider.LEONARDO,
        });
      } else {
        imageUrl = await this.leonardoAIService.generateImage(
          compiledPrompt,
          { height, style: 'photorealistic', width },
          provider.apiKey,
        );
      }
    } else if (
      model === ImageTaskModel.SDXL ||
      model === ImageTaskModel.REPLICATE ||
      model === ImageTaskModel.IMAGEN4
    ) {
      const modelId = await this.resolveReplicateModelId(
        model,
        context.organizationId,
      );
      try {
        const provider = await this.byokProviderFactoryService.resolveProvider(
          context.organizationId,
          ByokProvider.REPLICATE,
        );

        const input = {
          prompt: compiledPrompt,
          resolution: `${width}:${height}`,
        };

        imageUrl =
          provider.source === 'managed'
            ? await this.generateManagedImage(provider, {
                input,
                model: modelId,
                provider: ManagedInferenceProvider.REPLICATE,
              })
            : await this.replicateService.runModel(
                modelId,
                input,
                provider.apiKey,
              );
      } catch (error: unknown) {
        if (!isProviderCapacityError(error)) throw error;

        const falProvider =
          await this.byokProviderFactoryService.resolveProvider(
            context.organizationId,
            ByokProvider.FAL,
          );

        const falModelId =
          model === ImageTaskModel.IMAGEN4
            ? 'fal-ai/flux-pro'
            : 'fal-ai/flux/dev';

        const input = { image_size: { height, width }, prompt: compiledPrompt };

        if (falProvider.source === 'managed') {
          imageUrl = await this.generateManagedImage(falProvider, {
            input,
            model: falModelId,
            provider: ManagedInferenceProvider.FAL,
          });
        } else {
          const result = await this.falService.generateImage(
            falModelId,
            input,
            falProvider.apiKey,
          );
          imageUrl = result.url;
        }
        fallbackUsed = true;
        resolvedProvider = ImageTaskModel.FAL;
      }
    } else {
      try {
        const provider = await this.byokProviderFactoryService.resolveProvider(
          context.organizationId,
          ByokProvider.FAL,
        );

        const input = { image_size: { height, width }, prompt: compiledPrompt };

        if (provider.source === 'managed') {
          imageUrl = await this.generateManagedImage(provider, {
            input,
            model: 'fal-ai/flux/dev',
            provider: ManagedInferenceProvider.FAL,
          });
        } else {
          const result = await this.falService.generateImage(
            'fal-ai/flux/dev',
            input,
            provider.apiKey,
          );
          imageUrl = result.url;
        }
      } catch (error: unknown) {
        if (!isProviderCapacityError(error)) throw error;

        const repProvider =
          await this.byokProviderFactoryService.resolveProvider(
            context.organizationId,
            ByokProvider.REPLICATE,
          );

        const input = buildFallbackImageInput(compiledPrompt, width, height);

        imageUrl =
          repProvider.source === 'managed'
            ? await this.generateManagedImage(repProvider, {
                input,
                model: REPLICATE_FALLBACK_IMAGE_MODEL,
                provider: ManagedInferenceProvider.REPLICATE,
              })
            : await this.replicateService.runModel(
                REPLICATE_FALLBACK_IMAGE_MODEL,
                input,
                repProvider.apiKey,
              );
        fallbackUsed = true;
        resolvedProvider = ImageTaskModel.REPLICATE;
      }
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

  /**
   * The Replicate model a task runs. A retired catalog model has no successor:
   * it stops here, before the provider call and before the capacity fallback
   * can swap in another model.
   */
  private async resolveReplicateModelId(
    model: ImageTaskModel,
    organizationId: string,
  ): Promise<string> {
    const modelId =
      model === ImageTaskModel.IMAGEN4
        ? 'google/imagen-4'
        : 'stability-ai/sdxl:latest';
    await this.modelRegistrationService.assertNotRetired(
      modelId,
      organizationId,
    );
    return modelId;
  }

  private async generateManagedImage(
    resolution: ByokResolutionResult,
    params: {
      input: Record<string, unknown>;
      model: string;
      provider: ManagedInferenceProvider;
    },
  ): Promise<string> {
    if (!resolution.apiKey) {
      throw new Error('Managed inference API key is not configured');
    }

    return await this.managedInferenceClientService.generateImage({
      apiKey: resolution.apiKey,
      endpointUrl: resolution.managedInferenceUrl,
      input: params.input,
      model: params.model,
      provider: params.provider,
    });
  }
}
