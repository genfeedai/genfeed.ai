/**
 * HeyGen Poll Queue Service
 *
 * Schedules delayed polling jobs that check HeyGen video status via
 * HeygenAvatarProvider.getStatus. Used as a fallback for localhost /
 * self-hosted deployments where GENFEEDAI_WEBHOOKS_URL is not reachable
 * from HeyGen.
 *
 * In cloud deployments, HeyGen delivers completion via webhook
 * (POST /v1/webhooks/heygen/callback) and this queue is a no-op.
 */
import { hasLiveJob, reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  getProgressivePollDelayMs,
  HEYGEN_POLL_QUEUE,
  HeygenPollJobData,
} from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Optional } from '@nestjs/common';
import { Queue } from 'bullmq';

@Traced()
@Injectable()
export class HeygenPollQueueService {
  private readonly logContext = 'HeygenPollQueueService';

  constructor(
    @InjectQueue(HEYGEN_POLL_QUEUE)
    @Optional()
    private readonly queue: Queue<HeygenPollJobData>,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Schedule a poll attempt. Uses a non-deterministic job ID so that
   * reschedules from inside the processor do not collide with the
   * initial job.
   */
  async schedule(
    data: Omit<HeygenPollJobData, 'attempt'> & { attempt?: number },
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
    const jobId = this.jobId(data.continuationId, attempt);
    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      this.logger.log(`${this.logContext}: poll attempt already queued`, {
        continuationId: data.continuationId,
        jobId,
        state: reservation.state,
      });
      return jobId;
    }
    const job = await this.queue.add(
      'poll-heygen-video',
      { ...data, attempt },
      {
        attempts: 2,
        backoff: { delay: 5000, type: 'exponential' },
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
      continuationId: data.continuationId,
    });

    return job.id ?? undefined;
  }

  async hasAttempt(continuationId: string, attempt: number): Promise<boolean> {
    if (!this.queue) {
      return false;
    }
    return hasLiveJob(this.queue, this.jobId(continuationId, attempt));
  }

  private jobId(continuationId: string, attempt: number): string {
    return `heygen-poll-${continuationId}-${attempt}`;
  }
}
