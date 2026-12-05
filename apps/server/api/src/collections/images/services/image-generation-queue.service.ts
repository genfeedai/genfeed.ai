import { buildImageGenerationJobId } from '@api/collections/images/services/image-generation-job.util';
import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  IMAGE_GENERATION_QUEUE,
  type ImageGenerationJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { JobsOptions, Queue } from 'bullmq';

/**
 * Paid provider submissions must never auto-retry blindly on BullMQ failure;
 * each job runs at most once (`attempts: 1`) with bounded retention.
 */
export const IMAGE_GENERATION_JOB_OPTIONS: JobsOptions = {
  attempts: 1,
  removeOnComplete: { age: 86_400, count: 1000 },
  removeOnFail: { age: 604_800, count: 2000 },
};

@Traced()
@Injectable()
export class ImageGenerationQueueService {
  private readonly logContext = ImageGenerationQueueService.name;

  constructor(
    @InjectQueue(IMAGE_GENERATION_QUEUE)
    private readonly queue: Queue<ImageGenerationJobData>,
    private readonly logger: LoggerService,
  ) {}

  async enqueue(
    data: ImageGenerationJobData,
  ): Promise<{ deduplicated: boolean; jobId: string }> {
    const jobId = buildImageGenerationJobId(data.ingredientId);
    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext}: image generation already queued`, {
        ingredientId: data.ingredientId,
        jobId,
        state: reservation.state,
      });
      return { deduplicated: true, jobId };
    }

    const job = await this.queue.add('execute-image-generation', data, {
      ...IMAGE_GENERATION_JOB_OPTIONS,
      jobId,
    });

    this.logger.log(`${this.logContext}: enqueued image generation`, {
      ingredientId: data.ingredientId,
      jobId: job.id ?? jobId,
      model: data.model,
      outputs: data.outputs,
    });

    return { deduplicated: false, jobId: job.id ?? jobId };
  }
}
