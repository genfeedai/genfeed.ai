import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { FalVideoGenerationProviderAdapter } from '@api/collections/videos/services/providers/fal-video-generation-provider.adapter';
import {
  currentWorkflowGenerationDispatch,
  runWithWorkflowGenerationDispatch,
} from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowFalOutputFinalizationService } from '@api/collections/workflows/services/workflow-fal-output-finalization.service';
import {
  dispatchFundedSubmission,
  type FundedSubmission,
} from '@api/collections/workflows/services/workflow-funded-dispatch.util';
import type { ValidatedWorkflowMediaDispatch } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaDispatchAdmissionService } from '@api/collections/workflows/services/workflow-media-dispatch-admission.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { WorkflowSpeechService } from '@api/collections/workflows/services/workflow-speech.service';
import { WorkflowStepChargeService } from '@api/collections/workflows/services/workflow-step-charge.service';
import { WorkflowUpscaleFundingService } from '@api/collections/workflows/services/workflow-upscale-funding.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { ByokService } from '@api/services/byok/byok.service';
import { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { isReplicateSubmissionRejected } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { MediaLocalizationService } from '@api/services/media-localization/media-localization.service';
import {
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  type ExecutableNode,
  type ExecutionContext,
  ImageGenExecutor,
  LocalizeSpeechExecutor,
  MotionControlExecutor,
  ReframeExecutor,
  TextToSpeechExecutor,
  UpscaleExecutor,
  VideoGenExecutor,
  type WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

@Traced()
@Injectable()
export class WorkflowMediaGenerationExecutorRegistrarService {
  constructor(
    private readonly helper: WorkflowEngineExecutorHelperService,
    private readonly loggerService: LoggerService,
    private readonly providerPlan: WorkflowMediaProviderPlanService,
    @Optional() private readonly elevenLabsService?: ElevenLabsService,
    @Optional() private readonly replicateService?: ReplicateService,
    @Optional() private readonly byokService?: ByokService,
    @Optional()
    private readonly mediaLocalizationService?: MediaLocalizationService,
    @Optional()
    private readonly dispatchAdmission?: WorkflowMediaDispatchAdmissionService,
    @Optional() private readonly falVideo?: FalVideoGenerationProviderAdapter,
    @Optional()
    private readonly falOutputFinalization?: WorkflowFalOutputFinalizationService,
    @Optional()
    private readonly upscaleFunding?: WorkflowUpscaleFundingService,
    @Optional()
    private readonly stepCharge?: WorkflowStepChargeService,
    @Optional()
    private readonly workflowSpeech?: WorkflowSpeechService,
  ) {}

  register(engine: WorkflowEngine): void {
    this.registerImageGenExecutor(engine);
    this.registerVideoGenExecutor(engine);
    this.registerMotionControlExecutor(engine);
    this.registerLocalizationExecutors(engine);
    this.registerTextToSpeechExecutor(engine);
    this.registerReframeExecutor(engine);
    this.registerUpscaleExecutor(engine);
  }

  private registerImageGenExecutor(engine: WorkflowEngine): void {
    if (!this.providerPlan.canPrepareImage || !this.replicateService) {
      return;
    }

    const imageGenExecutor = new ImageGenExecutor();
    const replicateService = this.replicateService;

    imageGenExecutor.setResolver(async (model, params, context, node) => {
      const funded = await this.authorizeMediaDispatch(node, context);
      const prepared =
        funded?.prepared.actionId === 'imageGen'
          ? funded.prepared
          : await this.providerPlan.prepareImage({
              model,
              params,
              context,
              node,
            });
      const byok = funded
        ? funded.credential
        : await this.byokService?.resolveApiKey(
            context.organizationId,
            ByokProvider.REPLICATE,
          );
      const input = await this.authorizeInput(
        prepared.input,
        context,
        prepared.output.brandId,
      );
      const pendingOutput = await this.dispatchFundedMedia(funded, () =>
        this.helper.createAndLinkProcessingOutput({
          continuation: {
            actionId: 'imageGen',
            context,
            isByok: Boolean(byok),
            node,
            provider: 'replicate',
          },
          output: prepared.output,
          resultUrl: (ingredientId) =>
            this.helper.buildImageIngredientUrl(ingredientId),
          runProvider: async (_ingredientId, continuationId) =>
            replicateService.runModel(
              model,
              input,
              byok?.apiKey,
              continuationId,
            ),
        }),
      );

      return {
        generationBriefEvidence: prepared.generationBriefEvidence,
        generationSource: prepared.generationSource,
        id: pendingOutput.ingredientId,
        imageUrl: this.helper.buildImageIngredientUrl(
          pendingOutput.ingredientId,
        ),
        model,
        provider: 'replicate',
        status: IngredientStatus.PROCESSING,
      };
    });

    engine.registerExecutor(
      'imageGen',
      this.helper.wrapEngineExecutor(imageGenExecutor),
    );
  }

  private registerVideoGenExecutor(engine: WorkflowEngine): void {
    if (!this.replicateService && !this.falVideo) {
      return;
    }

    const videoGenExecutor = new VideoGenExecutor();
    const replicateService = this.replicateService;

    videoGenExecutor.setResolver(async (model, params, context, node) => {
      const funded = await this.authorizeMediaDispatch(node, context);
      const prepared =
        funded?.prepared.actionId === 'videoGen'
          ? funded.prepared
          : await this.providerPlan.prepareVideo({
              model,
              params,
              context,
              node,
            });
      if (prepared.provider !== 'replicate') {
        if (!funded || !this.falVideo || !this.falOutputFinalization) {
          throw new BusinessLogicException(
            'Fal workflow execution requires its funded native dispatch adapter',
          );
        }
        const falVideo = this.falVideo;
        const finalization = this.falOutputFinalization;
        // The plan's `input` is the dispatch input, so one grant set serves
        // both fields.
        const input = await this.authorizeInput(
          prepared.input,
          context,
          prepared.output.brandId,
        );
        const pending = await this.dispatchFundedMedia(funded, () =>
          this.helper.createAndLinkProcessingOutput({
            continuation: {
              actionId: 'videoGen',
              context,
              isByok: Boolean(funded.credential),
              node,
              provider: 'fal',
            },
            output: prepared.output,
            resultUrl: (id) => this.helper.buildVideoIngredientUrl(id),
            runProvider: async () => {
              const result = await falVideo.generate({
                apiKeyOverride: funded.credential?.apiKey,
                model: prepared.model,
                modelProvider: 'fal',
                organizationId: context.organizationId,
                preparedFalDispatch: {
                  ...prepared.preparedFalDispatch,
                  input,
                },
                prompt: prepared.output.generationPrompt ?? '',
                promptParams: input,
                width: 0,
                height: 0,
              });
              if (result.completion !== 'remote-output' || !result.externalId) {
                throw new BusinessLogicException(
                  'Fal returned no accepted remote video',
                );
              }
              return {
                externalId: result.externalId,
                completionQuantities: result.completionQuantities,
              };
            },
            onProviderAccepted: async (_output, continuationId) => {
              await finalization.finalize(
                continuationId,
                context.organizationId,
              );
            },
          }),
        );
        return {
          generationBriefEvidence: prepared.generationBriefEvidence,
          generationSource: prepared.generationSource,
          id: pending.ingredientId,
          model,
          provider: 'fal',
          status: IngredientStatus.PROCESSING,
          videoUrl: this.helper.buildVideoIngredientUrl(pending.ingredientId),
        };
      }
      if (!replicateService)
        throw new Error('Replicate workflow provider is unavailable');
      const byok = funded
        ? funded.credential
        : await this.byokService?.resolveApiKey(
            context.organizationId,
            ByokProvider.REPLICATE,
          );
      const input = await this.authorizeInput(
        prepared.input,
        context,
        prepared.output.brandId,
      );
      const pendingOutput = await this.dispatchFundedMedia(funded, () =>
        this.helper.createAndLinkProcessingOutput({
          continuation: {
            actionId: 'videoGen',
            context,
            isByok: Boolean(byok),
            node,
            provider: 'replicate',
          },
          output: prepared.output,
          resultUrl: (ingredientId) =>
            this.helper.buildVideoIngredientUrl(ingredientId),
          runProvider: async (_ingredientId, continuationId) =>
            replicateService.runModel(
              model,
              input,
              byok?.apiKey,
              continuationId,
            ),
        }),
      );

      return {
        generationBriefEvidence: prepared.generationBriefEvidence,
        generationSource: prepared.generationSource,
        id: pendingOutput.ingredientId,
        ...(prepared.identityLock
          ? { identityLock: prepared.identityLock }
          : {}),
        model,
        provider: 'replicate',
        status: IngredientStatus.PROCESSING,
        videoUrl: this.helper.buildVideoIngredientUrl(
          pendingOutput.ingredientId,
        ),
      };
    });

    engine.registerExecutor(
      'videoGen',
      this.helper.wrapEngineExecutor(videoGenExecutor),
    );
  }

  private registerMotionControlExecutor(engine: WorkflowEngine): void {
    const replicateService = this.replicateService;
    if (!replicateService) {
      return;
    }

    const motionControlExecutor = new MotionControlExecutor();
    motionControlExecutor.setResolver(async (model, params, context, node) => {
      const funded = await this.authorizeMediaDispatch(node, context);
      const prepared =
        funded?.prepared.actionId === 'motionControl'
          ? funded.prepared
          : await this.providerPlan.prepareMotionControl({
              model,
              params,
              context,
              node,
            });
      const byok = funded
        ? funded.credential
        : await this.byokService?.resolveApiKey(
            context.organizationId,
            ByokProvider.REPLICATE,
          );
      const input = await this.authorizeInput(
        prepared.input,
        context,
        prepared.output.brandId,
      );
      const pendingOutput = await this.dispatchFundedMedia(funded, () =>
        this.helper.createAndLinkProcessingOutput({
          continuation: {
            actionId: 'motionControl',
            context,
            isByok: Boolean(byok),
            node,
            provider: 'replicate',
          },
          output: prepared.output,
          resultUrl: (ingredientId) =>
            this.helper.buildVideoIngredientUrl(ingredientId),
          runProvider: async (_ingredientId, continuationId) =>
            replicateService.runModel(
              model,
              input,
              byok?.apiKey,
              continuationId,
            ),
        }),
      );

      return {
        generationBriefEvidence: prepared.generationBriefEvidence,
        generationSource: prepared.generationSource,
        id: pendingOutput.ingredientId,
        model,
        provider: 'replicate',
        status: IngredientStatus.PROCESSING,
        videoUrl: this.helper.buildVideoIngredientUrl(
          pendingOutput.ingredientId,
        ),
      };
    });

    engine.registerExecutor(
      'motionControl',
      this.helper.wrapEngineExecutor(motionControlExecutor),
    );
  }

  private registerLocalizationExecutors(engine: WorkflowEngine): void {
    const localizer = this.mediaLocalizationService;
    if (!localizer) return;
    const executor = new LocalizeSpeechExecutor();
    executor.setResolver(async (video, options, context) => {
      const source = await this.helper.requireMediaAsset(
        video,
        context.organizationId,
        [IngredientCategory.VIDEO],
      );
      return localizer.localize({
        ...options,
        videoId: source.id,
        organizationId: context.organizationId,
        userId: context.userId,
      });
    });
    engine.registerExecutor(
      executor.nodeType,
      this.helper.wrapEngineExecutor(executor),
    );
    engine.registerExecutor(
      'separateDialogue',
      async (node, inputs, context) => {
        const source = await this.helper.requireMediaAsset(
          inputs.get('video') ?? inputs.get('audio'),
          context.organizationId,
          [
            IngredientCategory.VIDEO,
            IngredientCategory.MUSIC,
            IngredientCategory.VOICE,
            IngredientCategory.AUDIO,
          ],
        );
        return localizer.separateDialogue({
          videoId: source.id,
          brandId: this.helper.readConfigString(node.config, 'brandId'),
          organizationId: context.organizationId,
          userId: context.userId,
        });
      },
    );
  }

  private registerTextToSpeechExecutor(engine: WorkflowEngine): void {
    const ttsExecutor = new TextToSpeechExecutor();

    if (this.elevenLabsService) {
      const elevenLabsService = this.elevenLabsService;

      ttsExecutor.setResolver(async (text, voiceId, context, node) => {
        const brandId = this.helper.requireBrandId(
          this.helper.readConfigString(node.config, 'brandId'),
          'textToSpeech',
        );
        const byok = await this.byokService?.resolveApiKey(
          context.organizationId,
          ByokProvider.ELEVENLABS,
        );
        const request = { brandId, context, node, text };
        // The organization pays its own provider account for its own key.
        if (byok) {
          return this.generateSpeech(elevenLabsService, {
            ...request,
            apiKey: byok.apiKey,
            voiceId,
          });
        }
        if (!this.stepCharge || !this.workflowSpeech)
          throw new Error('Text-to-speech charging is unavailable');
        const speech = await this.workflowSpeech.prepare({
          brandId,
          model: this.helper.readConfigString(node.config, 'model'),
          organizationId: context.organizationId,
          text,
          voiceId,
        });
        return this.stepCharge.runSpeech(
          {
            brandId,
            executionId: context.executionId ?? context.runId,
            nodeId: node.id,
            organizationId: context.organizationId,
            userId: context.userId,
          },
          speech.credits,
          () =>
            this.generateSpeech(elevenLabsService, {
              ...request,
              apiKey: speech.apiKey,
              modelId: speech.providerModelId,
              voiceId: speech.externalVoiceId,
            }),
        );
      });

      this.loggerService.log(
        'WorkflowEngineAdapterService text-to-speech executor wired with ElevenLabs',
      );
    }

    engine.registerExecutor(
      ttsExecutor.nodeType,
      this.helper.wrapEngineExecutor(ttsExecutor),
    );
  }

  private async generateSpeech(
    elevenLabsService: ElevenLabsService,
    params: {
      apiKey: string;
      brandId: string;
      context: ExecutionContext;
      modelId?: string;
      node: ExecutableNode;
      text: string;
      voiceId: string;
    },
  ) {
    const { apiKey, brandId, context, modelId, node, text, voiceId } = params;
    const pendingOutput = await this.helper.createWorkflowOutputIngredient({
      brandId,
      category: IngredientCategory.MUSIC,
      extension: MetadataExtension.MP3,
      organizationId: context.organizationId,
      userId: context.userId,
    });
    let result: Awaited<
      ReturnType<ElevenLabsService['generateAndUploadAudio']>
    >;
    try {
      result = await elevenLabsService.generateAndUploadAudio(
        voiceId,
        text,
        pendingOutput.ingredientId,
        context.organizationId,
        context.userId,
        apiKey,
        {
          languageCode: this.helper.readConfigString(node.config, 'language'),
          ...(modelId ? { modelId } : {}),
          speed:
            typeof node.config.speed === 'number'
              ? node.config.speed
              : undefined,
        },
      );
    } catch (error) {
      await this.helper.failOutput(
        pendingOutput.ingredientId,
        context.organizationId,
      );
      throw error;
    }

    await this.helper.patchMetadata(
      pendingOutput.metadataId,
      new MetadataEntity({
        hasAudio: true,
        size:
          typeof result.uploadResult.size === 'number'
            ? result.uploadResult.size
            : 0,
        duration: result.duration,
        result: result.audioUrl,
      }),
    );
    await this.helper.completeOutput(
      pendingOutput.ingredientId,
      context.organizationId,
      typeof result.uploadResult.s3Key === 'string'
        ? { s3Key: result.uploadResult.s3Key }
        : {},
    );

    return {
      audioUrl: this.helper.buildMusicIngredientUrl(pendingOutput.ingredientId),
      duration: result.duration,
      id: pendingOutput.ingredientId,
      status: IngredientStatus.GENERATED,
    };
  }

  private registerReframeExecutor(engine: WorkflowEngine): void {
    const reframeExecutor = new ReframeExecutor();

    if (this.replicateService) {
      reframeExecutor.setResolver(async (mediaUrl, params, context, node) =>
        this.runReplicateMediaTransform({
          buildInput: (_isVideo, inputKey) => ({
            [inputKey]: mediaUrl,
            aspect_ratio: params.targetAspectRatio,
          }),
          buildReturn: (ingredientId, outputCategory) => ({
            format:
              outputCategory === IngredientCategory.VIDEO ? 'video' : 'image',
            id: ingredientId,
            mediaUrl: this.helper.buildMediaIngredientUrl(
              ingredientId,
              outputCategory,
            ),
            status: IngredientStatus.PROCESSING,
            targetAspectRatio: params.targetAspectRatio,
          }),
          mediaUrl,
          modelImage: MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
          modelVideo: MODEL_KEYS.REPLICATE_LUMA_REFRAME_VIDEO,
          node,
          context,
          nodeType: 'reframe',
          transformation: TransformationCategory.REFRAMED,
        }),
      );

      this.loggerService.log(
        'WorkflowEngineAdapterService reframe executor wired with Replicate (Luma)',
      );
    }

    engine.registerExecutor(
      reframeExecutor.nodeType,
      this.helper.wrapEngineExecutor(reframeExecutor),
    );
  }

  private registerUpscaleExecutor(engine: WorkflowEngine): void {
    const upscaleExecutor = new UpscaleExecutor();

    if (this.replicateService) {
      upscaleExecutor.setResolver((mediaUrl, params, context, node) =>
        this.runFundedUpscale(mediaUrl, params, context, node),
      );

      this.loggerService.log(
        'WorkflowEngineAdapterService upscale executor wired with Replicate (Topaz)',
      );
    }

    engine.registerExecutor(
      upscaleExecutor.nodeType,
      this.helper.wrapEngineExecutor(upscaleExecutor),
    );
  }

  /**
   * Prices the upscale from the stored source before anything dispatches: an
   * unstored, foreign or unmeasured source is refused here, the output is bound
   * to its hold before Replicate sees the job, and the callback settles it.
   */
  private async runFundedUpscale(
    mediaUrl: string,
    params: { model: string; scale: string },
    context: ExecutionContext,
    node: ExecutableNode,
  ) {
    const replicateService = this.replicateService;
    if (!replicateService || !this.upscaleFunding) {
      throw new Error('Upscale funding is unavailable');
    }
    const asset = await this.helper.requireMediaAsset(
      mediaUrl,
      context.organizationId,
      [IngredientCategory.IMAGE, IngredientCategory.VIDEO],
    );
    const brandId =
      this.helper.readConfigString(node.config, 'brandId') ?? asset.brandId;
    const isVideo = asset.category === IngredientCategory.VIDEO;
    const funding = await this.upscaleFunding.fund({
      brandId,
      category: asset.category,
      organizationId: context.organizationId,
      scale: params.scale,
      source: asset,
      targetFps: node.config.fps,
      targetResolution: node.config.resolution,
      userId: context.userId,
    });
    try {
      const pending = await this.helper.createAndLinkProcessingOutput({
        continuation: {
          actionId: 'upscale',
          context,
          node,
          provider: 'replicate',
        },
        output: {
          brandId,
          category: asset.category,
          extension: isVideo ? MetadataExtension.MP4 : MetadataExtension.JPG,
          model: funding.model,
          organizationId: context.organizationId,
          parentIngredientId: asset.id,
          transformations: [TransformationCategory.UPSCALED],
          userId: context.userId,
        },
        resultUrl: (ingredientId) =>
          this.helper.buildMediaIngredientUrl(ingredientId, asset.category),
        runProvider: (ingredientId, continuationId) =>
          this.dispatchFundedReplicate(
            funding,
            { context, continuationId, ingredientId },
            () =>
              replicateService.runModel(
                funding.model,
                {
                  [isVideo ? 'video' : 'image']: funding.sourceUrl,
                  ...funding.providerInput,
                },
                undefined,
                continuationId,
              ),
          ),
      });
      return {
        id: pending.ingredientId,
        mediaUrl: this.helper.buildMediaIngredientUrl(
          pending.ingredientId,
          asset.category,
        ),
        model: funding.model,
        scale: params.scale,
        status: IngredientStatus.PROCESSING,
      };
    } finally {
      await funding.releasePool();
    }
  }

  private dispatchFundedReplicate<T>(
    funding: FundedSubmission,
    target: {
      context: ExecutionContext;
      continuationId: string;
      ingredientId: string;
    },
    submit: () => Promise<T>,
  ): Promise<T> {
    return dispatchFundedSubmission({
      failContinuation: (input) =>
        this.helper.failProviderContinuationSubmission(input),
      funding,
      isRejected: isReplicateSubmissionRejected,
      submit,
      target,
    });
  }

  private async runReplicateMediaTransform<TOutput>(params: {
    mediaUrl: string;
    context: ExecutionContext;
    node: ExecutableNode;
    nodeType: string;
    modelVideo: string;
    modelImage: string;
    transformation: TransformationCategory;
    buildInput: (isVideo: boolean, inputKey: string) => Record<string, unknown>;
    buildReturn: (
      ingredientId: string,
      outputCategory: IngredientCategory,
    ) => TOutput;
  }): Promise<TOutput> {
    const { replicateService, stepCharge } = this;
    if (!replicateService || !stepCharge) {
      throw new Error('Reframe charging is unavailable');
    }

    const outputCategory = this.helper.resolveMediaOutputCategory(
      params.mediaUrl,
    );
    const isVideo = outputCategory === IngredientCategory.VIDEO;
    const model = isVideo ? params.modelVideo : params.modelImage;
    const inputKey = isVideo ? 'video' : 'image';
    const parentIngredientId = this.helper.extractIngredientId(params.mediaUrl);
    const brandId = await this.helper.resolveBrandIdFromInputOrFail(
      this.helper.readConfigString(params.node.config, 'brandId'),
      params.mediaUrl,
      params.nodeType,
      params.context.organizationId,
    );
    // Only the stable Library URL can be signed by the id in it. A signed URL
    // names the stored file instead, and is already fetchable.
    const isStableLibraryUrl =
      parentIngredientId !== undefined &&
      this.helper.buildMediaIngredientUrl(
        parentIngredientId,
        outputCategory,
      ) === params.mediaUrl;
    const unsignedInput = params.buildInput(isVideo, inputKey);
    const input = isStableLibraryUrl
      ? await this.authorizeInput(unsignedInput, params.context, brandId)
      : unsignedInput;
    const funding = await stepCharge.fundReframe({
      brandId,
      isVideo,
      organizationId: params.context.organizationId,
      userId: params.context.userId,
    });
    try {
      const pendingOutput = await this.helper.createAndLinkProcessingOutput({
        continuation: {
          actionId: params.nodeType,
          context: params.context,
          node: params.node,
          provider: 'replicate',
        },
        output: {
          brandId,
          category: outputCategory,
          extension: isVideo ? MetadataExtension.MP4 : MetadataExtension.JPG,
          model,
          organizationId: params.context.organizationId,
          parentIngredientId,
          transformations: [params.transformation],
          userId: params.context.userId,
        },
        resultUrl: (ingredientId) =>
          this.helper.buildMediaIngredientUrl(ingredientId, outputCategory),
        runProvider: (ingredientId, continuationId) =>
          this.dispatchFundedReplicate(
            funding,
            { context: params.context, continuationId, ingredientId },
            () =>
              replicateService.runModel(
                model,
                input,
                undefined,
                continuationId,
              ),
          ),
      });

      return params.buildReturn(pendingOutput.ingredientId, outputCategory);
    } finally {
      await funding.releasePool();
    }
  }

  /**
   * Provider input with its internal media URLs replaced by fresh grants (see
   * `authorizeProviderInput`). Call it before `createAndLinkProcessingOutput`:
   * that records the submission intent, and a lookup that fails after it looks
   * like a possible provider submission, so its credit hold is never returned.
   */
  private authorizeInput(
    input: Record<string, unknown>,
    context: ExecutionContext,
    brandId?: string,
  ): Promise<Record<string, unknown>> {
    return this.providerPlan.authorizeProviderInput(input, {
      brandId,
      organizationId: context.organizationId,
      userId: context.userId,
    });
  }

  private authorizeMediaDispatch(
    node: ExecutableNode,
    context: ExecutionContext,
  ): Promise<ValidatedWorkflowMediaDispatch | undefined> {
    return (
      this.dispatchAdmission?.authorize(node, context) ??
      Promise.resolve(undefined)
    );
  }

  private async dispatchFundedMedia<T>(
    funded: ValidatedWorkflowMediaDispatch | undefined,
    callback: () => Promise<T>,
  ): Promise<T> {
    if (!funded) {
      return callback();
    }
    const current = currentWorkflowGenerationDispatch();
    if (
      !current ||
      current.executionId !== funded.executionId ||
      current.operationId !== funded.operationId
    ) {
      throw new BusinessLogicException(
        'Workflow dispatch context is unavailable',
      );
    }
    return runWithWorkflowGenerationDispatch(
      {
        ...current,
        dispatchFingerprint: funded.dispatchFingerprint,
      },
      callback,
    );
  }
}
