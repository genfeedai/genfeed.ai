import type { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import type {
  ImageGenerationContext,
  ImageGenerationProviderResult,
  ImageGenerationSavedIngredient,
  ImageOutputDisposition,
} from '@api/collections/images/services/image-generation.types';
import {
  completeImageGeneration,
  releaseImageOutput,
} from '@api/collections/images/services/image-generation-completion.util';
import {
  isProcessingIngredient,
  missingOutputUrlMessage,
  optionalUploadString,
  shouldFinalizeExternalOutput,
} from '@api/collections/images/services/image-generation-output.util';
import type { ImagesService } from '@api/collections/images/services/images.service';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { isGenerationCancelledError } from '@api/collections/ingredients/errors/generation-cancelled.error';
import { ProviderGenerationFailedError } from '@api/collections/ingredients/errors/provider-generation-failed.error';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { isReplicateSubmissionRejected } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { MediaGenerationCostService } from '@api/services/media-vendor-cost/media-generation-cost.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { GenerationEventWebhookService } from '@api/services/webhook-client/generation-event-webhook.service';
import type { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  FileInputType,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';

export interface ImageOutputFinalizationDependencies {
  claimOutputDisposition: (
    context: ImageGenerationContext,
    ingredientId: string,
    disposition: ImageOutputDisposition | (() => Promise<boolean>),
  ) => Promise<boolean>;
  completionServices: {
    generationBilling: GenerationBillingService;
    generationEventWebhookService: GenerationEventWebhookService;
    loggerService: LoggerService;
    mediaGenerationCostService: MediaGenerationCostService;
  };
  filesClientService: FilesClientService;
  imagesService: ImagesService;
  metadataService: MetadataService;
  websocketService: NotificationsPublisherService;
}

export const createImagePlaceholderActivity = traced(
  'createImagePlaceholderActivity',
  async (
    dependencies: {
      activityRecorder: ActivityRecorderService;
      websocketService: NotificationsPublisherService;
    },
    context: ImageGenerationContext,
    ingredientId: string,
  ): Promise<void> => {
    const activity = await dependencies.activityRecorder.record({
      brandId: context.brand.id,
      entityId: ingredientId,
      entityModel: ActivityEntityModel.INGREDIENT,
      key: ActivityKey.IMAGE_PROCESSING,
      organizationId: context.user.organizationId,
      source: ActivitySource.IMAGE_GENERATION,
      userId: context.user.userId,
      value: JSON.stringify({
        ingredientId: ingredientId.toString(),
        model: context.model,
        type: 'generation',
      }),
    });

    await dependencies.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id.toString(),
      label: 'Image Generation',
      progress: 0,
      room: getUserRoomName(context.user.id),
      status: 'processing',
      taskId: ingredientId.toString(),
      userId: context.user.id,
    });
  },
);

export const finalizeReturnedImageOutput = traced(
  'finalizeReturnedImageOutput',
  async (
    dependencies: ImageOutputFinalizationDependencies,
    params: {
      authorizedOutputs: number;
      context: ImageGenerationContext;
      ingredientId: ImageGenerationSavedIngredient['id'];
      metadataId: string;
      outputIndex: number;
      result: ImageGenerationProviderResult;
    },
  ): Promise<void> => {
    const {
      authorizedOutputs,
      context,
      ingredientId,
      metadataId,
      outputIndex,
      result,
    } = params;
    if (!shouldFinalizeExternalOutput(result)) {
      return;
    }

    if ((result.outputUrls?.length ?? 0) > authorizedOutputs) {
      await dependencies.metadataService.patch(
        metadataId,
        new MetadataEntity({
          result: JSON.stringify(result.outputUrls),
          error:
            'Provider returned more outputs than the funded dispatch manifest; recovery is required',
        }),
      );
      throw new Error(
        'Provider output cardinality exceeds the funded dispatch manifest',
      );
    }
    const current = await dependencies.imagesService.findOne({
      id: ingredientId,
      organizationId: context.user.organizationId,
      isDeleted: false,
    });
    if (
      !isProcessingIngredient(current) &&
      !(
        current?.status === IngredientStatus.FAILED &&
        current.generationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR
      )
    )
      return;

    const outputUrl = result.outputUrls?.[outputIndex];
    if (!outputUrl) {
      throw new Error(missingOutputUrlMessage(outputIndex));
    }

    const id = ingredientId.toString();
    const uploadMeta = await dependencies.filesClientService.uploadToS3(
      id,
      'images',
      {
        type: FileInputType.URL,
        url: outputUrl,
      },
    );

    await dependencies.metadataService.patch(
      metadataId,
      new MetadataEntity({
        height: uploadMeta.height,
        result: outputUrl,
        size: uploadMeta.size,
        width: uploadMeta.width,
      }),
    );
    const claimed = await dependencies.claimOutputDisposition(
      context,
      ingredientId,
      {
        data: {
          promptId: context.promptData.id,
          s3Key: optionalUploadString(uploadMeta.s3Key),
          thumbnailKey: optionalUploadString(uploadMeta.thumbnailKey),
        },
        to: IngredientStatus.GENERATED,
      },
    );
    if (!claimed) return;
    await dependencies.websocketService.publishVideoComplete(
      WebSocketPaths.image(ingredientId),
      { id, ingredientId: id, status: 'completed' },
      context.user.id,
      getUserRoomName(context.user.id),
    );

    await completeImageGeneration(
      dependencies.completionServices,
      context,
      ingredientId,
      {
        mimeType: null,
        storageKey: optionalUploadString(uploadMeta.s3Key) ?? null,
        url: optionalUploadString(uploadMeta.publicUrl) ?? outputUrl,
      },
      { height: uploadMeta.height, width: uploadMeta.width },
    );
  },
);

export const handleImageProviderFailure = traced(
  'handleImageProviderFailure',
  async (
    dependencies: {
      claimOutputDisposition: ImageOutputFinalizationDependencies['claimOutputDisposition'];
      completionServices: ImageOutputFinalizationDependencies['completionServices'];
      failedGenerationService: FailedGenerationService;
      generationEventWebhookService: GenerationEventWebhookService;
      loggerService: LoggerService;
      /** The output's provider outcome is unknown: its request must stay fenced. */
      onSubmissionUncertain?: () => void;
      /** The output is confirmed failed: its request may be retried once none is fenced. */
      onFailureConfirmed?: () => Promise<void>;
    },
    params: {
      context: ImageGenerationContext;
      error: unknown;
      ingredientId: ImageGenerationSavedIngredient['id'];
      label: string;
      shouldRetainFunding: boolean;
    },
  ): Promise<never> => {
    const { context, error, ingredientId, label, shouldRetainFunding } = params;
    if (isGenerationCancelledError(error)) {
      throw error;
    }

    if (
      shouldRetainFunding &&
      !(error instanceof ProviderGenerationFailedError) &&
      !(error instanceof FalOutOfCreditError) &&
      !isReplicateSubmissionRejected(error)
    ) {
      dependencies.loggerService.error(
        'Accepted image postdispatch work failed; retain its funding',
        error,
        { ingredientId },
      );
      dependencies.onSubmissionUncertain?.();
      throw error;
    }
    const providerMessage = getErrorMessage(error);
    const errorMessage =
      providerMessage === INGREDIENT_PROCESSING_TIMEOUT_ERROR
        ? 'Generation failed'
        : providerMessage;
    const claimed = await dependencies.claimOutputDisposition(
      context,
      ingredientId,
      {
        data: {
          generationError: errorMessage,
          isGenerationFailureConfirmed: true,
        },
        to: IngredientStatus.FAILED,
      },
    );
    if (!claimed) throw error;
    dependencies.loggerService.error(`${label} failed`, error);
    await dependencies.onFailureConfirmed?.();
    await releaseImageOutput(
      dependencies.completionServices,
      context,
      ingredientId,
    );
    await dependencies.failedGenerationService.notifyFailedImageGeneration(
      ingredientId,
      WebSocketPaths.image(ingredientId),
      context.user,
      getUserRoomName(context.user.id),
      errorMessage,
    );

    await dependencies.generationEventWebhookService.emitGenerationFailed({
      brandId: context.brand.id?.toString() ?? null,
      errorMessage,
      generationId: ingredientId.toString(),
      kind: 'image',
      model: context.model,
      organizationId: context.user.organizationId,
    });

    throw error;
  },
);
