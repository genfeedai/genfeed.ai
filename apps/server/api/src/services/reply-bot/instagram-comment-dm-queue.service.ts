import { reserveIdempotentJob } from '@api/queues/idempotent-job';
import {
  INSTAGRAM_COMMENT_DM_QUEUE,
  type InstagramCommentDmJobData,
} from '@genfeedai/contracts/queue';
import { Traced } from '@libs/tracing/traced';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import type { Queue } from 'bullmq';

/** Keeps a failed job for inspection; a new delivery replaces it. */
const FAILED_JOB_RETENTION_SECONDS = 7 * 24 * 60 * 60;

/**
 * Producer for `INSTAGRAM_COMMENT_DM_QUEUE`. The job id is fixed per rule and
 * comment, so a comment Instagram delivers twice waits in one job. A finished
 * job is removed and never blocks the id; the claims of
 * `InstagramCommentDmService` keep a job that runs again from sending twice.
 */
@Traced()
@Injectable()
export class InstagramCommentDmQueueService {
  constructor(
    @InjectQueue(INSTAGRAM_COMMENT_DM_QUEUE)
    private readonly queue: Queue<InstagramCommentDmJobData>,
  ) {}

  async schedule(
    data: InstagramCommentDmJobData,
    retryAt: Date,
  ): Promise<void> {
    const jobId = `instagram-comment-dm-${data.ruleId}-${data.comment.commentId}`;
    const reservation = await reserveIdempotentJob(this.queue, jobId);
    if (reservation.alreadyQueued) {
      return;
    }
    await this.queue.add('retry-held-comment', data, {
      attempts: 5,
      backoff: { delay: 60_000, type: 'exponential' },
      delay: Math.max(retryAt.getTime() - Date.now(), 0),
      jobId,
      removeOnComplete: true,
      removeOnFail: { age: FAILED_JOB_RETENTION_SECONDS },
    });
  }
}
