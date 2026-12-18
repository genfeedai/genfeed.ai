import { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { isReplicateQuotaError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import {
  IMAGE_GENERATION_QUEUE,
  type ImageGenerationJobData,
} from '@genfeedai/contracts/queue';
import { withLongJobWorkerOptions } from '@libs/jobs/bullmq-worker-lock.options';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

function isValidImageGenerationJobData(
  value: unknown,
): value is ImageGenerationJobData {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<ImageGenerationJobData>;
  return (
    typeof candidate.ingredientId === 'string' &&
    candidate.ingredientId.length > 0 &&
    typeof candidate.metadataId === 'string' &&
    candidate.metadataId.length > 0 &&
    typeof candidate.model === 'string' &&
    candidate.model.length > 0 &&
    typeof candidate.user?.organizationId === 'string' &&
    candidate.user.organizationId.length > 0
  );
}

/**
 * Executes durable background image generation and polling jobs (up to 600s
 * for multi-stage providers) with long-job BullMQ lock renewal options.
 */
@Processor(IMAGE_GENERATION_QUEUE, withLongJobWorkerOptions({ concurrency: 5 }))
export class ImageGenerationProcessor extends WorkerHost {
  constructor(
    private readonly dispatchService: ImageGenerationProviderDispatchService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async process(job: Job<ImageGenerationJobData>): Promise<void> {
    if (!isValidImageGenerationJobData(job.data)) {
      this.logger.warn(
        `Ignored malformed image generation job ${job.id ?? 'unknown'}`,
      );
      return;
    }

    try {
      await this.dispatchService.executeQueuedJob(job.data);
    } catch (error: unknown) {
      if (isReplicateQuotaError(error)) {
        // The dispatch service already marked the ingredient FAILED, released
        // the credit hold, notified the user, and logged the throttled
        // providerBalance alert. Swallowing here avoids unhandled BullMQ
        // retries and duplicate Sentry alerts.
        this.logger.warn(
          `Image generation job ${job.id ?? 'unknown'} halted due to Replicate quota/throttle`,
          {
            circuitBroken: error.circuitBroken,
            ingredientId: job.data.ingredientId,
            reason: error.reason,
            statusCode: error.statusCode,
          },
        );
        return;
      }
      throw error;
    }
  }
}
