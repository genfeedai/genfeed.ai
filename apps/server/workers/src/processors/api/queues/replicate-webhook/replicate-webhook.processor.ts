import { ReplicateWebhookProcessorService } from '@api/endpoints/webhooks/replicate/webhooks.replicate.processor.service';
import {
  REPLICATE_WEBHOOK_QUEUE,
  type ReplicateWebhookJobData,
} from '@genfeedai/contracts/queue';
import type { ReplicateWebhookPayload } from '@libs/interfaces/webhook-payload.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';

function isSignedWebhookPayload(
  value: unknown,
): value is ReplicateWebhookPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string' &&
    (value as { id: string }).id.length > 0
  );
}

/**
 * Consumes authenticated Replicate webhook finalization jobs off the durable
 * BullMQ queue so deploys and restarts cannot drop signed provider callbacks.
 */
@Processor(REPLICATE_WEBHOOK_QUEUE, { concurrency: 10 })
export class ReplicateWebhookProcessor extends WorkerHost {
  constructor(
    private readonly processorService: ReplicateWebhookProcessorService,
    private readonly logger: LoggerService,
  ) {
    super();
  }

  async process(job: Job<ReplicateWebhookJobData>): Promise<void> {
    const signedPayload = job.data?.signedPayload;
    if (!isSignedWebhookPayload(signedPayload)) {
      this.logger.warn(
        `Ignored malformed Replicate webhook job ${job.id ?? 'unknown'}`,
      );
      return;
    }

    await this.processorService.processWebhook(
      signedPayload,
      job.data.workflowContinuationId,
    );
  }
}
