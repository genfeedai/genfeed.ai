import { waitForReplicatePrediction } from '@api/collections/images/services/providers/replicate-prediction-waiter.util';
import { CreateMusicDto } from '@api/collections/musics/dto/create-music.dto';
import { MusicGenerationService } from '@api/collections/musics/services/music-generation.service';
import type { MusicGenerationProvider } from '@api/collections/musics/services/music-generation.types';
import { MusicGenerationProviderRegistryService } from '@api/collections/musics/services/music-generation-provider-registry.service';
import { ByokService } from '@api/services/byok/byok.service';
import type {
  ImageToVideoStep,
  PipelineStep,
  StepExecutionContext,
  StepResult,
  TextToImageStep,
  TextToMusicStep,
  TextToSpeechStep,
} from '@api/services/content-orchestration/pipeline.interfaces';
import { PipelineChargeService } from '@api/services/content-orchestration/pipeline-charge.service';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { FalService } from '@api/services/integrations/fal/services/fal.service';
import { HiggsFieldService } from '@api/services/integrations/higgsfield/higgsfield.service';
import { ManagedInferenceRuntimeService } from '@api/services/integrations/managed-inference-runtime/managed-inference-runtime.service';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { runFalWithReplicateBackup } from '@api/services/media-generation/replicate-backup';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { authorizeProviderMediaInput } from '@api/services/media-urls/provider-media-input.util';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import {
  ActivitySource,
  ByokProvider,
  ImageTaskModel,
  ModelCategory,
  ModelProvider,
  MusicTaskModel,
  VideoTaskModel,
} from '@genfeedai/contracts';
import {
  FAL_MINIMAX_LIVE_ENDPOINT,
  MODEL_KEYS,
  resolveAgentGenerationDimensions,
} from '@genfeedai/contracts/constants';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';
import { SentryTraced } from '@sentry/nestjs';

/** Music providers whose calls can run on the organization's own key. */
const MUSIC_BYOK_PROVIDERS: Partial<
  Record<MusicGenerationProvider, ByokProvider>
> = {
  fal: ByokProvider.FAL,
  replicate: ByokProvider.REPLICATE,
};

const IMAGE_STEP_MODEL = MODEL_KEYS.FAL_FLUX_DEV;
const VIDEO_STEP_MODEL = FAL_MINIMAX_LIVE_ENDPOINT;
const DEFAULT_MUSIC_STEP_DURATION_SECONDS = 10;

interface ReplicatePredictionOutput {
  output?: string | string[] | Record<string, unknown> | null;
  status?: string;
}

@Traced()
@Injectable()
export class StepExecutorService {
  constructor(
    private readonly generationKinds: GenerationKindAccessService,
    private readonly logger: LoggerService,
    private readonly byokService: ByokService,
    private readonly falService: FalService,
    private readonly higgsFieldService: HiggsFieldService,
    private readonly elevenLabsService: ElevenLabsService,
    private readonly elevenLabsConnection: ElevenLabsConnectionService,
    private readonly managedInferenceRuntimeService: ManagedInferenceRuntimeService,
    private readonly musicGenerationService: MusicGenerationService,
    private readonly musicProviderRegistry: MusicGenerationProviderRegistryService,
    private readonly replicateService: ReplicateService,
    private readonly configService: ConfigService,
    private readonly pipelineChargeService: PipelineChargeService,
    @Optional() private readonly mediaIssuer?: AuthorizedMediaUrlService,
  ) {}

  /**
   * A source image naming internal media gets a fresh grant right before the
   * provider fetches it; external URLs pass through. With authorized delivery
   * on, a missing issuer or caller fails the step rather than sending an
   * unsigned ID-derived URL.
   */
  private async authorizeSourceImage(
    imageUrl: string,
    context: StepExecutionContext,
  ): Promise<string> {
    if (!this.configService.isAuthorizedMediaDeliveryEnabled) return imageUrl;
    const issuer = this.mediaIssuer;
    if (!issuer || !context.userId)
      throw new Error('Authorized media delivery is unavailable');
    const scope = {
      brandId: context.brandId,
      organizationId: context.organizationId,
      userId: context.userId,
    };
    return authorizeProviderMediaInput(imageUrl, {
      issue: (ids) => issuer.issueExecutionUrls(scope, ids),
      origins: [
        this.configService.cdnUrl,
        this.configService.ingredientsEndpoint,
        this.configService.apiUrl,
      ],
    });
  }

  @SentryTraced()
  async execute(
    step: PipelineStep,
    context: StepExecutionContext,
  ): Promise<StepResult> {
    this.logger.log(
      `StepExecutorService executing step type=${step.type} model=${step.model}`,
    );

    switch (step.type) {
      case 'text-to-image':
        return this.executeTextToImage(step, context);
      case 'image-to-video':
        return this.executeImageToVideo(step, context);
      case 'text-to-speech':
        return this.executeTextToSpeech(step, context);
      case 'text-to-music':
        return this.executeTextToMusic(step, context);
    }
  }

  // Text-to-Image

  private async executeTextToImage(
    step: TextToImageStep,
    context: StepExecutionContext,
  ): Promise<StepResult> {
    await this.generationKinds.assertGenerationKindAllowed(
      context.organizationId,
      'image',
    );
    const prompt = step.prompt ?? context.globalPrompt ?? '';

    switch (step.model) {
      case ImageTaskModel.FLUX_2_KLEIN: {
        const input = buildFlux2KleinInput(prompt, [], step.aspectRatio);
        const model = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
        const key = await this.byokService.resolveApiKey(
          context.organizationId,
          ByokProvider.REPLICATE,
        );
        return this.pipelineChargeService.chargeModel(
          context,
          {
            description: 'Image generation',
            model,
            provider: ModelProvider.REPLICATE,
            providerInput: input,
            source: ActivitySource.IMAGE_GENERATION,
            usesOwnKey: Boolean(key?.apiKey),
          },
          async () => {
            const predictionId = await this.replicateService.runModel(
              model,
              input,
              key?.apiKey,
              undefined,
              undefined,
              false,
            );
            const [url] = await waitForReplicatePrediction(
              this.replicateService,
              { apiKeyOverride: key?.apiKey, predictionId, timeoutMs: 180_000 },
            );
            if (!url) throw new Error('Replicate returned no image.');
            return { contentType: 'image/jpeg', url };
          },
        );
      }
      case ImageTaskModel.FAL: {
        const { height, width } = resolveAgentGenerationDimensions(
          step.aspectRatio,
        );
        const url = await this.pipelineChargeService.chargeModel(
          context,
          {
            description: 'Image generation',
            model: IMAGE_STEP_MODEL,
            provider: ModelProvider.FAL,
            size: { height, width },
            source: ActivitySource.IMAGE_GENERATION,
            usesOwnKey: false,
          },
          () =>
            runFalWithReplicateBackup(
              { logger: this.logger, replicate: this.replicateService },
              {
                endpoint: IMAGE_STEP_MODEL,
                input: { image_size: { height, width }, prompt },
              },
              (endpoint, input) =>
                this.falService.generateImage(endpoint, input),
            ),
        );
        return { contentType: 'image/png', url };
      }

      default:
        throw new Error(
          `Image model ${step.model} not yet supported in v2 pipeline`,
        );
    }
  }

  // Image-to-Video

  private async executeImageToVideo(
    step: ImageToVideoStep,
    context: StepExecutionContext,
  ): Promise<StepResult> {
    await this.generationKinds.assertGenerationKindAllowed(
      context.organizationId,
      'video',
    );
    const sourceUrl = step.imageUrl ?? context.previousResult?.url;
    const prompt = step.prompt ?? context.globalPrompt ?? '';

    if (!sourceUrl) {
      throw new Error(
        'Image-to-video step requires an imageUrl or a preceding step that produces an image',
      );
    }
    const imageUrl = await this.authorizeSourceImage(sourceUrl, context);

    switch (step.model) {
      case VideoTaskModel.HIGGSFIELD: {
        // DoP sizes the clip from the source image, so the step's
        // `aspectRatio` / `duration` have no input to map onto.
        const { organizationId } = context;
        const ownKey = await this.byokService.resolveApiKey(
          organizationId,
          ByokProvider.HIGGSFIELD,
        );
        const { videoUrl } = await this.pipelineChargeService.chargeModel(
          context,
          {
            description: 'Video generation',
            model: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
            provider: ModelProvider.HIGGSFIELD,
            source: ActivitySource.VIDEO_GENERATION,
            usesOwnKey: Boolean(ownKey?.apiKey),
          },
          async () => {
            const { requestId } =
              await this.higgsFieldService.generateImageToVideo({
                imageUrl,
                modelKey: MODEL_KEYS.HIGGSFIELD_DOP_TURBO,
                organizationId,
                prompt,
              });
            return this.higgsFieldService.waitForVideoCompletion(requestId, {
              organizationId,
            });
          },
        );
        return { contentType: 'video/mp4', url: videoUrl };
      }

      case VideoTaskModel.FAL: {
        const url = await this.pipelineChargeService.chargeModel(
          context,
          {
            description: 'Video generation',
            model: VIDEO_STEP_MODEL,
            provider: ModelProvider.FAL,
            source: ActivitySource.VIDEO_GENERATION,
            usesOwnKey: false,
          },
          () =>
            runFalWithReplicateBackup(
              { logger: this.logger, replicate: this.replicateService },
              {
                endpoint: VIDEO_STEP_MODEL,
                input: { image_url: imageUrl, prompt },
              },
              (endpoint, input) =>
                this.falService.generateVideo(endpoint, input),
            ),
        );
        return { contentType: 'video/mp4', url };
      }

      case VideoTaskModel.COMFYUI: {
        const result =
          await this.managedInferenceRuntimeService.generateManagedVideoForOrg({
            imageUrl,
            organizationId: context.organizationId,
            prompt,
          });
        if (!result) {
          throw new Error('Managed videos instance not available');
        }
        return this.pollComfyUIJob(result.jobId, context.organizationId);
      }

      default:
        throw new Error(
          `Video model ${step.model} not yet supported in v2 pipeline`,
        );
    }
  }

  // Text-to-Speech

  private async executeTextToSpeech(
    step: TextToSpeechStep,
    context: StepExecutionContext,
  ): Promise<StepResult> {
    const text = step.text ?? context.globalPrompt ?? '';
    if (!text) {
      throw new Error('Text-to-speech step requires text');
    }

    switch (step.model) {
      case MusicTaskModel.ELEVENLABS: {
        const { apiKey } = await this.elevenLabsConnection.resolve(
          context.organizationId,
        );
        const { audioBase64 } = await this.elevenLabsService.textToSpeech(
          step.voiceId,
          text,
          context.organizationId,
          undefined,
          apiKey,
        );
        return {
          contentType: 'audio/mpeg',
          url: `data:audio/mpeg;base64,${audioBase64}`,
        };
      }

      default:
        throw new Error(
          `TTS model ${step.model} not yet supported in v2 pipeline`,
        );
    }
  }

  // Text-to-Music

  /**
   * The model comes from the same policy as the music API: an explicit step
   * model stays strict, otherwise the brand/organization saved default while
   * active, otherwise the registry's active music default. The resolved
   * registry row decides the provider and endpoint — nothing is hardcoded.
   */
  private async executeTextToMusic(
    step: TextToMusicStep,
    context: StepExecutionContext,
  ): Promise<StepResult> {
    const prompt = step.prompt ?? context.globalPrompt ?? '';
    if (!prompt) {
      throw new Error('Text-to-music step requires prompt');
    }
    await this.generationKinds.assertGenerationKindAllowed(
      context.organizationId,
      'music',
    );

    const { model, modelDocument } =
      await this.musicGenerationService.resolveMusicModel({
        brandId: context.brandId,
        explicitModel: step.model,
        organizationId: context.organizationId,
      });
    const provider = this.musicProviderRegistry.providerFor(
      model,
      modelDocument.provider,
    );
    const apiKeyOverride = await this.resolveMusicApiKey(
      provider,
      context.organizationId,
    );
    const duration = step.duration ?? DEFAULT_MUSIC_STEP_DURATION_SECONDS;
    return this.pipelineChargeService.chargeMusic(
      context,
      {
        duration,
        model,
        provider: modelDocument.provider,
        usesOwnKey: Boolean(apiKeyOverride),
      },
      async (quote) => {
        const result = await this.musicProviderRegistry.generate({
          organizationId: context.organizationId,
          quote,
          apiKeyOverride,
          createMusicDto: Object.assign(new CreateMusicDto(), {
            duration,
            text: prompt,
          }),
          duration,
          model,
          modelCategory: ModelCategory.MUSIC,
          modelEndpoint: String(modelDocument.endpoint),
          modelProvider: modelDocument.provider,
          outputs: 1,
          prompt,
          seed: -1,
        });

        if (result.outputUrl) {
          return { contentType: 'audio/mpeg', url: result.outputUrl };
        }
        if ((result.provider ?? provider) !== 'replicate') {
          throw new Error(
            `Music model ${model} returned no output URL from ${provider ?? 'an unknown provider'}`,
          );
        }
        return this.pollReplicateMusicPrediction(
          result.externalId,
          apiKeyOverride,
        );
      },
    );
  }

  private async resolveMusicApiKey(
    provider: MusicGenerationProvider | null,
    organizationId: string,
  ): Promise<string | undefined> {
    const byokProvider = provider ? MUSIC_BYOK_PROVIDERS[provider] : undefined;
    if (!byokProvider) {
      return undefined;
    }
    const byokKey = await this.byokService.resolveApiKey(
      organizationId,
      byokProvider,
    );
    return byokKey?.apiKey;
  }

  // Helpers

  private async pollComfyUIJob(
    jobId: string,
    organizationId: string,
  ): Promise<StepResult> {
    const pollInterval = 10000;
    const timeout = 600000;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const status =
        await this.managedInferenceRuntimeService.pollManagedJobForOrg(
          organizationId,
          'videos',
          jobId,
        );

      if (
        status &&
        (status as Record<string, unknown>).status === 'completed'
      ) {
        const output = (status as Record<string, unknown>).output as
          | Record<string, unknown>
          | undefined;
        if (output?.video_url) {
          return { contentType: 'video/mp4', url: output.video_url as string };
        }
      }

      if (status && (status as Record<string, unknown>).status === 'failed') {
        throw new Error(`ComfyUI job ${jobId} failed`);
      }

      await sleep(pollInterval);
    }

    throw new Error(`ComfyUI job ${jobId} timed out`);
  }

  private async pollReplicateMusicPrediction(
    predictionId: string,
    apiKeyOverride?: string,
  ): Promise<StepResult> {
    const pollInterval = 5000;
    const timeout = 180000;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
      const prediction = (await this.replicateService.getPrediction(
        predictionId,
        apiKeyOverride,
      )) as ReplicatePredictionOutput;

      if (prediction.status === 'succeeded') {
        const url = this.extractReplicateOutputUrl(prediction.output);
        if (!url) {
          throw new Error(
            `Replicate music prediction ${predictionId} completed without an output URL`,
          );
        }

        return {
          contentType: 'audio/mpeg',
          url,
        };
      }

      if (prediction.status === 'failed' || prediction.status === 'canceled') {
        throw new Error(
          `Replicate music prediction ${predictionId} ${prediction.status}`,
        );
      }

      await sleep(pollInterval);
    }

    throw new Error(`Replicate music prediction ${predictionId} timed out`);
  }

  private extractReplicateOutputUrl(
    output: ReplicatePredictionOutput['output'],
  ): string | null {
    if (typeof output === 'string') {
      return output;
    }

    if (Array.isArray(output)) {
      const firstUrl = output.find((item) => typeof item === 'string');
      return typeof firstUrl === 'string' ? firstUrl : null;
    }

    if (!output || typeof output !== 'object') {
      return null;
    }

    const outputRecord = output as Record<string, unknown>;
    if (typeof outputRecord.url === 'string') {
      return outputRecord.url;
    }

    if (Array.isArray(outputRecord.urls)) {
      const firstUrl = outputRecord.urls.find(
        (item) => typeof item === 'string',
      );
      return typeof firstUrl === 'string' ? firstUrl : null;
    }

    if (typeof outputRecord.audio === 'string') {
      return outputRecord.audio;
    }

    return null;
  }
}
