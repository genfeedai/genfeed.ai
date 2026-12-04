import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  getProgressivePollDelayMs,
  REPLICATE_POLL_QUEUE,
  type ReplicatePollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional } from '@nestjs/common';
import type { Queue } from 'bullmq';

@Traced()
@Injectable()
export class ReplicatePollQueueService {
  private readonly logContext = ReplicatePollQueueService.name;

  constructor(
    @InjectQueue(REPLICATE_POLL_QUEUE)
    @Optional()
    private readonly queue: Queue<ReplicatePollJobData>,
    private readonly logger: LoggerService,
  ) {}

  async schedule(
    data: Omit<ReplicatePollJobData, 'attempt'> & { attempt?: number },
    delayMs?: number,
  ): Promise<string | undefined> {
    if (!this.queue) {
      this.logger.warn(
        `${this.logContext}: queue not available, skipping schedule`,
      );
      return undefined;
    }

    const attempt = data.attempt ?? 1;
    const resolvedDelayMs = delayMs ?? getProgressivePollDelayMs(attempt);
    const jobId = `replicate-poll-${data.ingredientId}-${attempt}`;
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
      'poll-replicate-generation',
      { ...data, attempt },
      {
        attempts: 2,
        backoff: { delay: 5_000, type: 'exponential' },
        delay: resolvedDelayMs,
        jobId,
        removeOnComplete: 100,
        removeOnFail: 50,
      },
    );

    this.logger.log(`${this.logContext}: scheduled poll attempt ${attempt}`, {
      delayMs: resolvedDelayMs,
      externalId: data.externalId,
      ingredientId: data.ingredientId,
      jobId: job.id,
    });
    return job.id ?? undefined;
  }
}
