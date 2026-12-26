import { ModelRegistrationService } from '@api/collections/models/services/model-registration.service';
import type { TrainingDocument } from '@api/collections/trainings/schemas/training.schema';
import { TrainingsService } from '@api/collections/trainings/services/trainings.service';
import { ReplicateGenerationWebhookHandler } from '@api/endpoints/webhooks/replicate/handlers/replicate-generation-webhook.handler';
import { ReplicateWebhookVerificationService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.verification.service';
import { withPredictionReceipt } from '@api/helpers/utils/credits/replicate-usage.util';
import { ReplicateStatus } from '@api/services/integrations/replicate/helpers/replicate.enum';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { IngredientStatus, TrainingStatus } from '@genfeedai/contracts';
import type { ReplicateWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';

/**
 * Executes authenticated Replicate webhook finalization (verification against
 * Replicate's own API, database updates, S3 re-upload, and notifications) from
 * the durable BullMQ worker queue.
 */
@Traced()
@Injectable()
export class ReplicateWebhookProcessorService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly loggerService: LoggerService,
    private readonly trainingsService: TrainingsService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly modelRegistrationService: ModelRegistrationService,
    private readonly generationWebhookHandler: ReplicateGenerationWebhookHandler,
    private readonly verificationService: ReplicateWebhookVerificationService,
  ) {}

  async processWebhook(
    signedPayload: ReplicateWebhookPayload,
    workflowContinuationId?: string,
  ): Promise<void> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;

    try {
      // A valid signature is not proof of origin here: Replicate's signing key
      // is account-scoped and cannot be rotated, so status and output are
      // re-derived from Replicate's own record before anything acts on them.
      const existingTraining = await this.trainingsService.findOne({
        externalId: signedPayload.id,
      });
      const payload = await this.verificationService.resolveTrustedPayload(
        signedPayload,
        existingTraining ? 'training' : 'prediction',
      );

      if (!payload) {
        await this.verificationService.deferUntrustedDelivery(signedPayload);
        return;
      }

      if (existingTraining) {
        await this.handleTrainingWebhook(existingTraining, payload);
      } else if (
        (payload.status === (ReplicateStatus.COMPLETED as string) ||
          payload.status === (ReplicateStatus.SUCCEEDED as string)) &&
        payload.model
      ) {
        await withPredictionReceipt(payload.predictionUsage, () =>
          this.generationWebhookHandler.handleCompleted(
            payload,
            workflowContinuationId,
          ),
        );
      } else if (
        payload.status === (ReplicateStatus.FAILED as string) ||
        payload.status === (ReplicateStatus.ERROR as string) ||
        payload.status === (ReplicateStatus.CANCELED as string) ||
        payload.status === 'aborted'
      ) {
        await this.generationWebhookHandler.handleFailed(
          payload,
          workflowContinuationId,
        );
      }
    } catch (error: unknown) {
      this.loggerService.error(`${url} failed`, error);
      // Propagate transient failures so BullMQ retries the job with backoff.
      throw error;
    }
  }

  private async handleTrainingWebhook(
    existingTraining: TrainingDocument,
    payload: ReplicateWebhookPayload,
  ): Promise<void> {
    const training = existingTraining;

    if (!training) {
      this.loggerService.warn(`Training not found for webhook`, {
        externalId: payload.id,
      });
      return;
    }

    if (
      payload.status === (ReplicateStatus.COMPLETED as string) ||
      payload.status === (ReplicateStatus.SUCCEEDED as string)
    ) {
      await this.handleTrainingCompleted(training, payload);
    } else if (
      payload.status === (ReplicateStatus.FAILED as string) ||
      payload.status === (ReplicateStatus.ERROR as string)
    ) {
      await this.handleTrainingFailed(training, payload);
    }
  }

  private async handleTrainingCompleted(
    training: TrainingDocument,
    payload: ReplicateWebhookPayload,
  ): Promise<void> {
    const trainedModelVersion =
      (payload?.output as Record<string, string>)?.version || payload?.version;
    const trainingConfig =
      training.config &&
      typeof training.config === 'object' &&
      !Array.isArray(training.config)
        ? (training.config as Record<string, unknown>)
        : {};

    const updatedTraining = await this.trainingsService.patch(training.id, {
      config: {
        ...trainingConfig,
        model: trainedModelVersion,
        status: TrainingStatus.COMPLETED,
        trainedModelVersion,
      },
      stage: 'READY',
    });

    await this.websocketService.publishTrainingStatus(
      String(training.id),
      IngredientStatus.GENERATED,
      training.userId,
      {
        externalId: payload.id,
        model: trainedModelVersion,
        status: TrainingStatus.COMPLETED,
        training: updatedTraining,
      },
    );

    try {
      if (updatedTraining) {
        await this.modelRegistrationService.createFromTraining(updatedTraining);
      }
    } catch (err: unknown) {
      // Non-fatal: reconciliation job will retry
      this.loggerService.error(
        `Failed to register model from training ${training.id}: ${(err as Error).message}`,
      );
    }

    this.loggerService.log(`Training completed successfully`, {
      externalId: payload.id,
      model: trainedModelVersion,
    });
  }

  private async handleTrainingFailed(
    training: TrainingDocument,
    payload: ReplicateWebhookPayload,
  ): Promise<void> {
    const trainingConfig =
      training.config &&
      typeof training.config === 'object' &&
      !Array.isArray(training.config)
        ? (training.config as Record<string, unknown>)
        : {};
    await this.trainingsService.patch(training.id, {
      config: {
        ...trainingConfig,
        error: payload.error || 'Training failed',
        status: TrainingStatus.FAILED,
      },
      stage: 'FAILED',
    });

    await this.websocketService.publishTrainingStatus(
      String(training.id),
      IngredientStatus.FAILED,
      training.userId,
      {
        error: payload.error || 'Training failed',
        externalId: payload.id,
        status: TrainingStatus.FAILED,
      },
    );

    try {
      const inputImages = (payload?.input as Record<string, string>)
        ?.input_images as string | undefined;

      const hasDoubleScheme =
        typeof inputImages === 'string' &&
        inputImages.startsWith('https://https://');

      this.loggerService.error(`Training failed`, {
        error: payload.error,
        externalId: payload.id,
        hint: hasDoubleScheme
          ? 'Detected malformed input_images URL (double https). Consider retry with corrected URL.'
          : undefined,
        inputImages,
      });
    } catch (error: unknown) {
      this.loggerService.warn(`Training not found for webhook`, {
        error,
        externalId: payload.id,
      });
    }
  }
}
