import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import { transitionIngredientStatus } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { assertProviderOfferAvailable } from '@api/collections/models/utils/assert-provider-offer-available.util';
import {
  KLING_45_FAL_IMAGE,
  KLING_45_FAL_TEXT,
  mapProviderOfferInput,
} from '@api/collections/models/utils/provider-offer-input.util';
import type {
  CreateVideoPlaceholderActivityParams,
  DispatchVideoGenerationParams,
  VideoGenerationContext,
  VideoGenerationProviderResult,
  VideoGenerationSaveDocumentsResult,
} from '@api/collections/videos/services/video-generation.types';
import {
  VideoGenerationAlreadyClaimedError,
  VideoGenerationDispatchClaimService,
} from '@api/collections/videos/services/video-generation-dispatch-claim.service';
import {
  toVideoDispatchException,
  videoDispatchFailureReason,
  videoFailureReason,
} from '@api/collections/videos/services/video-generation-dispatch-error.util';
import { emptyStyleToNull } from '@api/collections/videos/services/video-generation-model.util';
import {
  resolveVideoOutputPlacement,
  videoGenerationStartDetail,
} from '@api/collections/videos/services/video-generation-output.util';
import { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { assertRoutedOfferCurrent } from '@api/collections/videos/services/video-generation-routed-offer.util';
import {
  type SubmissionAttemptOutcome,
  VideoGenerationSubmissionTracker,
} from '@api/collections/videos/services/video-generation-submission-tracker';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import { falCompletionObserver } from '@api/helpers/utils/credits/fal-completion-observer.util';
import type { DeferredCreditsRequest } from '@api/helpers/utils/credits/generation-credit-cost.util';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { toRedactedVideoGenerationBriefProviderData } from '@api/services/generation-brief';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { bindFliqVideoCredential } from '@api/services/integrations/fliq/fliq-video-credential';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { isCinemaStudioModel } from '@api/services/integrations/higgsfield/helpers/higgsfield.catalog';
import { isReplicateQuotaError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import {
  resolveMediaGenerationReceiptBrand,
  resolveMediaGenerationReceiptPrompts,
  resolveMediaGenerationReceiptSurface,
} from '@api/services/media-generation-receipts/media-generation-receipt-input.util';
import { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import {
  HEYGEN_VIDEO_OFFER,
  MODEL_KEYS,
  MODEL_OUTPUT_CAPABILITIES,
} from '@genfeedai/contracts/constants';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { isAxiosError } from 'axios';

type StartedVideoGeneration = VideoGenerationProviderResult & {
  externalId: string;
};

const MAX_PARALLEL_VIDEO_OUTPUTS = 4;

@Traced()
@Injectable()
export class VideoGenerationExecutionService {
  private readonly submissions = new VideoGenerationSubmissionTracker();

  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly generationBilling: GenerationBillingService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly providerDispatchService: VideoGenerationProviderDispatchService,
    private readonly pollScheduler: VideoGenerationPollSchedulerService,
    private readonly sharedService: SharedService,
    private readonly videosService: VideosService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly webhooksService: WebhooksService,
    private readonly mediaReceipts: MediaGenerationReceiptsService,
    private readonly dispatchClaims: VideoGenerationDispatchClaimService,
  ) {}

  async execute(context: VideoGenerationContext): Promise<void> {
    const accepted = new Set<string>();
    let outputErrors: Map<string, unknown> | undefined;
    const outputs = context.createVideoDto.outputs || 1;
    this.loggerService.debug('Video generation request received', {
      model: context.model,
      outputs,
      rawOutputs: context.createVideoDto.outputs,
    });

    try {
      await this.createPlaceholderActivity({
        brandId: context.brand.id,
        ingredientId: context.ingredientData.id,
        model: context.model,
        organizationId: context.user.organizationId,
        userId: context.user.userId ?? context.user.id,
      });
      const isBatchSupported =
        MODEL_OUTPUT_CAPABILITIES[context.model]?.isBatchSupported ?? false;
      const placement = resolveVideoOutputPlacement(isBatchSupported, outputs);
      if (placement === 'batch') {
        await this.createBatchOutputs(context, outputs, accepted);
      } else if (placement === 'sequential') {
        outputErrors = new Map<string, unknown>();
        await this.createSequentialOutputs(
          context,
          outputs,
          accepted,
          outputErrors,
        );
      } else {
        await this.admitOutput(
          context,
          context.ingredientData.id.toString(),
          outputs,
        );
        const generation = await this.dispatch(context);
        accepted.add(context.ingredientData.id.toString());
        await this.persistAcceptedOutput(
          context,
          context.ingredientData.id.toString(),
          context.metadataData.id,
          generation,
        );
        await this.completeOrScheduleOutput(
          context,
          context.ingredientData.id.toString(),
          generation,
        );
      }
    } catch (error: unknown) {
      try {
        await this.failPendingOutputs(context, error, accepted, outputErrors);
      } finally {
        if (
          accepted.size === 0 &&
          !context.pendingIngredientIds.some(
            (id) =>
              this.submissions.hasUnresolvedStartedAttempt(
                context,
                id,
                outputErrors?.get(id) ?? error,
              ) ||
              this.submissions.hasUncertainCinemaSubmission(
                context,
                [id],
                outputErrors?.get(id) ?? error,
              ),
          )
        ) {
          context.isFailureConfirmed = true;
          await this.releaseClaim(context);
        }
      }
      throw toVideoDispatchException(error, accepted.size);
    }
  }

  async failPlaceholderBeforeDispatch(
    context: VideoGenerationContext,
    error: unknown,
  ): Promise<never> {
    try {
      await this.failPendingOutputs(context, error);
    } finally {
      try {
        await this.releaseClaim(context);
      } finally {
        // This producer calls here before execute/output binding. Close unused
        // admission through the existing durable group fence; already bound or
        // ambiguous provider work still requires its normal terminal evidence.
        if (
          context.request &&
          !(error instanceof VideoGenerationAlreadyClaimedError) &&
          !this.submissions.hasStarted(context)
        )
          await this.generationBilling.releasePool(
            context.request as unknown as GenerationBillingRequest,
          );
      }
    }
    throw error;
  }

  private async createBatchOutputs(
    context: VideoGenerationContext,
    outputs: number,
    accepted: Set<string>,
  ): Promise<void> {
    await this.admitOutput(
      context,
      context.ingredientData.id.toString(),
      outputs,
    );
    const additionalDocuments: VideoGenerationSaveDocumentsResult[] = [];
    for (let index = 1; index < outputs; index += 1) {
      const documents = await this.createAdditionalDocuments(context);
      const id = documents.ingredientData.id.toString();
      context.pendingIngredientIds.push(id);
      additionalDocuments.push(documents);
      await this.admitOutput(context, id, outputs);
    }
    const generation = await this.dispatch(
      context,
      undefined,
      context.pendingIngredientIds,
    );
    const documents = [
      {
        ingredientData: context.ingredientData,
        metadataData: context.metadataData,
      },
      ...additionalDocuments,
    ];
    for (const { ingredientData } of documents)
      accepted.add(ingredientData.id.toString());
    await Promise.all(
      documents.map(({ ingredientData, metadataData }, index) =>
        this.persistAcceptedOutput(
          context,
          ingredientData.id.toString(),
          metadataData.id,
          { ...generation, externalId: `${generation.externalId}_${index}` },
        ),
      ),
    );
    await Promise.all(
      documents.map(({ ingredientData }, index) =>
        this.completeOrScheduleOutput(
          context,
          ingredientData.id.toString(),
          generation,
          index,
        ),
      ),
    );
    await Promise.all(
      additionalDocuments.map(({ ingredientData }) =>
        this.createPlaceholderActivity({
          brandId: context.brand.id,
          ingredientId: ingredientData.id,
          model: context.model,
          organizationId: context.user.organizationId,
          userId: context.user.userId ?? context.user.id,
        }),
      ),
    );
  }

  private async createSequentialOutputs(
    context: VideoGenerationContext,
    outputs: number,
    accepted: Set<string>,
    outputErrors: Map<string, unknown>,
  ): Promise<void> {
    const allTasks: Promise<void>[] = [];
    const inFlight = new Set<Promise<void>>();
    let launchError: unknown;
    let hasLaunchError = false;

    for (let index = 0; index < outputs; index += 1) {
      if (inFlight.size >= MAX_PARALLEL_VIDEO_OUTPUTS) {
        await Promise.race(inFlight).catch(() => undefined);
      }

      let signalDispatchStarted!: () => void;
      let rejectDispatchStarted!: (reason: unknown) => void;
      const dispatchStarted = new Promise<void>((resolve, reject) => {
        signalDispatchStarted = resolve;
        rejectDispatchStarted = reject;
      });
      let started = false;
      const markDispatchStarted = () => {
        if (!started) {
          started = true;
          signalDispatchStarted();
        }
      };

      const task = (async () => {
        let id: string | undefined;
        try {
          const documents =
            index === 0
              ? {
                  ingredientData: context.ingredientData,
                  metadataData: context.metadataData,
                }
              : await this.createAdditionalDocuments(context);
          id = documents.ingredientData.id.toString();
          if (index > 0) context.pendingIngredientIds.push(id);
          await this.admitOutput(context, id, outputs);
          const generation = await this.dispatch(
            context,
            index + 1,
            [id],
            documents.metadataData.id,
            markDispatchStarted,
          );
          accepted.add(id);
          await this.persistAcceptedOutput(
            context,
            id,
            documents.metadataData.id,
            generation,
          );
          await this.completeOrScheduleOutput(context, id, generation);
          if (index > 0)
            await this.createPlaceholderActivity({
              brandId: context.brand.id,
              ingredientId: documents.ingredientData.id,
              model: context.model,
              organizationId: context.user.organizationId,
              userId: context.user.userId ?? context.user.id,
            });
        } catch (error: unknown) {
          if (id) outputErrors.set(id, error);
          if (!started) {
            started = true;
            rejectDispatchStarted(error);
          }
          throw error;
        }
      })();

      allTasks.push(task);
      inFlight.add(task);
      void task.finally(() => inFlight.delete(task)).catch(() => undefined);

      try {
        await dispatchStarted;
      } catch (error: unknown) {
        hasLaunchError = true;
        launchError = error;
        break;
      }
    }

    const settled = await Promise.allSettled(allTasks);
    if (hasLaunchError) {
      throw launchError;
    }
    const firstFailure = settled.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (firstFailure) {
      throw firstFailure.reason;
    }
  }

  private async persistAcceptedOutput(
    context: VideoGenerationContext,
    ingredientId: string,
    metadataId: string,
    generation: StartedVideoGeneration,
  ): Promise<void> {
    void this.mediaReceipts.recordAccepted({
      organizationId: context.user.organizationId,
      ingredientId,
      provider: generation.provider,
      model: context.model,
      externalId: generation.externalId,
    });
    try {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({
          externalId: generation.externalId,
          externalProvider: generation.provider,
        }),
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted video metadata persistence failed',
        error,
        { ingredientId },
      );
      try {
        await this.generationBilling.rememberAcceptedOutput({
          ingredientId,
          externalId: generation.externalId,
          organizationId: context.user.organizationId,
          userId: context.user.userId,
        });
      } catch (recoveryError: unknown) {
        this.loggerService.error(
          'Accepted video attachment recovery failed; retain its funding',
          recoveryError,
          { ingredientId, externalId: generation.externalId },
        );
      }
    }
  }

  private createAdditionalDocuments(
    context: VideoGenerationContext,
  ): Promise<VideoGenerationSaveDocumentsResult> {
    return this.sharedService.createMediaDocuments(context.user, {
      origin: IngredientOrigin.GENERATED,
      brandId: context.brand.id,
      category: IngredientCategory.VIDEO,
      duration: context.createVideoDto.duration,
      extension: MetadataExtension.MP4,
      generationPrompt:
        context.generationHarness?.enhancedPrompt ??
        context.promptData.original,
      generationHarness: context.generationHarness,
      generationSeed: context.createVideoDto.seed,
      ...(context.generationSource
        ? { generationSource: context.generationSource }
        : {}),
      hasAudio: context.createVideoDto.isAudioEnabled,
      height: context.height,
      language: context.createVideoDto.language,
      model: context.model,
      negativePrompt: context.createVideoDto.negativePrompt,
      organizationId: context.brand.organizationId,
      ...(context.briefEvidence
        ? {
            providerData: toRedactedVideoGenerationBriefProviderData(
              context.briefEvidence,
            ),
          }
        : {}),
      promptId: context.promptData.id,
      resolution: context.createVideoDto.resolution,
      scope: context.createVideoDto.scope,
      sourceIds: [
        ...new Set([
          ...context.referenceIds,
          ...(context.createVideoDto.endFrame
            ? [context.createVideoDto.endFrame]
            : []),
          ...(context.createVideoDto.videoReferences ?? []),
          ...(context.createVideoDto.audioReferences ?? []),
        ]),
      ],
      status: IngredientStatus.PROCESSING,
      style: emptyStyleToNull(context.createVideoDto.style),
      tagIds: context.createVideoDto.tags,
      width: context.width,
    });
  }

  prepareProviderDispatch(context: VideoGenerationContext): void {
    context.preparedFalDispatch =
      this.providerDispatchService.prepareFalDispatch(
        this.dispatchParams(context),
      );
  }

  private dispatchParams(
    context: VideoGenerationContext,
  ): DispatchVideoGenerationParams {
    return {
      abortSignal: context.abortSignal,
      preparedFalDispatch: context.preparedFalDispatch,
      apiKeyOverride: this.resolveByokApiKeyOverride(context),
      byokProvider: (context.request as unknown as DeferredCreditsRequest)
        ?.creditsConfig?.provider,
      duration: context.createVideoDto.duration,
      height: context.height,
      imageUrl: context.referenceImageUrls[0],
      model: context.model,
      modelEndpoint: context.modelEndpoint,
      modelInputSchema: context.modelInputSchema,
      modelProvider: context.modelProvider,
      modelSchemaFamily: context.modelSchemaFamily,
      organizationId: context.user.organizationId,
      prompt: context.promptInput.prompt || '',
      promptParams: context.promptParams,
      width: context.width,
    };
  }

  /**
   * One key per logical generation, from the placeholder ingredient ids the
   * generation fills. Those ids exist before any provider call and do not
   * change on a retry.
   */
  private idempotencyKey(ingredientIds: readonly string[]): string {
    return `video-generation-${[...ingredientIds].sort().join('-')}`;
  }

  /**
   * A failed release must not replace the dispatch error the caller needs. The
   * claim stays `pending` and reopens once its placeholder times out.
   */
  private async releaseClaim(context: VideoGenerationContext): Promise<void> {
    try {
      await this.dispatchClaims.releaseFailed(context);
    } catch (error: unknown) {
      this.loggerService.error('Video dispatch claim release failed', error, {
        ingredientId: context.ingredientData.id.toString(),
      });
    }
  }

  /**
   * Runs immediately before every provider POST. The durable claim marker is
   * written first and the POST is never sent when it fails, so a claim that is
   * still `pending` after a crash provably did not reach a provider.
   */
  private async beginProviderSubmission(
    context: VideoGenerationContext,
    ingredientIds: readonly string[],
    attempt: SubmissionAttemptOutcome,
  ): Promise<void> {
    const config = (context.request as unknown as DeferredCreditsRequest)
      ?.creditsConfig;
    const key = config?.byokApiKeyOverride;
    if (config?.provider === 'fliq' && key) {
      await this.metadataService.prisma.$transaction(
        (tx) =>
          bindFliqVideoCredential(
            tx,
            context.user.organizationId,
            ingredientIds,
            key,
          ),
        { isolationLevel: 'Serializable' },
      );
    }
    await this.dispatchClaims.markSubmissionStarted(context);
    attempt.started = true;
    this.submissions.beginSubmission(context, ingredientIds);
  }

  private async dispatch(
    context: VideoGenerationContext,
    output?: number,
    ingredientIds: readonly string[] = [context.ingredientData.id.toString()],
    metadataId: string = context.metadataData.id,
    onDispatchStarted?: () => void,
  ): Promise<StartedVideoGeneration> {
    await this.dispatchClaims.bindOutputs(context, ingredientIds);
    const quote = (
      context.request as unknown as DeferredCreditsRequest | undefined
    )?.creditsConfig?.modelQuote;
    const routed = quote?.routedDispatch;
    if (routed && quote) {
      const nativeInput =
        context.preparedFalDispatch?.input ?? context.promptParams;
      const targets = [
        routed,
        ...(routed.fallback && !this.resolveByokApiKeyOverride(context)
          ? [routed.fallback]
          : []),
      ];
      for (const [index, target] of targets.entries()) {
        const registration = await assertProviderOfferAvailable(
          this.metadataService.prisma,
          target.offerId,
          target.provider,
          context.user.organizationId,
        );
        assertRoutedOfferCurrent(registration, target, quote.rateVersion);
        const input =
          target.executionModelKey === context.model
            ? nativeInput
            : mapProviderOfferInput(
                registration.providerInputSchema,
                {
                  ...quote.quantities,
                  providerInput: nativeInput,
                },
                { endpoint: target.endpoint, provider: target.provider },
              );
        if (!input)
          throw new HttpException(
            'Provider input is incompatible with this quote.',
            HttpStatus.CONFLICT,
          );
        // The reviewed fal registration covers both tasks. Use the same
        // frame-specific endpoint as the native preparation, also on failover.
        const endpoint =
          target.provider === 'fal' &&
          (context.model === HEYGEN_VIDEO_OFFER.modelKey ||
            context.model === MODEL_KEYS.FAL_GOOGLE_GEMINI_OMNI_FLASH) &&
          target.executionModelKey === context.model &&
          context.preparedFalDispatch
            ? context.preparedFalDispatch.endpoint
            : target.endpoint === KLING_45_FAL_TEXT &&
                (input.start_image_url || input.end_image_url)
              ? KLING_45_FAL_IMAGE
              : target.endpoint;
        if (target.provider === 'higgsfield' || target.provider === 'beatapi') {
          await this.metadataService.patch(
            metadataId,
            new MetadataEntity({ externalProvider: target.provider }),
          );
        }
        const attempt: SubmissionAttemptOutcome = { started: false };
        this.submissions.recordAttempt(context, ingredientIds, attempt);
        try {
          const dispatchPromise = this.providerDispatchService.dispatch({
            ...this.dispatchParams(context),
            idempotencyKey: this.idempotencyKey(ingredientIds),
            isRoutedOffer: true,
            model: target.executionModelKey,
            modelEndpoint: endpoint,
            modelProvider: target.provider,
            modelInputSchema: isRecord(registration.providerInputSchema)
              ? registration.providerInputSchema
              : undefined,
            modelSchemaFamily: target.schemaFamily ?? undefined,
            promptParams: input,
            preparedFalDispatch:
              target.provider === 'fal' ? { endpoint, input } : undefined,
            onProviderSubmissionStarted: () =>
              this.beginProviderSubmission(context, ingredientIds, attempt),
            onProviderJobQueued: (externalRef) =>
              this.storeQueuedJobRef(metadataId, externalRef),
          });
          onDispatchStarted?.();
          const result = await dispatchPromise;
          if (!result.externalId) throw this.generationStartError(output);
          context.modelProvider = result.provider;
          return { ...result, externalId: result.externalId };
        } catch (error: unknown) {
          attempt.error = error;
          // A timeout, a missing job id, or a terminal failure after acceptance
          // is never evidence that another POST would be safe.
          const refused = isOfferRefusal(target.provider, error);
          if (
            !refused ||
            context.abortSignal?.aborted ||
            index === targets.length - 1
          )
            throw error;
          this.loggerService.warn(
            'Retrying generation on the next reviewed provider offer',
            {
              ingredientId: context.ingredientData.id,
              failedProvider: target.provider,
              nextProvider: targets[index + 1]?.provider,
            },
          );
        }
      }
      throw this.generationStartError(output);
    }
    const externalProvider = this.providerDispatchService.providerFor(
      context.model,
      context.modelProvider,
    );
    if (externalProvider) {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({ externalProvider }),
      );
    }
    const attempt: SubmissionAttemptOutcome = { started: false };
    this.submissions.recordAttempt(context, ingredientIds, attempt);
    try {
      const dispatchPromise = this.providerDispatchService.dispatch({
        ...this.dispatchParams(context),
        idempotencyKey: this.idempotencyKey(ingredientIds),
        onProviderSubmissionStarted: () =>
          this.beginProviderSubmission(context, ingredientIds, attempt),
        onProviderJobQueued: (externalRef) =>
          this.storeQueuedJobRef(metadataId, externalRef),
      });
      onDispatchStarted?.();
      const result = await dispatchPromise;
      if (!result.externalId) {
        throw this.generationStartError(output);
      }
      return { ...result, externalId: result.externalId };
    } catch (error: unknown) {
      attempt.error = error;
      throw error;
    }
  }

  /**
   * Keeps what a cancel needs while the provider still works on the job. The
   * output is not accepted until the finished job's URL replaces it.
   */
  private async storeQueuedJobRef(
    metadataId: string,
    externalRef: string,
  ): Promise<void> {
    await this.metadataService.patch(
      metadataId,
      new MetadataEntity({ externalId: externalRef }),
    );
  }

  private async completeOrScheduleOutput(
    context: VideoGenerationContext,
    ingredientId: string,
    generation: StartedVideoGeneration,
    outputIndex?: number,
  ): Promise<void> {
    if (generation.completion === 'remote-output') {
      await this.webhooksService.processMediaForIngredient(
        ingredientId,
        IngredientCategory.VIDEO,
        generation.externalId,
        generation.externalId,
        generation.provider === 'fal'
          ? falCompletionObserver(this.generationBilling, this.loggerService, {
              externalId: generation.externalId,
              ingredientId,
              modelKey: context.model,
              organizationId: context.user.organizationId,
            })
          : undefined,
      );
      return;
    }
    await this.pollScheduler.schedule(generation, {
      ingredientId,
      organizationId: context.user.organizationId,
      isByok: Boolean(this.resolveByokApiKeyOverride(context)),
      ...(outputIndex === undefined ? {} : { outputIndex }),
    });
  }

  private resolveByokApiKeyOverride(
    context: VideoGenerationContext,
  ): string | undefined {
    return (context.request as unknown as DeferredCreditsRequest | undefined)
      ?.creditsConfig?.byokApiKeyOverride;
  }

  private generationStartError(output?: number): HttpException {
    return new HttpException(
      {
        detail: videoGenerationStartDetail(output),
        title: 'Generation failed',
      },
      HttpStatus.BAD_GATEWAY,
    );
  }

  private async failPendingOutputs(
    context: VideoGenerationContext,
    error: unknown,
    accepted = new Set<string>(),
    outputErrors?: ReadonlyMap<string, unknown>,
  ): Promise<void> {
    this.loggerService.error('VideoGenerationService create failed', error);
    const errorForOutput = (ingredientId: string): unknown =>
      outputErrors ? outputErrors.get(ingredientId) : error;
    const failedIds = context.pendingIngredientIds.filter(
      (id) =>
        !accepted.has(id) &&
        !this.submissions.hasUncertainCinemaSubmission(
          context,
          [id],
          errorForOutput(id),
        ),
    );
    if (
      (context.request as unknown as DeferredCreditsRequest | undefined)
        ?.creditsConfig?.modelQuote
    ) {
      await Promise.all(
        failedIds.map(async (pendingId) => {
          const outputError = errorForOutput(pendingId);
          if (
            this.submissions.hasUnresolvedStartedAttempt(
              context,
              pendingId,
              outputError,
            )
          ) {
            this.loggerService.error(
              'Video provider submission outcome is unknown; retain funding',
              outputError ?? error,
              { ingredientId: pendingId },
            );
            return;
          }
          const failureReason = videoDispatchFailureReason(
            outputError ?? error,
          );
          const claimed = await transitionIngredientStatus(this.videosService, {
            data: {
              generationError: failureReason,
              isGenerationFailureConfirmed: true,
            },
            from: IngredientStatus.PROCESSING,
            id: pendingId,
            organizationId: context.user.organizationId,
            to: IngredientStatus.FAILED,
          });
          if (!claimed) return;
          await this.releaseOutputCredits(context, pendingId);
          await this.failedGenerationService.notifyFailedGeneration({
            ingredientId: pendingId,
            organizationId: context.user.organizationId,
            userId: context.user.userId,
            websocketUrl: WebSocketPaths.video(pendingId),
            websocketMessage: failureReason,
          });
        }),
      );
      return;
    }
    await Promise.all(
      failedIds.map((pendingId) =>
        this.releaseOutputCredits(context, pendingId),
      ),
    );
    await Promise.all(
      failedIds.map((pendingId) => {
        const outputError = errorForOutput(pendingId) ?? error;
        return this.failedGenerationService.handleFailedVideoGeneration(
          this.videosService,
          pendingId,
          context.user.organizationId,
          WebSocketPaths.video(pendingId),
          context.user.id,
          getUserRoomName(context.user.id),
          {
            brandId: context.brand.id.toString(),
            key: ActivityKey.VIDEO_FAILED,
            organizationId: context.user.organizationId,
            source: ActivitySource.VIDEO_GENERATION,
            userId: context.user.userId,
            value: JSON.stringify({
              error: (outputError as Error)?.message || 'Generation failed',
              ingredientId: pendingId,
            }),
          },
          videoFailureReason(outputError),
        );
      }),
    );
  }

  /**
   * Admits one output for dispatch: opens its generation receipt (detached,
   * never blocking) and binds an even share of the request's credit hold
   * before dispatch, so a fast webhook finds the hold.
   */
  private async admitOutput(
    context: VideoGenerationContext,
    ingredientId: string,
    outputs: number,
  ): Promise<void> {
    this.openReceipt(context, ingredientId, outputs);
    const request = context.request as unknown as GenerationBillingRequest;
    const amount = request?.creditsConfig?.amount;
    if (amount === undefined) {
      return;
    }
    await this.generationBilling.bindOutput(request, {
      credits: amount / Math.max(outputs, 1),
      ingredientId,
      ...(isCinemaStudioModel(context.model)
        ? { submissionIntentProvider: 'higgsfield' }
        : {}),
    });
  }

  private openReceipt(
    context: VideoGenerationContext,
    ingredientId: string,
    outputs: number,
  ): void {
    const dto = context.createVideoDto;
    void this.mediaReceipts.open({
      organizationId: context.user.organizationId,
      brandId: String(context.brand.id),
      actorId: context.user.userId ?? context.user.id,
      isApiKey: context.user.isApiKey,
      apiKeyId: context.user.apiKeyId,
      scopes: context.user.scopes,
      ingredientId,
      parentIngredientId: String(context.ingredientData.id),
      mediaKind: 'video',
      surface: resolveMediaGenerationReceiptSurface(),
      ...resolveMediaGenerationReceiptBrand(context.generationHarness),
      provider:
        this.providerDispatchService.providerFor(
          context.model,
          context.modelProvider,
        ) ??
        context.modelProvider ??
        'unknown',
      model: context.model,
      ...resolveMediaGenerationReceiptPrompts({
        harness: context.generationHarness,
        fallbackPrompt: dto.text ?? '',
        dispatched: [
          context.preparedFalDispatch?.input.prompt,
          context.promptInput.prompt,
        ],
      }),
      generationParameters: {
        width: context.width,
        height: context.height,
        outputs,
        ...(dto.duration !== undefined ? { duration: dto.duration } : {}),
        ...(dto.resolution ? { resolution: dto.resolution } : {}),
      },
    });
  }

  private async releaseOutputCredits(
    context: VideoGenerationContext,
    ingredientId: string,
  ): Promise<void> {
    try {
      await this.generationBilling.releaseOutput(
        ingredientId,
        context.user.organizationId,
      );
    } catch (error: unknown) {
      this.loggerService.error('Video credit release failed', error, {
        ingredientId,
      });
    }
  }

  private async createPlaceholderActivity(
    params: CreateVideoPlaceholderActivityParams,
  ): Promise<void> {
    const activity = await this.activityRecorder.record({
      brandId: params.brandId,
      entityId: params.ingredientId,
      entityModel: ActivityEntityModel.INGREDIENT,
      key: ActivityKey.VIDEO_PROCESSING,
      organizationId: params.organizationId,
      source: ActivitySource.VIDEO_GENERATION,
      userId: params.userId,
      value: JSON.stringify({
        ingredientId: params.ingredientId.toString(),
        model: params.model,
        type: 'generation',
      }),
    });
    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id.toString(),
      label: 'Video Generation',
      progress: 0,
      room: getUserRoomName(params.userId),
      status: 'processing',
      taskId: params.ingredientId.toString(),
      userId: params.userId,
    });
  }
}

function isOfferRefusal(provider: string, error: unknown): boolean {
  if (provider === 'replicate')
    return (
      isReplicateQuotaError(error) &&
      (error.statusCode === 402 || error.statusCode === 429)
    );
  if (provider === 'heygen')
    return error instanceof HeyGenSubmissionRejectedError;
  return (
    provider === 'fal' &&
    ((error instanceof FalOutOfCreditError && !!error.providerBalance) ||
      (isAxiosError(error) && error.response?.status === 429))
  );
}
