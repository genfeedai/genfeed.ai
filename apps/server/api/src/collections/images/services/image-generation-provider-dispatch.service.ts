import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type {
  ImageGenerationCompletionPlan,
  ImageGenerationContext,
  ImageGenerationProviderResult,
  ImageGenerationSaveDocumentsResult,
  ImageGenerationSavedIngredient,
  ImageOutputDisposition,
  PreparedImageGenerationProvider,
} from '@api/collections/images/services/image-generation.types';
import {
  allocateBatchDocuments,
  buildAdditionalImageDocumentParams,
  failUnproducedBatchOutput,
  requireExternalId,
} from '@api/collections/images/services/image-generation-batch.util';
import { releaseImageOutput } from '@api/collections/images/services/image-generation-completion.util';
import { ImageGenerationDispatchClaimService } from '@api/collections/images/services/image-generation-dispatch-claim.service';
import {
  resolveImageDispatchExecutePath,
  shouldFailAdditionalActivity,
  shouldTrackSequentialOutputInResponse,
} from '@api/collections/images/services/image-generation-dispatch-path.util';
import { ImageGenerationFailureEventsService } from '@api/collections/images/services/image-generation-failure-events.service';
import {
  hydrateImageGenerationContext,
  resolveQueuedByokKey,
  serializeImageGenerationJobData,
} from '@api/collections/images/services/image-generation-job.util';
import {
  createImagePlaceholderActivity,
  finalizeReturnedImageOutput,
  handleImageProviderFailure,
} from '@api/collections/images/services/image-generation-output-finalization.util';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { ImageGenerationQueueService } from '@api/collections/images/services/image-generation-queue.service';
import { ImageGenerationReceiptsService } from '@api/collections/images/services/image-generation-receipts.service';
import {
  applyRoutedDispatch,
  installRoutedFallback,
} from '@api/collections/images/services/image-generation-routed-dispatch.util';
import { ImagesService } from '@api/collections/images/services/images.service';
import { prepareImageGenerationProvider } from '@api/collections/images/services/prepare-image-generation-provider.util';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { transitionIngredientStatus } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { RequestWithContext } from '@api/common/middleware/request-context.middleware';
import type { DeferredCreditsRequest } from '@api/helpers/utils/credits/generation-credit-cost.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ByokService } from '@api/services/byok/byok.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { MediaGenerationCostService } from '@api/services/media-vendor-cost/media-generation-cost.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { PopulatePatterns } from '@api/shared/utils/populate/populate.util';
import { IngredientStatus } from '@genfeedai/contracts';
import type { ImageGenerationJobData } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

type OutputDocument = Pick<
  ImageGenerationSaveDocumentsResult,
  'ingredientData' | 'metadataData'
>;

type ActiveOutputDispatch = {
  document?: OutputDocument;
  externalProvider?: ImageGenerationContext['modelProvider'];
};

const MAX_PARALLEL_IMAGE_OUTPUTS = 4;
type ContextIds = WeakMap<ImageGenerationContext, Set<string>>;

/**
 * Coordinates provider-neutral output persistence and completion behavior.
 * Provider request construction and response normalization live in the typed
 * adapters behind {@link ImageGenerationProviderRegistryService}.
 */
@Traced()
@Injectable()
export class ImageGenerationProviderDispatchService {
  private readonly acceptedOutputs: ContextIds = new WeakMap();
  private readonly batchDocuments = new WeakMap<
    ImageGenerationContext,
    OutputDocument[]
  >();

  private readonly activeDispatch =
    new AsyncLocalStorage<ActiveOutputDispatch>();

  private readonly submissionStarted: ContextIds = new WeakMap();

  /** Writes the durable marker before every provider POST; no POST if it fails. */
  private async beginSubmission(
    context: ImageGenerationContext,
    ingredientIds: readonly string[],
  ): Promise<void> {
    await this.dispatchClaims.markSubmissionStarted(context);
    const started = this.submissionStarted.get(context) ?? new Set<string>();
    for (const id of ingredientIds) started.add(id);
    this.submissionStarted.set(context, started);
  }

  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly failureEvents: ImageGenerationFailureEventsService,
    private readonly filesClientService: FilesClientService,
    private readonly generationBilling: GenerationBillingService,
    private readonly mediaGenerationCostService: MediaGenerationCostService,
    private readonly imagesService: ImagesService,
    private readonly loggerService: LoggerService,
    private readonly metadataService: MetadataService,
    private readonly providerRegistry: ImageGenerationProviderRegistryService,
    private readonly sharedService: SharedService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly receipts: ImageGenerationReceiptsService,
    private readonly dispatchClaims: ImageGenerationDispatchClaimService,
    @Optional()
    private readonly imageGenerationQueue?: ImageGenerationQueueService,
    @Optional()
    private readonly byokService?: ByokService,
  ) {}

  supports(
    model: string,
    provider?: ImageGenerationContext['modelProvider'],
  ): boolean {
    return this.providerRegistry.supports(model, provider);
  }

  generateCrunQuoted(
    user: AuthenticatedUser,
    dto: CreateImageDto,
    request: RequestWithContext,
    hasUnsupportedContext: boolean,
  ) {
    return this.providerRegistry.generateCrunQuoted(
      user,
      dto,
      request,
      hasUnsupportedContext,
    );
  }

  async dispatch(
    context: ImageGenerationContext,
  ): Promise<ImageGenerationCompletionPlan | null> {
    const quote = (context.request as unknown as DeferredCreditsRequest)
      .creditsConfig?.modelQuote;
    const routed = quote?.routedDispatch;
    if (quote && routed) {
      await applyRoutedDispatch(this.metadataService, context, quote, routed);
    }
    const byokApiKeyOverride = (
      context.request as unknown as DeferredCreditsRequest | undefined
    )?.creditsConfig?.byokApiKeyOverride;
    const provider = await this.prepareProvider(context, byokApiKeyOverride);

    if (!provider || provider.completionKind === 'none') {
      return null;
    }

    const externalProvider =
      context.routedDispatch?.provider ??
      this.providerRegistry.providerFor(context.model, context.modelProvider);

    if (quote && routed?.fallback && !byokApiKeyOverride) {
      this.bindRoutedFallback(context, provider, quote, routed);
    }

    if (externalProvider) {
      await this.metadataService.patch(
        context.metadataData.id,
        new MetadataEntity({ externalProvider }),
      );
    }

    const pollIds = [context.ingredientData.id.toString()];
    const billing = this.billingRequest(context);
    if (context.outputs > 1) {
      // Further outputs are bound as they are created, after this request has
      // returned, so the request hold must outlive the response.
      this.generationBilling.deferPoolRelease(billing);
    }
    let generationPromise: Promise<unknown>;
    try {
      try {
        await this.admitOutput(context, context.ingredientData.id);
      } catch (error: unknown) {
        // A rejected admission would otherwise leave the placeholder PROCESSING.
        await this.handleProviderFailure(
          context,
          error,
          'Image output admission',
        );
      }
      if (
        context.editing &&
        context.outputs > 1 &&
        provider.outputStrategy === 'batch'
      ) {
        const documents: ImageGenerationSaveDocumentsResult[] = [
          {
            ingredientData: context.ingredientData,
            metadataData: context.metadataData,
          },
        ];
        this.batchDocuments.set(context, documents);
        try {
          for (let index = 1; index < context.outputs; index += 1) {
            const output = await this.createAdditionalDocuments(context);
            documents.push(output);
            await this.admitOutput(context, output.ingredientData.id);
            context.pendingIngredientIds.push(
              output.ingredientData.id.toString(),
            );
          }
        } catch (error: unknown) {
          await this.failAdmittedOutputs(
            context,
            documents.map(({ ingredientData }) => ingredientData.id),
            error,
            'Image editing batch admission failed',
          );
          this.batchDocuments.delete(context);
          throw error;
        }
      }
      if (
        this.imageGenerationQueue &&
        (!context.waitForCompletion ||
          provider.completionKind === 'background-only')
      ) {
        const preallocated = this.batchDocuments.get(context);
        const jobData = serializeImageGenerationJobData(
          context,
          preallocated,
          externalProvider ?? undefined,
        );
        try {
          await this.imageGenerationQueue.enqueue(jobData);
        } catch (enqueueError: unknown) {
          const admittedIds = preallocated
            ? preallocated.map(({ ingredientData }) => ingredientData.id)
            : [context.ingredientData.id];
          await this.failAdmittedOutputs(
            context,
            admittedIds,
            enqueueError,
            'Image generation queue enqueue',
          );
          this.batchDocuments.delete(context);
          throw enqueueError;
        }
        this.batchDocuments.delete(context);
        return {
          generationPromise: Promise.resolve(),
          kind: provider.completionKind,
          ...(provider.completionKind === 'poll-multiple' ? { pollIds } : {}),
        };
      }
      generationPromise = this.execute(
        context,
        provider,
        pollIds,
        externalProvider ?? undefined,
      );
    } catch (error: unknown) {
      await this.generationBilling.releasePool(billing);
      throw error;
    }
    if (context.outputs > 1) {
      generationPromise = generationPromise.finally(() =>
        this.generationBilling.releasePool(billing),
      );
    }

    return {
      generationPromise,
      kind: provider.completionKind,
      ...(provider.completionKind === 'poll-multiple' ? { pollIds } : {}),
    };
  }

  /**
   * Executes a durably queued background image generation job inside the
   * workers runtime. Guards against duplicate provider submission and never
   * falls back to platform credits when a BYOK key is unavailable.
   */
  async executeQueuedJob(jobData: ImageGenerationJobData): Promise<void> {
    const context = hydrateImageGenerationContext(jobData);
    const billing = this.billingRequest(context);
    const preallocated = jobData.preallocatedDocuments?.map(
      ({ ingredientId, metadataId }) => ({
        ingredientData: {
          id: ingredientId,
          parentId: jobData.parentId ?? null,
          toString: () => ingredientId,
        } as ImageGenerationSavedIngredient,
        metadataData: { id: metadataId } as OutputDocument['metadataData'],
      }),
    );
    if (preallocated && preallocated.length > 0) {
      this.batchDocuments.set(context, preallocated);
    }

    try {
      const current = await this.imagesService.findOne(
        {
          id: jobData.ingredientId,
          isDeleted: false,
          organizationId: jobData.user.organizationId,
        },
        [PopulatePatterns.metadataFull],
      );
      if (
        !current ||
        current.status !== IngredientStatus.PROCESSING ||
        current.metadata?.externalId
      ) {
        this.loggerService.warn(
          'Skipping queued image generation that is no longer undispatched',
          {
            externalId: current?.metadata?.externalId ?? null,
            ingredientId: jobData.ingredientId,
            status: current?.status ?? null,
          },
        );
        return;
      }

      if (await this.dispatchClaims.isSubmissionStarted(context)) {
        // A redelivered job: the provider may already hold this request.
        this.loggerService.warn('Skipping resubmitted image', {
          ingredientId: jobData.ingredientId,
        });
        return;
      }

      const byok = await resolveQueuedByokKey(this.byokService, jobData);
      if (!byok.ok) {
        const error = new Error(byok.reason);
        const admittedIds = preallocated
          ? preallocated.map(({ ingredientData }) => ingredientData.id)
          : [context.ingredientData.id];
        await this.failAdmittedOutputs(
          context,
          admittedIds,
          error,
          'Queued BYOK image generation',
        );
        throw error;
      }

      const provider = await this.prepareProvider(context, byok.apiKeyOverride);
      if (!provider || provider.completionKind === 'none') {
        return;
      }
      const quote = jobData.billing.modelQuote;
      const routed = quote?.routedDispatch;
      if (quote && routed?.fallback && !byok.apiKeyOverride) {
        this.bindRoutedFallback(context, provider, quote, routed);
      }

      const pollIds = [context.ingredientData.id.toString()];
      await this.execute(context, provider, pollIds, jobData.externalProvider);
    } finally {
      if (context.outputs > 1) {
        await this.generationBilling.releasePool(billing);
      }
      this.batchDocuments.delete(context);
    }
  }

  private bindRoutedFallback(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
    quote: NonNullable<
      NonNullable<DeferredCreditsRequest['creditsConfig']>['modelQuote']
    >,
    routed: NonNullable<
      NonNullable<
        NonNullable<DeferredCreditsRequest['creditsConfig']>['modelQuote']
      >['routedDispatch']
    >,
  ): void {
    const fallbackOffer = routed.fallback;
    if (!fallbackOffer) return;
    installRoutedFallback(
      {
        loggerService: this.loggerService,
        metadataService: this.metadataService,
        getActiveDocument: () => this.activeDispatch.getStore()?.document,
        prepareProvider: (current) => {
          const active = this.activeDispatch.getStore();
          if (active) {
            active.externalProvider = fallbackOffer.provider;
          }
          return this.prepareProvider(current);
        },
      },
      context,
      provider,
      quote,
      routed,
      fallbackOffer,
    );
  }

  private async failAdmittedOutputs(
    context: ImageGenerationContext,
    outputIds: readonly string[],
    error: unknown,
    label: string,
  ): Promise<void> {
    await Promise.all(
      outputIds.map((id) =>
        this.handleProviderFailure(context, error, label, id).catch(
          () => undefined,
        ),
      ),
    );
  }

  private prepareProvider(
    context: ImageGenerationContext,
    apiKeyOverride?: string,
  ) {
    return prepareImageGenerationProvider(
      context,
      {
        providerRegistry: this.providerRegistry,
        metadataService: this.metadataService,
        getBatchDocuments: (current) => this.batchDocuments.get(current),
        getActiveDocument: () => this.activeDispatch.getStore()?.document,
        beginSubmission: (current, ids) => this.beginSubmission(current, ids),
        patchExternalId: (metadataId, result, current, ingredientId) =>
          this.patchExternalId(metadataId, result, current, ingredientId),
      },
      apiKeyOverride,
    );
  }

  createPlaceholderActivity(
    context: ImageGenerationContext,
    ingredientId: string,
  ): Promise<void> {
    return createImagePlaceholderActivity(
      {
        activityRecorder: this.activityRecorder,
        websocketService: this.websocketService,
      },
      context,
      ingredientId,
    );
  }

  failPlaceholderBeforeDispatch(
    context: ImageGenerationContext,
    error: unknown,
  ): Promise<never> {
    return this.handleProviderFailure(
      context,
      error,
      'Image generation placeholder linkage',
    );
  }

  private execute(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
    pollIds: string[],
    initialExternalProvider?: ImageGenerationContext['modelProvider'],
  ): Promise<unknown> {
    const path = resolveImageDispatchExecutePath({
      outputStrategy: provider.outputStrategy,
      outputs: context.outputs,
    });
    if (path === 'batch') {
      return this.activeDispatch.run(
        { externalProvider: initialExternalProvider },
        () => this.executeBatch(context, provider, pollIds),
      );
    }
    if (path === 'sequential') {
      return this.executeSequential(
        context,
        provider,
        pollIds,
        initialExternalProvider,
      );
    }
    return this.activeDispatch.run(
      { externalProvider: initialExternalProvider },
      () => this.executeSingle(context, provider),
    );
  }

  private async executeSingle(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
  ): Promise<string> {
    try {
      if (!provider.tracksSubmissionStarted)
        await this.beginSubmission(context, [context.ingredientData.id]);
      const result = await provider.generate();
      const externalId = requireExternalId(result);
      await this.patchExternalId(
        context.metadataData.id,
        result,
        context,
        context.ingredientData.id,
      );
      await this.finalizeReturnedOutput(
        context,
        context.ingredientData.id,
        context.metadataData.id,
        result,
      );
      return externalId;
    } catch (error: unknown) {
      return this.handleProviderFailure(context, error, provider.failureLabel);
    }
  }

  private async executeBatch(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
    pollIds: string[],
  ): Promise<string> {
    const documents: OutputDocument[] = [
      {
        ingredientData: context.ingredientData,
        metadataData: context.metadataData,
      },
    ];
    try {
      // Every batch output must exist and be funded before the provider accepts the batch.
      const preallocated = context.editing
        ? this.batchDocuments.get(context)
        : undefined;
      const additionalDocuments = await allocateBatchDocuments(
        context,
        preallocated,
        (current) => this.createAdditionalDocuments(current),
        (current, id) => this.admitOutput(current, id),
        (output) => documents.push(output),
      );
      this.batchDocuments.set(context, documents);
      if (!provider.tracksSubmissionStarted)
        await this.beginSubmission(
          context,
          documents.map(({ ingredientData }) => ingredientData.id),
        );
      const result = await provider.generate();
      const generationId = requireExternalId(result);
      for (const { ingredientData } of documents)
        this.markAccepted(context, ingredientData.id);
      await Promise.all(
        documents.map(({ ingredientData, metadataData }, index) =>
          this.patchExternalId(
            metadataData.id,
            {
              kind: 'external-id',
              externalId: `${generationId}_${index}`,
              ...(result.kind === 'external-id' && result.promptId
                ? { promptId: result.promptId }
                : {}),
            },
            context,
            ingredientData.id,
          ),
        ),
      );
      await Promise.all(
        documents.map(({ ingredientData, metadataData }, index) =>
          result.kind === 'external-id' &&
          result.outputUrls &&
          index >= result.outputUrls.length
            ? this.markUnproducedBatchOutput(context, ingredientData.id)
            : this.finalizeReturnedOutput(
                context,
                ingredientData.id,
                metadataData.id,
                result,
                index,
              ),
        ),
      );
      await Promise.all(
        additionalDocuments.map(({ ingredientData }) =>
          this.createPlaceholderActivity(context, ingredientData.id),
        ),
      );
      additionalDocuments.forEach(({ ingredientData }) => {
        pollIds.push(ingredientData.id.toString());
      });

      this.loggerService.log(
        'Created multiple placeholders for batch-capable model multi-output',
        {
          generationId,
          isBatchSupported: true,
          model: context.model,
          outputs: context.outputs,
        },
      );
      return generationId;
    } catch (error: unknown) {
      const outputIds =
        documents.length > 0
          ? documents.map(({ ingredientData }) => ingredientData.id)
          : [context.ingredientData.id];
      await this.failAdmittedOutputs(
        context,
        outputIds,
        error,
        provider.failureLabel,
      );
      throw error;
    } finally {
      this.batchDocuments.delete(context);
    }
  }

  private async markUnproducedBatchOutput(
    context: ImageGenerationContext,
    ingredientId: string,
  ): Promise<void> {
    if (
      await this.claimOutputDisposition(context, ingredientId, () =>
        failUnproducedBatchOutput(this.imagesService, context, ingredientId),
      )
    )
      await releaseImageOutput(this.completionServices, context, ingredientId);
  }

  private async executeSequential(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
    pollIds: string[],
    initialExternalProvider?: ImageGenerationContext['modelProvider'],
  ): Promise<string> {
    let primaryId: string;
    try {
      primaryId = await this.activeDispatch.run(
        { externalProvider: initialExternalProvider },
        async () => {
          if (!provider.tracksSubmissionStarted)
            await this.beginSubmission(context, [context.ingredientData.id]);
          const primaryResult = await provider.generate();
          const externalId = requireExternalId(primaryResult);
          await this.patchExternalId(
            context.metadataData.id,
            primaryResult,
            context,
            context.ingredientData.id,
          );
          await this.finalizeReturnedOutput(
            context,
            context.ingredientData.id,
            context.metadataData.id,
            primaryResult,
          );
          return externalId;
        },
      );
    } catch (error: unknown) {
      return this.handleProviderFailure(context, error, provider.failureLabel);
    }

    const remainingCount = context.outputs - 1;
    const trackInResponse = shouldTrackSequentialOutputInResponse(
      provider.trackAdditionalOutputsInResponse,
    );
    for (
      let start = 0;
      start < remainingCount;
      start += MAX_PARALLEL_IMAGE_OUTPUTS
    ) {
      const batchSize = Math.min(
        MAX_PARALLEL_IMAGE_OUTPUTS,
        remainingCount - start,
      );
      const settled = await Promise.allSettled(
        Array.from({ length: batchSize }, () =>
          this.createSequentialOutput(
            context,
            provider,
            initialExternalProvider,
          ),
        ),
      );
      let firstError: unknown;
      let hasError = false;
      for (const outcome of settled) {
        if (outcome.status === 'fulfilled') {
          if (trackInResponse) {
            context.pendingIngredientIds.push(outcome.value);
          } else {
            pollIds.push(outcome.value);
          }
        } else if (!hasError) {
          hasError = true;
          firstError = outcome.reason;
        }
      }
      if (hasError) {
        throw firstError;
      }
    }

    if (context.outputs > 1 && !provider.trackAdditionalOutputsInResponse) {
      this.loggerService.log(
        'Created multiple API calls for non-batch model multi-output',
        {
          isBatchSupported: false,
          model: context.model,
          outputs: context.outputs,
        },
      );
    }
    return primaryId;
  }

  private async createSequentialOutput(
    context: ImageGenerationContext,
    provider: PreparedImageGenerationProvider,
    initialExternalProvider?: ImageGenerationContext['modelProvider'],
  ): Promise<string> {
    let ingredientId: ImageGenerationSavedIngredient['id'] | null = null;
    try {
      const documents = await this.createAdditionalDocuments(context);
      ingredientId = documents.ingredientData.id;
      await this.admitOutput(context, ingredientId);
      await this.activeDispatch.run(
        { document: documents, externalProvider: initialExternalProvider },
        async () => {
          if (!provider.tracksSubmissionStarted)
            await this.beginSubmission(context, [documents.ingredientData.id]);
          const result = await provider.generate();
          await Promise.all([
            this.patchExternalId(
              documents.metadataData.id,
              result,
              context,
              documents.ingredientData.id,
            ),
            this.imagesService.patch(documents.ingredientData.id, {
              promptId: context.promptData.id,
            }),
          ]);
          await this.finalizeReturnedOutput(
            context,
            documents.ingredientData.id,
            documents.metadataData.id,
            result,
          );

          try {
            await this.createPlaceholderActivity(
              context,
              documents.ingredientData.id,
            );
          } catch (activityError: unknown) {
            if (
              shouldFailAdditionalActivity(provider.additionalActivityFailure)
            ) {
              throw activityError;
            }
            this.loggerService.error(
              'Failed to publish placeholder activity for additional output',
              { error: activityError },
            );
          }
        },
      );

      return documents.ingredientData.id.toString();
    } catch (error: unknown) {
      if (ingredientId) {
        return this.handleProviderFailure(
          context,
          error,
          provider.additionalFailureLabel,
          ingredientId,
        );
      }
      this.loggerService.error(
        `${provider.additionalPlaceholderFailureLabel} additional output failed before its placeholder was created`,
        error,
      );
      throw error;
    }
  }

  private createAdditionalDocuments(
    context: ImageGenerationContext,
  ): Promise<ImageGenerationSaveDocumentsResult> {
    return this.sharedService.createMediaDocuments(
      context.user,
      buildAdditionalImageDocumentParams(context),
    );
  }

  private markAccepted(
    context: ImageGenerationContext,
    ingredientId: string,
  ): void {
    const ids = this.acceptedOutputs.get(context) ?? new Set<string>();
    ids.add(ingredientId.toString());
    this.acceptedOutputs.set(context, ids);
  }

  private async patchExternalId(
    metadataId: string,
    result: ImageGenerationProviderResult,
    context: ImageGenerationContext,
    ingredientId: string,
  ): Promise<void> {
    const externalId = requireExternalId(result);
    const externalProvider =
      this.activeDispatch.getStore()?.externalProvider ??
      context.routedDispatch?.provider ??
      this.providerRegistry.providerFor(context.model, context.modelProvider) ??
      undefined;
    this.markAccepted(context, ingredientId);
    this.receipts.accepted(context, ingredientId, externalId, externalProvider);
    try {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({
          externalId,
          externalProvider,
          ...(result.kind === 'external-id' && result.promptId
            ? { promptId: result.promptId }
            : {}),
        }),
      );
    } catch (error: unknown) {
      this.loggerService.error(
        'Accepted image metadata persistence failed',
        error,
        { ingredientId },
      );
      try {
        await this.generationBilling.rememberAcceptedOutput({
          ingredientId: ingredientId.toString(),
          externalId,
          organizationId: context.user.organizationId,
          userId: context.user.userId,
        });
      } catch (recoveryError: unknown) {
        this.loggerService.error(
          'Accepted image attachment recovery failed; retain its funding',
          recoveryError,
          { ingredientId, externalId },
        );
      }
    }
  }

  private finalizeReturnedOutput(
    context: ImageGenerationContext,
    ingredientId: ImageGenerationSavedIngredient['id'],
    metadataId: string,
    result: ImageGenerationProviderResult,
    outputIndex = 0,
  ): Promise<void> {
    return finalizeReturnedImageOutput(
      {
        claimOutputDisposition: (current, id, disposition) =>
          this.claimOutputDisposition(current, id, disposition),
        completionServices: this.completionServices,
        filesClientService: this.filesClientService,
        imagesService: this.imagesService,
        metadataService: this.metadataService,
        websocketService: this.websocketService,
      },
      {
        authorizedOutputs: this.batchDocuments.get(context)?.length ?? 1,
        context,
        ingredientId,
        metadataId,
        outputIndex,
        result,
      },
    );
  }

  private handleProviderFailure(
    context: ImageGenerationContext,
    error: unknown,
    label: string,
    ingredientId: ImageGenerationSavedIngredient['id'] = context.ingredientData
      .id,
  ): Promise<never> {
    const shouldRetainFunding = Boolean(
      (this.billingRequest(context).creditsConfig?.modelQuote &&
        this.submissionStarted.get(context)?.has(ingredientId.toString())) ||
        this.acceptedOutputs.get(context)?.has(ingredientId.toString()),
    );
    return handleImageProviderFailure(
      {
        claimOutputDisposition: (current, id, disposition) =>
          this.claimOutputDisposition(current, id, disposition),
        completionServices: this.completionServices,
        failedGenerationService: this.failureEvents.failedGeneration,
        generationEventWebhookService: this.failureEvents.webhook,
        loggerService: this.loggerService,
        onSubmissionUncertain: () =>
          this.dispatchClaims.markUncertain(context, ingredientId.toString()),
        onFailureConfirmed: () =>
          this.dispatchClaims.releaseIfUnfenced(
            context,
            this.acceptedOutputs.get(context),
          ),
      },
      {
        context,
        error,
        ingredientId,
        label,
        shouldRetainFunding,
      },
    );
  }

  /** Retry only the cron's projection; cancellation and confirmed failures keep ownership. */
  private async claimOutputDisposition(
    context: ImageGenerationContext,
    ingredientId: string,
    disposition: ImageOutputDisposition | (() => Promise<boolean>),
  ): Promise<boolean> {
    const organizationId = context.user.organizationId;
    const claim =
      typeof disposition === 'function'
        ? disposition
        : () =>
            transitionIngredientStatus(this.imagesService, {
              data: disposition.data,
              from: IngredientStatus.PROCESSING,
              id: ingredientId,
              organizationId,
              to: disposition.to,
            });
    if (await claim()) return true;
    const reopened = await transitionIngredientStatus(this.imagesService, {
      data: { generationError: null },
      from: IngredientStatus.FAILED,
      id: ingredientId,
      match: { generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR },
      organizationId,
      to: IngredientStatus.PROCESSING,
    });
    return reopened && (await claim());
  }

  private billingRequest(
    context: ImageGenerationContext,
  ): GenerationBillingRequest {
    return context.request as unknown as GenerationBillingRequest;
  }

  /** Opens the output's receipt and binds an even share of the reservation. */
  private async admitOutput(
    context: ImageGenerationContext,
    ingredientId: ImageGenerationSavedIngredient['id'],
  ): Promise<void> {
    await this.dispatchClaims.bindOutput(context, ingredientId.toString());
    this.receipts.open(context, ingredientId);
    const request = this.billingRequest(context);
    const amount = request.creditsConfig?.amount;
    if (amount === undefined) {
      return;
    }
    await this.generationBilling.bindOutput(request, {
      credits: amount / Math.max(context.outputs, 1),
      ingredientId: ingredientId.toString(),
    });
  }

  private get completionServices() {
    return {
      generationBilling: this.generationBilling,
      loggerService: this.loggerService,
      mediaGenerationCostService: this.mediaGenerationCostService,
      generationEventWebhookService: this.failureEvents.webhook,
    };
  }
}
