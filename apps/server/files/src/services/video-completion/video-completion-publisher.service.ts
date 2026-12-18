import {
  isFinalAttempt,
  type VideoCompletionResult,
} from '@files/processors/video-processor.util';
import type { VideoJobData } from '@files/shared/interfaces/job.interface';
import { VIDEO_COMPLETION_QUEUE } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Job, JobsOptions, Queue } from 'bullmq';

/** The terminal state of one files-service video job, read by the worker that settles the ingredient. */
export interface VideoCompletionQueueEvent {
  editorRender?: unknown;
  error?: string;
  ingredientId: string;
  organizationId: string;
  result?: unknown;
  status: 'completed' | 'failed';
  terminalAttempt?: number;
  terminalReason?: string;
  timestamp: string;
  userId?: string;
}

/**
 * A completed event is the only record that a job finished: the consumer takes
 * it, however many times and however long after the files service wrote it.
 * Five attempts over about a minute outlast a worker task rolling at a deploy.
 */
export const VIDEO_COMPLETION_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { delay: 2000, type: 'exponential' },
  removeOnComplete: { age: 60 * 60 },
  removeOnFail: { age: 7 * 24 * 60 * 60 },
};

@Injectable()
export class VideoCompletionPublisherService {
  constructor(
    @InjectQueue(VIDEO_COMPLETION_QUEUE)
    private readonly queue: Queue<VideoCompletionQueueEvent>,
    private readonly logger: LoggerService,
  ) {}

  /** Rejects when the event was not stored, so the caller can fail its own job and run again. */
  async publish(event: VideoCompletionQueueEvent): Promise<void> {
    await this.queue.add(
      VIDEO_COMPLETION_QUEUE,
      event,
      VIDEO_COMPLETION_JOB_OPTIONS,
    );
  }

  /** Queues the completed event of a job whose output is already in S3. */
  async publishProcessed(
    { ingredientId, organizationId, userId }: VideoJobData,
    output: { outputPath: string; s3Key: string; url: string },
  ): Promise<void> {
    await this.publishOutcome(
      ingredientId,
      userId,
      organizationId,
      'completed',
      { ingredientId, ...output },
    );
  }

  /** Reports the failure only when no retry is left; an earlier attempt may still succeed. */
  async publishFinalFailure(
    job: Job<VideoJobData>,
    message: string,
  ): Promise<void> {
    if (!isFinalAttempt(job)) {
      return;
    }
    const { ingredientId, organizationId, userId } = job.data;
    await this.publishOutcome(
      ingredientId,
      userId,
      organizationId,
      'failed',
      null,
      message,
    );
  }

  async publishOutcome(
    ingredientId: string,
    userId: string,
    organizationId: string,
    status: 'completed' | 'failed',
    result?: VideoCompletionResult | null,
    error?: string,
  ): Promise<void> {
    try {
      await this.publish({
        error,
        ingredientId,
        organizationId,
        result,
        status,
        timestamp: new Date().toISOString(),
        userId,
      });
      this.logger.log(`Queued video completion event for ${ingredientId}`);
    } catch (publishError: unknown) {
      // A finished job whose event was not stored must fail and run again: the
      // event is the only record that it finished. A failure report is made
      // from a job already failing, so it only logs.
      if (status === 'completed') {
        throw publishError;
      }
      this.logger.error(
        `Failed to queue video completion event: ${publishError}`,
      );
    }
  }
}
