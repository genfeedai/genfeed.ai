import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  getProgressivePollDelayMs,
  VOYAGER_POLL_QUEUE,
  type VoyagerPollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';

/**
 * Schedules the durable poll of an accepted Voyager video job. The job id is
 * fixed per ingredient and attempt, so scheduling the same attempt twice (a
 * retried submission that returned the same job) adds one job.
 */
@Traced()
@Injectable()
export class VoyagerPollQueueService {
  private readonly logContext = VoyagerPollQueueService.name;

  constructor(
    @InjectQueue(VOYAGER_POLL_QUEUE)
    @Optional()
    private readonly queue: Queue<VoyagerPollJobData>,
    private readonly logger: LoggerService,
  ) {}

  async schedule(
    data: Omit<VoyagerPollJobData, 'attempt'> & { attempt?: number },
  ): Promise<string | undefined> {
    if (!this.queue) {
      this.logger.warn(
        `${this.logContext}: queue not available, skipping schedule`,
      );
      return undefined;
    }

    const attempt = data.attempt ?? 1;
    const delayMs = getProgressivePollDelayMs(attempt);
    const jobId = `voyager-poll-${data.ingredientId}-${attempt}`;
    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext}: poll attempt already queued`, {
        ingredientId: data.ingredientId,
        jobId,
        state: reservation.state,
      });
      return jobId;
    }
    const job = await this.queue.add(
      'poll-voyager-video',
      { ...data, attempt },
      {
        attempts: 2,
        backoff: { delay: 5_000, type: 'exponential' },
        delay: delayMs,
        jobId,
        removeOnComplete: 100,
        removeOnFail: 50,
      },
    );

    this.logger.log(`${this.logContext}: scheduled poll attempt ${attempt}`, {
      delayMs,
      ingredientId: data.ingredientId,
      jobId: job.id,
    });
    return job.id ?? undefined;
  }
}
